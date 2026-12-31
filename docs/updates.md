# 应用更新与发行签名

## 更新流程

应用读取 GitHub 上的最新正式版，只为更高的三段式版本显示提醒。手动检查不受跳过记录限制。检查失败时，应用会查找此前下载并通过校验的本机安装包。程序更新与公开动画数据各自检查，使用不同的缓存。

原生模块用内置公钥验证 `latest.json` 的 Ed25519 签名。签名覆盖 UTF-8 编码的 `payload` 原文，其中包含协议版本、仓库名、应用版本以及四个安装包的名称、字节数和 SHA-256。安装包只能从指定仓库的版本标签下载，重定向限 GitHub 的 HTTPS 附件服务。单个文件上限为 256 MiB。下载完成和安装前都会核对文件。签名不替代系统的应用签名和安装授权。

| 设备 | 安装与恢复 |
| --- | --- |
| Windows | 从已校验的 ZIP 中只提取 AnimeCalendar.exe，沿用原程序名称和位置。 |
| macOS | 只读挂载 DMG，复制应用并核对代码签名、应用标识和版本。需先将应用复制到可写目录。 |
| Android | 先核对包名、版本号和当前安装的签名证书，再通过 FileProvider 将安装包临时授权给系统安装器。拒绝授权或取消安装后可以重试。 |

桌面端先在程序所在目录暂存新版和旧版备份。新版进程报告正确版本后等待旧进程退出，再初始化数据库和窗口。替换失败或新版进程未在 15 秒内报告正确版本时，应用会尝试还原旧文件。这个检查只覆盖进程交接，无法保证启动后的所有功能正常。遇到文件被占用、权限不足或系统阻止启动时，可关闭应用并手动覆盖安装。保留原有账号数据目录。

## 维护者发布流程

1. 同步修改 package.json、package-lock.json、Cargo.toml、Cargo.lock 和发行说明。正式标签使用 `v主版本.次版本.修订号`。保留现有安装包文件名和桌面启动交接协议。
2. 推送经过验证的提交和标签。GitHub Actions 负责构建并检查三份桌面包、验证 Android 构建并创建发行草稿。从草稿下载三个桌面包至仓库下的 `release/v版本号/`，核对每个文件与 GitHub 的 SHA-256。
3. 用同一提交构建 Android ARM64 APK，并用原 Android 发布证书签名。用 apksigner、aapt 和 zipalign 确认签名、包名、版本和架构，放到同一目录。
4. 在原维护者 Windows 账号下执行下面的命令。将环境变量 `CALENDAR_UPDATE_KEY` 设为仓库外已有的 DPAPI 密钥文件路径。它与 Android 证书分开保管。签名工具需要 Python 3.12、cryptography 和 pywin32。

   ```powershell
   python -m pip install -r scripts/requirements.txt pywin32
   python scripts/sign_update.py sign --key "$env:CALENDAR_UPDATE_KEY"
   python scripts/sign_update.py verify
   $env:CALENDAR_VERIFY_RELEASE = (Resolve-Path ("release/v" + (Get-Content package.json -Raw | ConvertFrom-Json).version)).Path
   cargo test --release --locked --manifest-path src-tauri/Cargo.toml --lib check_signed_release_when_supplied -- --ignored
   ```

5. 将签名 APK、latest.json 和 SHA256SUMS.txt 添加到同一草稿。确认六个附件与本机的大小和 SHA-256 完全一致后发布。公开后验证客户端实际使用的下载路径。

   ```powershell
   cargo test --release --locked --manifest-path src-tauri/Cargo.toml --lib verify_published_update_transport_when_requested -- --ignored
   ```

仓库只保存公钥 `src-tauri/src/update-key.txt`。首次为独立发行渠道建立密钥时，先在自己的分支更改仓库地址和产品标识，使用独立的公钥文件和仓库外的密钥文件路径。仅当两个文件都不存在时，`python scripts/sign_update.py init --key <新文件.dpapi>` 才会创建密钥对。常规发版无需重新生成密钥。

DPAPI 密文与系统用户的密钥材料关联，单独复制密文不足以在另一台电脑恢复签名能力。重装系统或迁移前请做好受保护的系统用户备份并验证可恢复性。若要轮换密钥，应先用旧密钥签发内含新公钥的过渡版本。遗失旧密钥后，旧客户端需要手动安装信任新公钥的版本。
