//! 只接受本仓库较新的正式版本。网页只提供版本号，不决定下载地址、文件路径或启动命令。
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{Client, Response, Url};
use ring::signature::{UnparsedPublicKey, ED25519};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{ipc::Channel, AppHandle, Manager, State};

#[cfg(any(windows, target_os = "macos"))]
#[path = "update_desktop.rs"]
pub(crate) mod desktop;

const PRODUCT: &str = "Kirigiri-Laina/AnimeCalendar";
const CURRENT: &str = env!("CARGO_PKG_VERSION");
const KEY: &str = include_str!("update-key.txt");
const MANIFEST: &str = "latest.json";
const MAX_MANIFEST: u64 = 64 * 1024;
const MAX_PACKAGE: u64 = 256 * 1024 * 1024;
const NETWORK: &str = "network";
const INVALID: &str = "invalid";
const STORAGE: &str = "storage";
const INSTALL: &str = "install";
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Default)]
pub struct UpdateLock(tokio::sync::Mutex<Option<File>>);

#[cfg(target_os = "macos")]
pub fn restarting(app: &AppHandle) -> bool {
    app.state::<UpdateLock>()
        .0
        .try_lock()
        .is_ok_and(|guard| guard.is_some())
}

#[derive(Deserialize)]
struct Envelope {
    payload: String,
    signature: String,
}

#[derive(Deserialize)]
struct Manifest {
    schema: u8,
    product: String,
    version: String,
    assets: BTreeMap<String, Asset>,
}

#[derive(Deserialize)]
struct Asset {
    size: u64,
    sha256: String,
}

#[derive(Clone, serde::Serialize)]
pub struct Progress {
    received: u64,
    total: u64,
}

fn package() -> Result<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => Ok("AnimeCalendar-Windows-x64.zip"),
        ("macos", "aarch64") => Ok("AnimeCalendar-macOS-arm64.dmg"),
        ("macos", "x86_64") => Ok("AnimeCalendar-macOS-x64.dmg"),
        ("android", "aarch64") => Ok("AnimeCalendar-Android-arm64.apk"),
        _ => Err("unsupported"),
    }
}

fn version_number(text: &str) -> Result<[u32; 3]> {
    let mut parts = text.split('.');
    let mut numbers = [0; 3];
    for number in &mut numbers {
        let value = parts.next().ok_or(INVALID)?;
        if value.len() > 5
            || (value.len() > 1 && value.starts_with('0'))
            || !value.bytes().all(|b| b.is_ascii_digit())
        {
            return Err(INVALID);
        }
        *number = value.parse().map_err(|_| INVALID)?;
    }
    if parts.next().is_some() {
        return Err(INVALID);
    }
    Ok(numbers)
}

fn newer(version: &str) -> Result<()> {
    if version_number(version)? > version_number(CURRENT)? {
        Ok(())
    } else {
        Err(INVALID)
    }
}

fn verify_manifest(bytes: &[u8], key: &str) -> Result<Manifest> {
    if bytes.len() as u64 > MAX_MANIFEST {
        return Err(INVALID);
    }
    let envelope: Envelope = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
    let public = STANDARD.decode(key.trim()).map_err(|_| INVALID)?;
    let signature = STANDARD.decode(envelope.signature).map_err(|_| INVALID)?;
    UnparsedPublicKey::new(&ED25519, public)
        .verify(envelope.payload.as_bytes(), &signature)
        .map_err(|_| INVALID)?;
    let data: Manifest = serde_json::from_str(&envelope.payload).map_err(|_| INVALID)?;
    if data.schema != 1 || data.product != PRODUCT {
        return Err(INVALID);
    }
    version_number(&data.version)?;
    Ok(data)
}

fn asset(mut manifest: Manifest, version: &str, name: &str) -> Result<Asset> {
    newer(version)?;
    if manifest.version != version {
        return Err(INVALID);
    }
    let entry = manifest.assets.remove(name).ok_or(INVALID)?;
    if entry.size == 0
        || entry.size > MAX_PACKAGE
        || entry.sha256.len() != 64
        || !entry.sha256.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err(INVALID);
    }
    Ok(entry)
}

