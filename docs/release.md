「番组课表」更名为 **追番日历 · Anime Calendar**，采用浅色猫咪日历图标。本版首次提供 Android 客户端，并新增本机账号、受确认保护的追番导入和版本更新提示。

- **我的追番** 保留全部在看作品。**放送日历** 可按日、周、月、季查找放送，季视图沿用 2.2.0 的季度归属规则。默认视图和补充分组在「设置 → 通用 → 启动与视图」调整。
- **手机布局** 支持按星期跳转、整周列表和月历点选。用系统返回键关闭弹窗，可将追番日历保存或分享为 ICS 文件。
- **离线与同步** 支持在手机上离线修改进度和收藏，回到前台后按同步设置核对 Bangumi。勾选「记住登录」后，令牌由 Android 密钥库保护。
- **同一时刻放送** 的作品正常并列显示。若不同设备对同一条收藏的同一字段作了不同修改，仍会提示选择保留哪一项。
- **本机账号** 不需要 Bangumi 登录，追番记录保存在当前设备，可选记住登录与设置头像。Bangumi 账号可跨设备同步，并可主动逐字段导入本机记录。
- **版本更新提示** 提供下载、跳过此版本和稍后。下载按钮打开平台安装包，不会静默安装。

| 设备 | 文件 |
| --- | --- |
| Windows 10 / 11 x64 | `AnimeCalendar-Windows-x64.zip`，解压运行 AnimeCalendar.exe |
| Mac，Apple 芯片 | `AnimeCalendar-macOS-arm64.dmg` |
| Mac，Intel 处理器 | `AnimeCalendar-macOS-x64.dmg` |
| Android 8.0 及以上，64 位 ARM | `AnimeCalendar-Android-arm64.apk`，请使用最新可用的 Android System WebView |

**桌面升级**请先关闭旧版，再运行新版。原账号、进度、待上传改动和偏好沿用原数据目录。首次使用 Android 时，先在原设备完成同步，再用同一 Bangumi 账号登录手机。设备偏好各自独立。

Windows 需要 WebView2，便携包未做商业代码签名。Mac 需要 macOS 12 或更新版本，应用使用临时签名，未经 Apple 公证。下载后可用 SHA256SUMS.txt 校验文件。Android 发布签名证书的 SHA-256 指纹为 `F12AEC0DB39D2BEF9549D9B39988224EE46C433FF413C6CF9F2399AC8F737779`。

[安装与同步说明](https://github.com/Kirigiri-Laina/AnimeCalendar/blob/v2.4.0/README.md) · [数据来源](https://github.com/Kirigiri-Laina/AnimeCalendar/blob/v2.4.0/docs/data.md) · [署名及许可](https://github.com/Kirigiri-Laina/AnimeCalendar/blob/v2.4.0/NOTICE.md)
