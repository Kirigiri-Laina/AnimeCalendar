**追番日历 v2.5.0** 为放送日历增加了排除筛选和评分区间。想隐藏长期连载、同时保留尚未归季的先行场，先点连载状态的「全部」，再点两次「长期放送」，直到出现青绿色减号。

## 筛选变化

- 连载状态、作品类型、放送方式、产地、来源、题材均支持连续点击切换 **✓ 选中 → − 排除 → 取消**。同组可选多项，命中排除项就隐藏。不同组须同时满足。
- 「全部」清空本组条件，包含未分类作品。取消最后一个条件也会恢复「全部」。逐个选满会保留勾选，只显示命中所选分类的作品。产地不再单列「未知」。
- 评分可手填「≥」下限与「≤」上限，也可从 9.0 到 5.0 每隔 0.5 分选择。上下限可以相等，不能倒置。沿用加权评分，点「不限」恢复 0–10，包含暂无评分的作品。
- 来源简写为「原创」「漫画改」「小说改」「游戏改」等，轻小说和小说共用「小说改」。翻到没有匹配结果的日期时，已选中或排除的来源、题材仍可取消。
- 日、周、月逐场筛选，同一作品的先行与常规放送可分别显示。季视图沿用原有季度归属规则。「我的追番」、个人收藏和 Bangumi 同步方式保持不变。

## 下载与升级

| 设备 | 文件 |
| --- | --- |
| Windows 10 / 11 x64 | `AnimeCalendar-Windows-x64.zip`，解压运行 AnimeCalendar.exe |
| Mac，Apple 芯片 | `AnimeCalendar-macOS-arm64.dmg` |
| Mac，Intel 处理器 | `AnimeCalendar-macOS-x64.dmg` |
| Android 8.0 及以上，64 位 ARM | `AnimeCalendar-Android-arm64.apk`，请使用最新可用的 Android System WebView |

桌面端先关闭旧版，再替换程序。Android 请直接覆盖安装，卸载会清除本机记录和未同步的修改。账号、进度和偏好沿用原数据目录。

已记住的筛选自动迁移，原评分下限保留，上限默认为 10。原先只勾选「本季新番」和「跨季续播」的用户，升级后仍只看这两类。若要保留未分类的先行场，请按上文改为只排除「长期放送」。

Windows 需要 WebView2，便携包未做商业代码签名。Mac 需要 macOS 12 或更新版本，应用使用临时签名，未经 Apple 公证。下载后可用 SHA256SUMS.txt 校验文件。Android 发布签名证书的 SHA-256 指纹为 `F12AEC0DB39D2BEF9549D9B39988224EE46C433FF413C6CF9F2399AC8F737779`。

[安装与同步说明](https://github.com/Kirigiri-Laina/AnimeCalendar/blob/v2.5.0/README.md) · [数据来源](https://github.com/Kirigiri-Laina/AnimeCalendar/blob/v2.5.0/docs/data.md) · [署名及许可](https://github.com/Kirigiri-Laina/AnimeCalendar/blob/v2.5.0/NOTICE.md)
