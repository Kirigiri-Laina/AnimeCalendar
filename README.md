<p align="center">
  <img src="public/icon.svg" width="76" height="76" alt="追番日历的猫咪日历图标">
</p>

<h1 align="center">追番日历 Anime&nbsp;Calendar</h1>

<p align="center">
  <strong>在同一条时间轴上查放送、记进度</strong><br>
  免费开源 · 本机追番 · Bangumi 同步
</p>

<p align="center">
  <a href="#下载与使用"><img src="docs/images/platforms.svg" width="284" alt="支持 Windows、macOS 和 Android，点击查看下载选项"></a>
</p>

<p align="center">
  <a href="#下载与使用"><b>下载</b></a> ·
  <a href="docs/usage.md">使用指南</a> ·
  <a href="https://github.com/Kirigiri-Laina/AnimeCalendar/releases">更新日志</a> ·
  <a href="https://github.com/Kirigiri-Laina/AnimeCalendar/issues">反馈</a>
</p>

![桌面端按题材和评分筛选当季动画，Android 端在月历上查看当天的放送安排](docs/images/overview.webp)

## 下载与使用

| 支持平台 | 下载最新版 |
| --- | --- |
| Windows 10/11 | [x64 便携 ZIP](https://github.com/Kirigiri-Laina/AnimeCalendar/releases/latest/download/AnimeCalendar-Windows-x64.zip) |
| macOS 12+ | [Apple 芯片](https://github.com/Kirigiri-Laina/AnimeCalendar/releases/latest/download/AnimeCalendar-macOS-arm64.dmg) · [Intel](https://github.com/Kirigiri-Laina/AnimeCalendar/releases/latest/download/AnimeCalendar-macOS-x64.dmg) |
| Android 8.0+ | [ARM64 APK](https://github.com/Kirigiri-Laina/AnimeCalendar/releases/latest/download/AnimeCalendar-Android-arm64.apk) |

**Android 升级请直接覆盖安装。** 卸载会清除本机记录和未同步的改动。

<details>
<summary>安装步骤、系统提示与文件校验</summary>

- **Windows** 解压到可写目录，打开 `AnimeCalendar.exe`。需要 [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。便携包未使用商业代码签名。
- **Mac** 在「关于本机」查看芯片或处理器。打开相应的 DMG，将应用拖入「应用程序」。应用使用临时签名，未经 Apple 公证。
- **Android** 支持 64 位 ARM 设备。打开 APK，按系统提示安装。请保持 Android System WebView 为最新可用版本。

v2.5.0 及更早版本需手动升级一次，此后可在「设置 → 通用 → 版本更新」中更新。请从[正式发布页](https://github.com/Kirigiri-Laina/AnimeCalendar/releases/latest)下载。首次安装前可核对文件校验值，详见[安装、校验与升级](docs/installation.md)。

</details>

## 第一次使用

1. **查放送**　打开「放送日历」，无需登录就能浏览当季阵容和每天的排期。
2. **选账号**　在「设置 → 账号」选择本机账号，或用 [Bangumi 个人访问令牌](https://next.bgm.tv/demo/access-token)登录。令牌可以修改收藏，请勿分享。
3. **开始追番**　点开作品详情，选「在看」。切到「我的追番」就能查看个人周历。同步后，Bangumi 上已标为「在看」的作品会自动加入。

## 放送日历

**这季有什么新番？** 季视图按星期列出当季阵容。可以选中「小说改」和「漫画改」，再排除「恐怖」，也可以按评分、产地和放送方式[筛选作品](docs/usage.md#筛选作品)。

**这周哪天更新？** 日、周、月视图按具体日期排列，可以跨季、跨年翻阅。一部 1 月新番如果在 12 月 31 日先行放送，查新番阵容看 1 月季表，找先行场次看 12 月的日历。

![放送日历的跨年周视图，12 月 28 日至 1 月 3 日共有 30 部动画放送](docs/images/broadcast-week.webp)

放送数据会定期自动更新，换季无需重装。离线时仍可查看已下载的排期。临时调整以放送方公告为准。

## 我的追番

上图这一周共有 30 部动画放送。切到「我的追番」，**在追的 15 部里，这周有 3 部放送**。其余作品按「本周无更新」「尚未开播」等分组保留，跨季续播也无需重新添加。

![同一周的个人日历，上方排列 3 部有放送的作品，下方保留本周无更新和未开播的作品](docs/images/watching-week.webp)

看完一集，点「+」记下进度。补旧番时也能查到上次看到哪一话。习惯用系统日历的话，可以把「想看」和「在看」的排期[导出为日历文件](docs/usage.md#导出日历)。

<details>
<summary>查看收藏状态、进度和评分操作</summary>

![作品详情中可以切换五种收藏状态，记录观看进度并评分](docs/images/progress.webp)

</details>

## 在手机上追番

左边的放送月历可以点选日期查看当天排期。右边的个人周历按天排列，点顶部的星期即可跳到对应日期。

<p align="center">
  <img src="docs/images/android.webp" width="560" alt="Android 版界面对照，左边是放送日历的月视图，右边是我的追番的周视图">
</p>

## 用 Bangumi 同步，或只在本机记录

- **Bangumi 账号**　电脑和手机登录同一账号，可以双向同步收藏状态、观看进度、评分和评价。离线时照常记录，联网后再同步。
- **本机账号**　无需注册或密码，记录只保存在当前设备。以后登录 Bangumi，可先预览差异，再[选择要导入的内容](docs/sync.md#从本机账号导入)，本机账号里的记录仍会保留。

> **取消收藏**时可以打开 Bangumi 作品页完成网站操作，也可以选「仅在本地取消」。稍后在「设置 → 同步 → [待取消收藏](docs/sync.md#隐藏与移除收藏)」中前往网站取消收藏，或点「恢复本地收藏」撤销本地操作。暂时停追可改成「搁置」。

两种账号都能查看**个人统计**，按首播年份回顾收藏和评分。登录 Bangumi 后，还能查看题材偏好、时间胶囊和好友评分对比。

<details>
<summary>查看历年追番数量、题材偏好和年度统计</summary>

![按作品首播年份统计的收藏数量、常看题材和各年评分最高的作品](docs/images/statistics.webp)

</details>

## 更多帮助

[使用指南](docs/usage.md) · [安装与升级](docs/installation.md) · [账号与同步](docs/sync.md) · [隐私与存储](docs/privacy.md)

[放送数据与季度规则](docs/data.md) · [从源码运行](docs/development.md) · [更新与发行签名](docs/updates.md)

## 致谢与许可

追番日历基于 [Miint-Sunny 的番组课表](https://github.com/Miint-Sunny/Bangumi_ClassTimeTable) 开发，由 Kirigiri-Laina 独立维护，与原站及 Bangumi 官方无隶属关系。感谢原作者和各数据源的贡献者。

代码采用 [MIT 许可证](LICENSE)。公开数据的来源、署名和使用条件见 [NOTICE.md](NOTICE.md)。
