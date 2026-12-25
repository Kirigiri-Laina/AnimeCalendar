# 番组课表 · Bangumi Timetable

在 Windows 或 Mac 上浏览当季课表、下季前瞻和历史季度，登录 Bangumi 后查看个人统计、同步收藏、进度和评分。应用由 [Miint-Sunny 的番组课表](https://github.com/Miint-Sunny/Bangumi_ClassTimeTable) 改编，使用 Tauri 2 和 React。日常使用无需租服务器、部署网站或安装开发环境。

## 下载与使用

从 [GitHub Releases](https://github.com/Kirigiri-Laina/BangumiTimetable/releases/latest) 选择安装包。应用与公开课表分开更新，换季时无需重装。

| 设备 | 下载 | 首次运行 |
| --- | --- | --- |
| Windows 10 / 11 x64 | [便携 ZIP](https://github.com/Kirigiri-Laina/BangumiTimetable/releases/latest/download/BangumiTimetable-Windows-x64.zip) | 解压后打开 BangumiTimetable.exe。若缺少 WebView2，请安装 [微软运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。 |
| Mac，Apple 芯片 | [arm64 DMG](https://github.com/Kirigiri-Laina/BangumiTimetable/releases/latest/download/BangumiTimetable-macOS-arm64.dmg) | 打开 DMG，将应用拖入「应用程序」。 |
| Mac，Intel 处理器 | [x64 DMG](https://github.com/Kirigiri-Laina/BangumiTimetable/releases/latest/download/BangumiTimetable-macOS-x64.dmg) | 安装步骤相同。可在「关于本机」中查看处理器。 |

Mac 需要 macOS 12 或更新版本及最新可用的 Safari。Windows 包未做商业代码签名，Mac 包使用临时签名，未经 Apple 公证。首次启动如遇提示，可先将文件的 SHA-256 与发行页的 SHA256SUMS.txt 核对。Mac 用户确认来源后可在「系统设置 → 隐私与安全性」查看该应用的打开选项。

1. 打开左上角的季度菜单可查看往季。点「前瞻」搜索下季作品。默认将凌晨两点前的节目归入前一天，改用实际日期可在「设置 → 凌晨时段」切换。
2. 个人功能需要每次启动后登录。在浏览器登录 Bangumi，打开[个人访问令牌页面](https://next.bgm.tv/demo/access-token)，将有效令牌粘贴到应用的「设置 → 账号」。令牌可用于修改账号收藏，请勿分享或提交到 GitHub。
3. 登录后拉取收藏，打开「统计」读取个人动画收藏与时间线。在其他设备修改后可用「立即同步」或统计页的刷新按钮。切换账号、退出或关机前请检查待同步条目。

## 数据与隐私

- **公开数据**包含作品资料、放送时间和季度归档。应用自带一份可离线浏览的课表。启动、恢复联网及运行期间每六小时检查 GitHub，也可在「设置 → 公开课表」手动更新。GitHub 无法访问时使用本次已经加载或随包提供的数据。封面、实时排期和详情补充需要网络。
- **个人数据**通过本机直接与 Bangumi 通信。令牌、收藏、统计、好友、排期调整和偏好只在当前会话使用，程序不建立个人数据库。修改收藏、进度与评分会写回 Bangumi。取消追番只在当前会话隐藏，不会删除 Bangumi 收藏。退出会丢弃尚未写回的修改。手动导出的日历文件由你自行保管。

桌面版不需要原网站的登录代理或多人房间服务。公开数据由仓库的 GitHub Actions 更新，详情见[数据来源与更新规则](docs/data.md)。仓库没有收集个人数据的服务端。

## 从源码运行

准备 Node.js 24、稳定版 Rust 和 [Tauri 平台依赖](https://v2.tauri.app/start/prerequisites/)。Windows 需要 MSVC C++ 构建工具和 WebView2，Mac 需要 Xcode 命令行工具。

```sh
npm ci
npm run desktop
```

Windows 便携版用 `npm run tauri -- build --ci --no-bundle`，可执行文件在 `src-tauri/target/release/`。Mac 用 `npm run tauri -- build --ci --bundles app`。生成三种发行包的完整流程见 [desktop.yml](.github/workflows/desktop.yml)。

验证公开数据与代码需要 Python 3.12。以下命令从仓库根目录执行。

```sh
python -m pip install -r scripts/requirements.txt
python -m unittest discover -s scripts -p "test_*.py"
python scripts/catalog.py --check
npm test
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

代码使用 [MIT](LICENSE) 许可证。数据的来源、修改及许可条件见 [NOTICE.md](NOTICE.md)。
