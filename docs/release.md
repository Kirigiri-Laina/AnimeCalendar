**追番日历 v2.7.0** 修复了换季时上一季暂时从季度菜单消失的问题，并新增「待取消收藏」列表。

- 季度菜单按所设时区和凌晨归属切换。上一季直接进入往季列表，无需等待归档。浏览列表以外的季度时，菜单会临时显示该季度。
- 两种账号取消收藏时都会请你确认。已保存的个人记录会保留。
- 使用 Bangumi 账号时，可前往网页完成取消。选择「仅在本地取消」或离线取消后，可在「设置 → 同步 → 待取消收藏」中前往网站取消收藏，或点「恢复本地收藏」将网站上的当前收藏状态同步到本地。应用会在联网时显示红点，返回应用后核对网站状态。

## 从旧版升级

v2.6.0 可在「设置 → 通用 → 版本更新」中检查更新。**v2.5.0 及更早版本仍需手动升级一次。** 电脑上先退出旧版，再替换程序。Android 请直接覆盖安装，卸载会清除本机记录和待同步的改动。原有账号、追番进度、筛选和设备偏好继续使用原来的数据目录。

| 设备 | 本次下载 |
| --- | --- |
| Windows 10 / 11 x64 | [便携 ZIP](https://github.com/Kirigiri-Laina/AnimeCalendar/releases/download/v2.7.0/AnimeCalendar-Windows-x64.zip)，解压到可写目录后运行 AnimeCalendar.exe |
| Mac，Apple 芯片 | [arm64 DMG](https://github.com/Kirigiri-Laina/AnimeCalendar/releases/download/v2.7.0/AnimeCalendar-macOS-arm64.dmg)，将应用复制到「应用程序」 |
| Mac，Intel 处理器 | [x64 DMG](https://github.com/Kirigiri-Laina/AnimeCalendar/releases/download/v2.7.0/AnimeCalendar-macOS-x64.dmg)，安装步骤同上 |
| Android 8.0 及以上，64 位 ARM | [签名 APK](https://github.com/Kirigiri-Laina/AnimeCalendar/releases/download/v2.7.0/AnimeCalendar-Android-arm64.apk)，请使用最新可用的 Android System WebView |

## 以后如何更新

- 「设置 → 通用 → 版本更新」可查看更新记录或手动检查。默认自动检查，后台下载默认关闭。即使开启后台下载，安装仍需确认。
- 「稍后」会在下次检查时再次提醒。「跳过此版本」只关闭对应版本的自动提醒，手动检查仍能找回。
- 「立即更新」会下载并核对签名、文件大小和 SHA-256。已校验的安装包可在离线时继续安装。本机保存失败时停止安装，未完成的同步可重试或保留在本机。公开动画数据仍独立更新。
- 桌面端需要程序所在目录的写入权限。Android 首次更新时可能需要允许追番日历安装应用。安装失败可重试或从本页手动下载。

Windows 需要 WebView2，便携包未做商业代码签名。Mac 需要 macOS 12 或更新版本，使用临时签名，未经 Apple 公证。手动下载可对照 SHA256SUMS.txt。latest.json 供应用校验更新。Android 发布证书的 SHA-256 指纹为 `F12AEC0DB39D2BEF9549D9B39988224EE46C433FF413C6CF9F2399AC8F737779`。

[安装与同步说明](https://github.com/Kirigiri-Laina/AnimeCalendar/blob/v2.7.0/README.md) · [数据来源](https://github.com/Kirigiri-Laina/AnimeCalendar/blob/v2.7.0/docs/data.md) · [署名及许可](https://github.com/Kirigiri-Laina/AnimeCalendar/blob/v2.7.0/NOTICE.md)
