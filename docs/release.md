## 2.0.1 更新

- 详情、课表筛选和统计统一采用 Bangumi 动画收藏的顺序，依次为 **想看、看过、在看、搁置、抛弃**。
- 「搁置」支持双向同步和离线修改。保留已看话数、评分、标签、吐槽和私密设置，暂停待追提醒。切回「在看」即可接着看。
- 离线新增的收藏若缺少 Bangumi 首播日期，会按已知放送时刻归入对应季度。该日期仅供本机统计使用。
- 已使用 2.0.0 的用户关闭旧应用并替换程序即可。上次同步快照中的搁置记录可离线恢复。未同步过的记录可在登录后点「立即同步」获取。

## 第二版

- **课表可离线使用。** 安装包附带当季、下季和 51 个历史季度。启动后按 GitHub 文件清单增量更新，新快照校验失败时保留原课表。
- **个人记录可离线编辑。** 首次登录 Bangumi 并完成同步后，收藏、进度、评分和评价保留在本机。重启后可继续处理未完成的更改。
- **同步冲突可逐项处理。** 两端改动不同字段时自动合并。同一字段出现不同值时，展示上次一致值、本机值和 Bangumi 值。可设置退出前完整同步或离线保存。
- **登录和缓存可管理。** 默认不保存令牌。勾选「记住登录」后由 Windows 凭据管理器或 macOS 钥匙串保管。个人 SQLite 数据库未单独加密。封面默认上限 256 MB。

## 下载安装

| 设备 | 文件 |
| --- | --- |
| Windows 10 / 11 x64 | `BangumiTimetable-Windows-x64.zip`，解压后运行 BangumiTimetable.exe |
| Mac，Apple 芯片 | `BangumiTimetable-macOS-arm64.dmg` |
| Mac，Intel 处理器 | `BangumiTimetable-macOS-x64.dmg` |

Windows 需要 WebView2，程序未做商业代码签名。macOS 12 或更高版本请将应用拖入「应用程序」。Mac 包使用临时签名，未经 Apple 公证。请核对下载来源和 `SHA256SUMS.txt`，必要时在系统的「隐私与安全性」中查看打开选项。

**从 1.0 升级**请先在旧版完成同步，再关闭并替换应用。进入「设置 → 账号」填写 [Bangumi 个人访问令牌](https://next.bgm.tv/demo/access-token)。旧版未上传的会话数据无法迁移。取消追番只会在本机隐藏，不会删除 Bangumi 收藏。

[使用说明](https://github.com/Kirigiri-Laina/BangumiTimetable/blob/v2.0.1/README.md) · [数据来源与同步限制](https://github.com/Kirigiri-Laina/BangumiTimetable/blob/v2.0.1/docs/data.md) · [许可与署名](https://github.com/Kirigiri-Laina/BangumiTimetable/blob/v2.0.1/NOTICE.md)
