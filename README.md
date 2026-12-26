# 番组课表 · Bangumi Timetable

Windows 和 Mac 桌面应用。可离线浏览当季课表、下季前瞻和历史季度。首次连接 Bangumi 后，即使断网也能查看个人统计、编辑收藏、进度、评分和评价。应用由 [Miint-Sunny 的番组课表](https://github.com/Miint-Sunny/Bangumi_ClassTimeTable) 改编，使用 Tauri 2 和 React。日常使用无需租服务器、部署网站或安装开发环境。

## 下载与使用

从 [GitHub Releases](https://github.com/Kirigiri-Laina/BangumiTimetable/releases/latest) 选择安装包。应用与公开课表分开更新，换季时无需重装。

| 设备 | 下载 | 首次运行 |
| --- | --- | --- |
| Windows 10 / 11 x64 | [便携 ZIP](https://github.com/Kirigiri-Laina/BangumiTimetable/releases/latest/download/BangumiTimetable-Windows-x64.zip) | 解压后打开 BangumiTimetable.exe。若缺少 WebView2，请安装 [微软运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。 |
| Mac，Apple 芯片 | [arm64 DMG](https://github.com/Kirigiri-Laina/BangumiTimetable/releases/latest/download/BangumiTimetable-macOS-arm64.dmg) | 打开 DMG，将应用拖入「应用程序」。 |
| Mac，Intel 处理器 | [x64 DMG](https://github.com/Kirigiri-Laina/BangumiTimetable/releases/latest/download/BangumiTimetable-macOS-x64.dmg) | 安装步骤相同。可在「关于本机」中查看处理器。 |

Mac 需要 macOS 12 或更新版本及最新可用的 Safari。Windows 包未做商业代码签名，Mac 包使用临时签名，未经 Apple 公证。首次启动如遇提示，可先将文件的 SHA-256 与发行页的 SHA256SUMS.txt 核对。Mac 用户确认来源后可在「系统设置 → 隐私与安全性」查看该应用的打开选项。

## 第一次使用

1. 打开左上角的季度菜单切换往季。点「前瞻」查看下季作品。默认把凌晨两点前的节目归入前一天，可在「设置 → 课表」修改。
2. 在浏览器登录 Bangumi，进入[个人访问令牌页面](https://next.bgm.tv/demo/access-token)，把令牌粘贴到「设置 → 账号」。令牌可以修改收藏，请勿分享或提交到 GitHub。
3. 首次联网同步完成后可离线编辑。打开一次「统计」可下载近期时间线。右上角显示当前同步状态，点开可检查队列、重试、处理冲突。手动「立即同步」会重新核对全部收藏。

点开番剧可按 Bangumi 的顺序选择 **想看、看过、在看、搁置、抛弃**。课表可按五种状态分别筛选。选「搁置」会保留进度、评分、标签和吐槽，继续计入收藏统计。它不会出现在「我的课表」、待追提醒或新导出的日历里。切回「在看」可从原进度继续。再次点击当前状态只在本机隐藏该条目。

季度统计优先使用 Bangumi 提供的首播日期。若日期缺失，按本机课表中的首播日或日本放送时刻归季，不向 Bangumi 写入日期。无法确定日期的作品仍计入收藏总数。

**从 2.0.0 升级**时，关闭旧应用后替换程序即可。若已同步过搁置记录，新版可从本机快照恢复它们。缺少快照时，登录后点击「立即同步」。

**从 1.0 升级**时，先让旧版完成写回，再关闭它并运行新版。第一版没有持久化个人记录，第二版首次登录会从 Bangumi 建立本机副本，无法恢复旧版关闭前未上传的改动。Windows 的便携版免安装，数据目录位于当前操作系统用户的个人目录内，复制 EXE 不会复制账号数据。

## 公开数据和个人数据

| 内容 | 更新和存放方式 |
| --- | --- |
| 公开课表 | 安装包自带完整快照。启动、恢复联网、运行期间每 6 小时检查 GitHub，按 SHA-256 下载变化的文件。全部校验通过后一次切换。离线或更新失败时继续使用上次成功的版本。 |
| 封面与资料 | 默认缓存已浏览的封面，上限 256 MB，可在「设置 → 存储」调整、关闭或清空。未缓存的图片、外部链接、实时放送表和补充资料需要联网。 |
| 个人记录 | 收藏、进度、评价、已获取的时间线、统计资料、好友、待上传队列和冲突按 Bangumi 数值账号 ID 分开保存。仅通过 Bangumi 接口读写个人收藏。 |
| 访问令牌 | 默认只在内存中使用。勾选「记住登录」后，Windows 使用凭据管理器，Mac 使用钥匙串。令牌不写入 SQLite。未勾选或凭据不可用时，重启后仍可读写已激活账号的本机记录，需重新登录才能同步。 |
| 设备偏好 | 语言、主题、时区、默认视图、筛选、放送校正、同步选项和窗口布局保存在本机。两台设备的偏好各自独立。 |

「设置 → 存储 → 打开数据目录」可查看公开数据库 `public.db`、个人数据库 `bangumi.db` 和封面缓存 `covers.db`。个人数据库未单独加密，使用共享设备时请保护系统用户账号。退出登录会移除凭据并隐藏该账号的记录。要移除记录，请在该账号仍激活时选择「删除本机账号数据」。此操作不影响 Bangumi，也不删除另行导出的日历。请勿公开数据目录。

## 同步规则

- 编辑立即进入本机保存队列。默认等待连续修改停止 1.5 秒再上传。启动、恢复联网、返回窗口且距上次同步尝试至少 5 分钟、前台每 15 分钟也会核对收藏，可在「设置 → 同步」调整。Bangumi 上的操作会在下次拉取后显示。常规同步增量读取「看过」，每天重新完整读取一次。
- 只改一边的字段直接采用。两边修改不同字段时分别合并。若两边把同一字段改成了不同值，界面会列出上次一致值、本机值和 Bangumi 值。可逐项选择、批量选择或稍后处理。其他无冲突字段可以继续同步。
- 写入前核对个人收藏和条目 ID，新增收藏还要确认 Bangumi 条目类型为动画。更新进度只增减正片标记，大幅跳转会先要求确认。取消追番只在本机隐藏，Bangumi 端的收藏仍存在。若 Bangumi 已删除收藏而本机也有修改，选择保留本机会重新建立收藏。
- 默认在有未完成的更改或正在同步时尝试退出前同步。也可选择「每次退出时完整同步」或「仅保存到本机」。超时或上传失败时可以重试、取消或离线退出。若本机写入失败，请先排除磁盘空间或写入权限问题。

桌面版无需原网站的登录代理、多人房间服务或托管网站。公开仓库使用已有的 GitHub Actions 更新课表和构建发行包，详情见[数据来源与限制](docs/data.md)。应用程序升级需下载新的发行包，换季和同步个人记录无需重装。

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
