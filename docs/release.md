## 2.1.0 · 跨季课表

- **我的课表**汇集当前账号全部「在看」。未在所选时段放送的作品会列在表下，区分暂无更新、已完结待补番、尚未开播和放送信息未知。补完后可自行确认改为「看过」。
- **放送课表**包含未收藏的新番、跨季续播和长期放送。可按想看、看过、在看、搁置、抛弃筛选，数量随所选时段变化，按 Bangumi 条目去重。
- **日、周、月**可以连续翻阅，跨季自动切换季度。选择当季定位今天，其他季度定位首日。**季**按星期展示常规档位，每部只列一次。周表和月历中的日期都能点进当天。
- **设置 → 通用 → 课表**可分别选择两张课表的默认视图、启动页面和筛选记忆。新安装默认打开我的周表，未激活账号时打开放送季表。
- 离线快照增加 Bangumi 正片日期，支持休播、延期、同日连播及独立电视档。月历用 `≈` 标记推算，用 `?` 提示来源差异。早期资料和远期日期可能不全，以官网公告为准。

可用《幻想水浒传》核对跨年休播与 1 月 5 日复播，用《历史之眼》核对 2027 年 1 月 8 日深夜的首周两话连播。具体显示日期受时区和凌晨截止时间影响。

**从 2.0.x 升级**请关闭旧应用后替换程序。保留本机账号、进度、队列及偏好，原默认视图迁移至放送课表。公开课表仍通过 GitHub 单独更新，换季无需重装。公开仓库不包含个人收藏或登录令牌。

## 下载安装

| 设备 | 文件 |
| --- | --- |
| Windows 10 / 11 x64 | `BangumiTimetable-Windows-x64.zip`，解压后运行 BangumiTimetable.exe |
| Mac，Apple 芯片 | `BangumiTimetable-macOS-arm64.dmg` |
| Mac，Intel 处理器 | `BangumiTimetable-macOS-x64.dmg` |

Windows 需要 WebView2，程序未做商业代码签名。macOS 12 或更高版本请将应用拖入「应用程序」。Mac 包使用临时签名，未经 Apple 公证。请核对下载来源和 `SHA256SUMS.txt`，必要时在系统的「隐私与安全性」中查看打开选项。

**从 1.0 升级**请先在旧版完成同步，再关闭并替换应用。进入「设置 → 账号」填写 [Bangumi 个人访问令牌](https://next.bgm.tv/demo/access-token)。旧版未上传的会话数据无法迁移。取消追番只会在本机隐藏，不会删除 Bangumi 收藏。

[使用说明](https://github.com/Kirigiri-Laina/BangumiTimetable/blob/v2.1.0/README.md) · [数据来源与同步限制](https://github.com/Kirigiri-Laina/BangumiTimetable/blob/v2.1.0/docs/data.md) · [许可与署名](https://github.com/Kirigiri-Laina/BangumiTimetable/blob/v2.1.0/NOTICE.md)
