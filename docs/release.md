**追番日历 v2.6.0** 新增应用内更新。升级到这一版后，今后可以直接在应用中下载、校验并安装新版本。Windows 和 Mac 会重启应用，Android 需要在系统安装器中确认。

## 从旧版升级

**v2.5.0 及更早版本仍需手动升级一次。** 电脑上先退出旧版，再替换程序。Android 请直接覆盖安装，卸载会清除本机记录和待同步的改动。原有账号、追番进度、筛选和设备偏好继续使用原来的数据目录。

| 设备 | 本次下载 |
| --- | --- |
| Windows 10 / 11 x64 | [便携 ZIP](https://github.com/Kirigiri-Laina/AnimeCalendar/releases/download/v2.6.0/AnimeCalendar-Windows-x64.zip)，解压到可写目录后运行 AnimeCalendar.exe |
| Mac，Apple 芯片 | [arm64 DMG](https://github.com/Kirigiri-Laina/AnimeCalendar/releases/download/v2.6.0/AnimeCalendar-macOS-arm64.dmg)，将应用复制到「应用程序」 |
| Mac，Intel 处理器 | [x64 DMG](https://github.com/Kirigiri-Laina/AnimeCalendar/releases/download/v2.6.0/AnimeCalendar-macOS-x64.dmg)，安装步骤同上 |
| Android 8.0 及以上，64 位 ARM | [签名 APK](https://github.com/Kirigiri-Laina/AnimeCalendar/releases/download/v2.6.0/AnimeCalendar-Android-arm64.apk)，请使用最新可用的 Android System WebView |

## 以后如何更新

- 「设置 → 通用 → 版本更新」可查看更新记录或手动检查。默认自动检查，后台下载默认关闭。即使开启后台下载，安装仍需确认。
- 「稍后」会在下次检查时再次提醒。「跳过此版本」只关闭对应版本的自动提醒，手动检查仍能找回。
- 「立即更新」会下载并核对签名、文件大小和 SHA-256。已校验的安装包可在离线时继续安装。本机保存失败时停止安装，未完成的同步可重试或保留在本机。公开动画数据仍独立更新。
- 桌面端需要程序所在目录的写入权限。Android 首次更新时可能需要允许追番日历安装应用。安装失败可重试或从本页手动下载。

Windows 需要 WebView2，便携包未做商业代码签名。Mac 需要 macOS 12 或更新版本，使用临时签名，未经 Apple 公证。手动下载可对照 SHA256SUMS.txt。latest.json 供应用校验更新。Android 发布证书的 SHA-256 指纹为 `F12AEC0DB39D2BEF9549D9B39988224EE46C433FF413C6CF9F2399AC8F737779`。

[安装与同步说明](https://github.com/Kirigiri-Laina/AnimeCalendar/blob/v2.6.0/README.md) · [数据来源](https://github.com/Kirigiri-Laina/AnimeCalendar/blob/v2.6.0/docs/data.md) · [署名及许可](https://github.com/Kirigiri-Laina/AnimeCalendar/blob/v2.6.0/NOTICE.md)