fn verify_file(path: &Path, entry: &Asset) -> Result<()> {
    let metadata = path.symlink_metadata().map_err(|_| INVALID)?;
    if !metadata.is_file() || metadata.len() != entry.size {
        return Err(INVALID);
    }
    let mut file = File::open(path).map_err(|_| INVALID)?.take(entry.size + 1);
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let count = file.read(&mut buffer).map_err(|_| INVALID)?;
        if count == 0 {
            break;
        }
        hash.update(&buffer[..count]);
    }
    let actual: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if actual != entry.sha256 {
        return Err(INVALID);
    }
    Ok(())
}

fn cache(app: &AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .app_cache_dir()
        .map_err(|_| STORAGE)?
        .join("updates"))
}

fn read_manifest(dir: &Path) -> Result<Manifest> {
    let mut bytes = Vec::new();
    File::open(dir.join(MANIFEST))
        .map_err(|_| INVALID)?
        .take(MAX_MANIFEST + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| INVALID)?;
    verify_manifest(&bytes, KEY)
}

fn cached(dir: &Path, version: &str, name: &str) -> Result<PathBuf> {
    let entry = asset(read_manifest(dir)?, version, name)?;
    let path = dir.join(name);
    verify_file(&path, &entry)?;
    Ok(path)
}

// 启动时只清理本模块的临时文件和已经安装的版本。尚未安装的包可跨启动复用。
pub fn cleanup(app: &AppHandle) {
    let (Ok(dir), Ok(name)) = (cache(app), package()) else {
        return;
    };
    let Ok(items) = fs::read_dir(&dir) else {
        return;
    };
    for item in items.flatten() {
        if item.file_name().to_string_lossy().starts_with(".partial-") {
            let _ = fs::remove_file(item.path());
        }
    }
    if read_manifest(&dir).and_then(|m| newer(&m.version)).is_err() {
        let _ = fs::remove_file(dir.join(name));
        let _ = fs::remove_file(dir.join(MANIFEST));
    }
}

fn allowed_host(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(
            url.host_str(),
            Some(
                "release-assets.githubusercontent.com"
                    | "objects.githubusercontent.com"
                    | "github-releases.githubusercontent.com"
            )
        )
}

// 复用禁用自动重定向的客户端。GitHub 发布附件只允许转到其 HTTPS 文件服务。
async fn response(client: &Client, version: &str, name: &str, limit: u64) -> Result<Response> {
    let mut url = Url::parse(&format!(
        "https://github.com/{PRODUCT}/releases/download/v{version}/{name}"
    ))
    .map_err(|_| INVALID)?;
    for _ in 0..4 {
        let reply = client
            .get(url)
            .header("Accept-Encoding", "identity")
            .timeout(Duration::from_secs(if name == MANIFEST { 20 } else { 300 }))
            .send()
            .await
            .map_err(|_| NETWORK)?;
        if reply.status().is_redirection() {
            url = reply
                .headers()
                .get("location")
                .and_then(|v| v.to_str().ok())
                .and_then(|v| Url::parse(v).ok())
                .filter(allowed_host)
                .ok_or(INVALID)?;
            continue;
        }
        if reply.status() != reqwest::StatusCode::OK {
            return Err(NETWORK);
        }
        if reply.content_length().is_some_and(|n| n > limit) {
            return Err(INVALID);
        }
        return Ok(reply);
    }
    Err(NETWORK)
}

async fn fetch_to(
    client: &Client,
    version: &str,
    name: &str,
    limit: u64,
    output: &mut File,
    progress: Option<&Channel<Progress>>,
) -> Result<()> {
    let mut reply = response(client, version, name, limit).await?;
    let mut received = 0;
    let mut last = 0;
    while let Some(chunk) = reply.chunk().await.map_err(|_| NETWORK)? {
        received += chunk.len() as u64;
        if received > limit {
            return Err(INVALID);
        }
        output.write_all(&chunk).map_err(|_| STORAGE)?;
        if let Some(channel) = progress {
            if received == limit || received - last >= 128 * 1024 {
                let _ = channel.send(Progress {
                    received,
                    total: limit,
                });
                last = received;
            }
        }
    }
    output.sync_all().map_err(|_| STORAGE)
}

