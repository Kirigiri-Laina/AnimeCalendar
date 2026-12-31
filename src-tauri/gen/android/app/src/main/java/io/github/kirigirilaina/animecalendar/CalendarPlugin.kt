package io.github.kirigirilaina.animecalendar

import android.app.Activity
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.activity.result.ActivityResult
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import java.io.File
import java.security.KeyStore
import java.util.UUID
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@TauriPlugin
class CalendarPlugin(private val host: Activity) : Plugin(host) {
    private val worker = Executors.newSingleThreadExecutor()
    private val credentials by lazy { host.getSharedPreferences("accounts", Context.MODE_PRIVATE) }
    private val keyStore by lazy { KeyStore.getInstance("AndroidKeyStore").apply { load(null) } }
    private val shareRoot get() = File(host.cacheDir, "calendars")

    init {
        worker.execute { purgeExports() }
    }

    override fun onDestroy(activity: AppCompatActivity) {
        worker.shutdown()
        super.onDestroy(activity)
    }

    private fun purgeExports() {
        val cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000L
        shareRoot.listFiles()?.filter { it.lastModified() < cutoff }?.forEach { dir ->
            File(dir, "AnimeCalendar.ics").delete()
            dir.delete()
        }
    }

    private fun key(id: String, create: Boolean): SecretKey {
        val alias = "bangumi.$id"
        (keyStore.getKey(alias, null) as? SecretKey)?.let { return it }
        check(create)
        val spec = KeyGenParameterSpec.Builder(
            alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        ).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            .apply { init(spec) }.generateKey()
    }

    private fun credential(invoke: Invoke, block: (String) -> String?) {
        worker.execute {
            try {
                val id = invoke.getArgs().getString("id")
                require(id.matches(Regex("[0-9]{1,20}")))
                val value = block(id)
                if (value == null) invoke.resolve() else invoke.resolveObject(value)
            } catch (_: Exception) {
                invoke.reject("Credential storage is unavailable")
            }
        }
    }

    @Command
    fun readCredential(invoke: Invoke) = credential(invoke) { id ->
        val encoded = credentials.getString(id, null) ?: return@credential null
        val bytes = Base64.decode(encoded, Base64.NO_WRAP)
        require(bytes.size >= 28)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(id, false), GCMParameterSpec(128, bytes, 0, 12))
        cipher.updateAAD(id.toByteArray())
        String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8)
    }

    @Command
    fun writeCredential(invoke: Invoke) = credential(invoke) { id ->
        val token = invoke.getArgs().getString("token")
        require(token.length in 1..2048)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key(id, true))
        cipher.updateAAD(id.toByteArray())
        check(cipher.iv.size == 12)
        val data = Base64.encodeToString(cipher.iv + cipher.doFinal(token.toByteArray()), Base64.NO_WRAP)
        check(credentials.edit().putString(id, data).commit())
        null
    }

    @Command
    fun removeCredential(invoke: Invoke) = credential(invoke) { id ->
        keyStore.deleteEntry("bangumi.$id")
        check(credentials.edit().remove(id).commit())
        null
    }

    private fun present(invoke: Invoke, action: () -> Unit) {
        host.runOnUiThread {
            try {
                check(!host.isDestroyed && !host.isFinishing)
                action()
            } catch (_: Exception) {
                invoke.reject("System action unavailable")
            }
        }
    }

    @Command
    fun backgroundApp(invoke: Invoke) = present(invoke) {
        host.moveTaskToBack(true)
        invoke.resolve()
    }

    @Command
    fun installUpdate(invoke: Invoke) = present(invoke) {
        if (host.packageManager.canRequestPackageInstalls()) {
            verifyUpdate(invoke)
        } else {
            val uri = Uri.fromParts("package", host.packageName, null)
            val settings = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, uri)
            startActivityForResult(invoke, settings, "afterInstallPermission")
        }
    }

    @ActivityCallback
    fun afterInstallPermission(invoke: Invoke, result: ActivityResult) {
        if (host.packageManager.canRequestPackageInstalls()) {
            verifyUpdate(invoke)
        } else {
            invoke.resolveObject("permission")
        }
    }

    // Android 8 也支持 GET_SIGNATURES。仅接受同包名、同发布证书且版本号递增的安装包。
    @Suppress("DEPRECATION")
    private fun verifyUpdate(invoke: Invoke) {
        worker.execute {
            try {
                val apk = File(host.cacheDir, "updates/AnimeCalendar-Android-arm64.apk")
                val pm = host.packageManager
                val flags = PackageManager.GET_SIGNATURES
                val installed = pm.getPackageInfo(host.packageName, flags)
                val next = requireNotNull(pm.getPackageArchiveInfo(apk.absolutePath, flags))
                require(next.packageName == installed.packageName)
                require(next.versionName == invoke.getArgs().getString("version"))
                require(next.versionCode > installed.versionCode)
                val trusted = requireNotNull(installed.signatures)
                require(trusted.isNotEmpty() && trusted.contentEquals(next.signatures))
                val uri = FileProvider.getUriForFile(host, host.packageName + ".fileprovider", apk)
                present(invoke) {
                    val install = Intent(Intent.ACTION_VIEW).apply {
                        setDataAndType(uri, "application/vnd.android.package-archive")
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        putExtra(Intent.EXTRA_RETURN_RESULT, true)
                    }
                    startActivityForResult(invoke, install, "afterInstall")
                }
            } catch (_: Exception) {
                invoke.reject("Update package unavailable")
            }
        }
    }

    @ActivityCallback
    fun afterInstall(invoke: Invoke, result: ActivityResult) {
        when (result.resultCode) {
            Activity.RESULT_OK -> invoke.resolveObject("started")
            Activity.RESULT_CANCELED -> invoke.resolveObject("cancelled")
            else -> invoke.reject("Update installation failed")
        }
    }

    @Command
    fun exportCalendar(invoke: Invoke) {
        if (!invoke.getArgs().getBoolean("share")) {
            present(invoke) {
                val save = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "text/calendar"
                    putExtra(Intent.EXTRA_TITLE, "AnimeCalendar.ics")
                }
                startActivityForResult(invoke, save, "saveDocument")
            }
            return
        }
        worker.execute {
            try {
                purgeExports()
                val dir = File(shareRoot, UUID.randomUUID().toString())
                check(dir.mkdirs())
                val file = File(dir, "AnimeCalendar.ics")
                file.writeText(invoke.getArgs().getString("content"))
                val uri = FileProvider.getUriForFile(host, host.packageName + ".fileprovider", file)
                present(invoke) {
                    val share = Intent(Intent.ACTION_SEND).apply {
                        type = "text/calendar"
                        putExtra(Intent.EXTRA_STREAM, uri)
                        clipData = ClipData.newUri(host.contentResolver, file.name, uri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    host.startActivity(Intent.createChooser(share, null))
                    invoke.resolveObject(true)
                }
            } catch (_: Exception) {
                invoke.reject("Calendar sharing failed")
            }
        }
    }

    @ActivityCallback
    fun saveDocument(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) {
            invoke.resolveObject(false)
            return
        }
        worker.execute {
            try {
                val uri = requireNotNull(result.data?.data)
                require(uri.scheme == "content")
                val output = requireNotNull(host.contentResolver.openOutputStream(uri, "wt"))
                output.use { it.write(invoke.getArgs().getString("content").toByteArray()) }
                invoke.resolveObject(true)
            } catch (_: Exception) {
                invoke.reject("Calendar export failed")
            }
        }
    }
}