fn partial(dir: &Path) -> Result<tempfile::NamedTempFile> {
    tempfile::Builder::new()
        .prefix(".partial-")
        .tempfile_in(dir)
        .map_err(|_| STORAGE)
}

#[tauri::command]
pub async fn cached_update(app: AppHandle, lock: State<'_, UpdateLock>) -> Result<Option<String>> {
    let _guard = lock.0.try_lock().map_err(|_| "busy")?;
    let dir = cache(&app)?;
    let Ok(signed) = read_manifest(&dir) else {
        return Ok(None);
    };
    let path = dir.join(package()?);
    let version = signed.version.clone();
    let valid = asset(signed, &version, package()?).and_then(|entry| verify_file(&path, &entry));
    Ok(valid.ok().map(|_| version))
}

#[tauri::command]
pub async fn download_update(
    app: AppHandle,
    client: State<'_, Client>,
    lock: State<'_, UpdateLock>,
    version: String,
    progress: Channel<Progress>,
) -> Result<()> {
    let guard = lock.0.try_lock().map_err(|_| "busy")?;
    if guard.is_some() {
        return Err("busy");
    }
    newer(&version)?;
    let dir = cache(&app)?;
    let name = package()?;
    if cached(&dir, &version, name).is_ok() {
        return Ok(());
    }
    fs::create_dir_all(&dir).map_err(|_| STORAGE)?;
    let mut signed = partial(&dir)?;
    fetch_to(
        &client,
        &version,
        MANIFEST,
        MAX_MANIFEST,
        signed.as_file_mut(),
        None,
    )
    .await?;
    let data = fs::read(signed.path()).map_err(|_| STORAGE)?;
    let entry = asset(verify_manifest(&data, KEY)?, &version, name)?;
    let mut file = partial(&dir)?;
    fetch_to(
        &client,
        &version,
        name,
        entry.size,
        file.as_file_mut(),
        Some(&progress),
    )
    .await?;
    verify_file(file.path(), &entry)?;
    file.persist(dir.join(name)).map_err(|_| STORAGE)?;
    signed.persist(dir.join(MANIFEST)).map_err(|_| STORAGE)?;
    Ok(())
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    lock: State<'_, UpdateLock>,
    version: String,
) -> Result<()> {
    let guard = lock.0.try_lock().map_err(|_| "busy")?;
    if guard.is_some() {
        return Err("busy");
    }
    let file = cached(&cache(&app)?, &version, package()?)?;
    #[cfg(target_os = "android")]
    {
        let _ = file;
        let outcome: String = app
            .state::<crate::vault::Vault>()
            .0
            .run_mobile_plugin_async("installUpdate", serde_json::json!({"version":version}))
            .await
            .map_err(|_| INSTALL)?;
        return match outcome.as_str() {
            "permission" => Err("permission"),
            "cancelled" => Err("cancelled"),
            "started" => Ok(()),
            _ => Err(INSTALL),
        };
    }
    #[cfg(any(windows, target_os = "macos"))]
    {
        let mut guard = guard;
        *guard = Some(
            tauri::async_runtime::spawn_blocking(move || desktop::install(&file, &version))
                .await
                .map_err(|_| INSTALL)??,
        );
        drop(guard);
        app.exit(0);
        Ok(())
    }
    #[cfg(not(any(windows, target_os = "macos", target_os = "android")))]
    {
        let _ = file;
        Err("unsupported")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};
    use serde_json::json;

    fn fixture() -> (String, String) {
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new()).unwrap();
        let key = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let payload = json!({
            "schema": 1, "product": PRODUCT, "version": "99999.0.0",
            "assets": {"test.zip": {"size": 3, "sha256":
                "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"}}
        })
        .to_string();
        let signed = json!({"payload":payload, "signature": STANDARD.encode(key.sign(payload.as_bytes()).as_ref())});
        (signed.to_string(), STANDARD.encode(key.public_key()))
    }

    #[test]
    fn verifies_signature_version_file_and_target() {
        let (text, key) = fixture();
        let manifest = || verify_manifest(text.as_bytes(), &key).unwrap();
        let valid = asset(manifest(), "99999.0.0", "test.zip").unwrap();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.zip");
        fs::write(&path, b"abc").unwrap();
        assert!(verify_file(&path, &valid).is_ok());
        fs::write(&path, b"abc!").unwrap();
        assert!(verify_file(&path, &valid).is_err());
        fs::write(&path, b"abd").unwrap();
        assert!(verify_file(&path, &valid).is_err());
        assert!(asset(manifest(), "99999.0.0", "other.zip").is_err());
        assert!(asset(manifest(), "99999.0.1", "test.zip").is_err());
        assert!(verify_manifest(text.as_bytes(), KEY).is_err());
        assert!(verify_manifest(text.replace("99999", "99998").as_bytes(), &key).is_err());
        assert!(verify_manifest(&[b' '; 65537], &key).is_err());
        let mut big = manifest();
        big.assets.get_mut("test.zip").unwrap().size = MAX_PACKAGE + 1;
        assert!(asset(big, "99999.0.0", "test.zip").is_err());
    }

    #[test]
    fn rejects_downgrades_invalid_versions_and_external_redirects() {
        for version in [
            CURRENT,
            "0.0.1",
            "../",
            "9.2.1/../",
            "+9.2.1",
            "09.2.1",
            "9.2.1-rc.1",
            "9.2",
            "9.2.0.1",
        ] {
            assert!(newer(version).is_err(), "{version}");
        }
        assert!(version_number("2.10.0").unwrap() > version_number("2.9.2").unwrap());
        for url in [
            "https://example.com/update.zip",
            "https://release-assets.githubusercontent.com.example.com/",
            "http://objects.githubusercontent.com/",
            "https://objects.githubusercontent.com:8080/",
            "https://test@objects.githubusercontent.com/",
        ] {
            assert!(!allowed_host(&Url::parse(url).unwrap()));
        }
        assert!(allowed_host(
            &Url::parse("https://release-assets.githubusercontent.com/x").unwrap()
        ));
    }

    #[test]
    #[ignore = "requires the four signed release assets and latest.json"]
    fn check_signed_release_when_supplied() {
        let root =
            std::env::var_os("CALENDAR_VERIFY_RELEASE").expect("set CALENDAR_VERIFY_RELEASE");
        let dir = Path::new(&root);
        let signed = read_manifest(dir).unwrap();
        assert_eq!(signed.version, CURRENT);
        assert_eq!(signed.assets.len(), 4);
        for (name, entry) in signed.assets {
            assert_eq!(Path::new(&name).components().count(), 1);
            verify_file(&dir.join(name), &entry).unwrap();
        }
    }

    #[test]
    #[ignore = "requires the current version to be published on GitHub"]
    fn verify_published_update_transport_when_requested() {
        tauri::async_runtime::block_on(async {
            let client = Client::builder()
                .user_agent("AnimeCalendar release test")
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .unwrap();
            let dir = tempfile::tempdir().unwrap();
            let mut manifest = partial(dir.path()).unwrap();
            fetch_to(
                &client,
                CURRENT,
                MANIFEST,
                MAX_MANIFEST,
                manifest.as_file_mut(),
                None,
            )
            .await
            .unwrap();
            let data = verify_manifest(&fs::read(manifest.path()).unwrap(), KEY).unwrap();
            assert_eq!(data.version, CURRENT);
            let name = package().unwrap();
            let target = &data.assets[name];
            let mut file = partial(dir.path()).unwrap();
            fetch_to(
                &client,
                CURRENT,
                name,
                target.size,
                file.as_file_mut(),
                None,
            )
            .await
            .unwrap();
            verify_file(file.path(), target).unwrap();
        })
    }
}
