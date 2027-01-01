import type { WatchStatus } from './lib/collection'
export type { WatchStatus }

export interface SiteLink {
  site: string // 平台展示名,如 "哔哩哔哩"
  url: string
}

/**
 * 放送校正:覆盖"begin + 每周一集"线性推导的例外规则。
 * 两条规则可组合表达常见变体:
 *   整批先行 6 集,第 7 集起周更  → { advanceEps:6, anchorEp:7, anchorAt:'...' }
 *   1~3 先行,第 4 集起周更       → { advanceEps:3, advanceAt:'...', anchorEp:4, anchorAt:'...' }
 * 已播集数 = 各规则推得的最大值。
 */
export interface Interruption {
  from: string
  resume?: string
  kind: 'paused' | 'delayed'
  source: string
}

export interface AirFix {
  lineupSeason?: string // 经核实的正式首播季度
  continuing?: string[] // 明确公布续播的季度
  longSince?: string // 有资料证明已长期放送的起始季度
  makeup?: number[] // 独立补播的正片集号
  interruptions?: Interruption[]
  broadcast?: { start: string; source: string; through?: string } // 已核实的独立电视档，可能晚于网络版
  epDates?: Record<string, string> // 指定集数的精确播出时刻 ISO(最高优先;可表达休播/提档/先行)
  advanceEps?: number // 前 N 集已整批放出
  advanceAt?: string // 放出时刻 ISO(缺省 = 开播时刻)
  anchorEp?: number // 常规周更锚点:第 anchorEp 集…
  anchorAt?: string // …于 anchorAt 播出,此后每 periodDays 一集
  eps?: number // 总集数覆盖
  note?: string // 人话说明,显示在详情页
  source?: string // 查证依据链接(yuc/官网/公告/bgm.wiki)
}

/** 合并后的番剧条目(calendar API + bangumi-data + yuc 增强) */
export type AnimeFormat = 'tv' | 'web' | 'movie' | 'ova' | 'comic' | 'other'
export type ReleaseMode = 'once' | 'multiple'

export interface Show {
  id: number // bangumi subject id
  nameCn: string
  nameJp: string
  nameHant?: string // 繁中译名(bangumi-data titleTranslate)
  nameEn?: string // 英文译名(同上);界面语言决定展示哪个,见 i18n.displayName
  image?: string
  score?: number
  rank?: number
  ratingTotal?: number // 评分人数 —— 小样本的高分要靠它收缩,防虚高
  watchers?: number // 多少人在看(collection.doing)
  airWeekdayJst?: number // ISO 1=周一..7=周日,来自 calendar API 的分组
  begin?: number // 第一集播出时刻(epoch ms),来自 bangumi-data
  end?: number // 完结时刻(epoch ms),0 = 未完结
  periodDays: number // 放送周期(天),周番 7
  periodKnown?: boolean // 有数据源明示的周期，缺省的 7 天不作为分类证据
  platform?: AnimeFormat
  bdType?: AnimeFormat
  taggedFormat?: AnimeFormat
  singleDay?: boolean // 明确同日公开
  scheduleConflict?: boolean // 互相矛盾的档期保留原始日期，不参与季表推算
  broadcastAt?: number // bangumi-data broadcast 锚点:长篇换档后相位比 begin 准(柯南 begin 是 1996 年周一档)
  region?: string // 产地:undefined=有依据的日本作品;'cn' 中国;'unknown' 没有依据;其余海外区码
  epsTotal?: number // 总集数(来自 /v0/subjects,懒加载)
  summary?: string
  officialSite?: string
  sites: SiteLink[]
  fromCalendar: boolean // false = bangumi-data 独有(流媒体全集/未上 calendar)
  // yuc 增强字段(可选,由 refresh-data skill 生成)
  tags?: string[]
  pvUrl?: string
  sourceType?: string
  dates?: (string | null)[] // Bangumi 正片放送日，索引 0 对应本条目的第 1 话
  projectionEnd?: number // 无可靠完结信息时，仅在近期窗口推算
  lineupSeason?: string // 已纳入该季阵容，具体放送日可能尚未公布
  libraryOnly?: boolean
  legacy?: boolean // 早于完整季度归档，仅有简要资料
  airFix?: AirFix // 放送校正(enhance.json 默认,本机 overrides 优先)
  // 前瞻页(下季新番:yuc 新番表骨架 + bgm 条目富化)
  upcoming?: boolean
  firstAirDate?: string // 首播日 YYYY-MM-DD(JST 日历日;没有精确时刻时用,归档包里也有)
  airHint?: string // yuc 的放送文字原文,如 "10/3周六深夜"
  web?: boolean // 网络放送(无固定电视档)
  wish?: number // bgm 想看人数(期待度)
}

/** 日历格子:某番在展示时区下的放送位置 */
export interface AirSlot {
  show: Show
  day: number // ISO 1..7(深夜表记开启时已归到前一天)
  minutes: number // 当日分钟数,深夜表记下可 >= 1440(25:30 → 1530)
  label: string // "22:00" / "25:30"
  known: boolean // 是否有精确时间
}

/** 收藏的附加信息(对应 bgm 收藏面板):标签 / 吐槽 / 仅自己可见 */
export interface CollectMemo {
  tags?: string[]
  comment?: string
  private?: boolean
}

/** 键名同 bgm 收藏的六项,见 reconcile.ts */
export type Edited = Partial<Record<'type' | 'ep' | 'rate' | 'tags' | 'comment' | 'private', number>>
export interface Cancelled {
  at: number // 取消的时刻
  was?: string // 取消时的 Bangumi 收藏摘要，未核对时为空
  changed?: boolean // 取消后网站记录发生变化，等待用户选择
  title?: string // 离开当前日历或缺少条目资料时仍可辨认作品
}

export interface Tracking {
  status: Record<number, WatchStatus>
  watched: Record<number, number> // subject id → 看到第几集
  rates: Record<number, number> // subject id → 我的评分 1~10(bgm 同一套语义)
  memos: Record<number, CollectMemo> // subject id → 标签/吐槽/可见性
  owner?: string // 这份记录属于哪个 bgm 用户名;没连接过账号时为空
  edited: Record<number, Edited> // 本机改过、还没和 bgm 对上的项,各是什么时候改的(ms)
  cancelled: Record<number, Cancelled> // 当前账号在本地取消、等待网站核对的收藏
}

export type View = 'day' | 'week' | 'month' | 'season'
export type Scope = 'mine' | 'broadcast'

export interface Settings {
  theme: 'bgm-dark' | 'dark' | 'contrast' | 'light'
  lang: 'zh-Hans' | 'zh-Hant' | 'ja' | 'en' // 界面语言,首访跟随浏览器
  tzMode: 'local' | 'jst'
  lateNightCutoff: number // 深夜表记:凌晨 N 点前归前一天(显示 24+ 小时);0 = 按实际日期
  weekStart: 1 | 7 // 周一或周日开头
  friends: string[] // bgm 用户名
  startPage: Scope | 'last'
  lastPage: Scope
  personalView: View
  broadcastView: View
  expandWatchingGroups: boolean
  rememberFilters: boolean
  publicUpdates: boolean
  checkUpdates: boolean
  autoDownload: boolean
  skippedVersion: string
  imageLimit: number
  syncStartup: boolean
  syncEdits: boolean
  syncFocus: boolean
  syncOnline: boolean
  syncInterval: number
  exitSync: 'off' | 'auto' | 'required'
  panelOpen: boolean // 宽屏右侧面板展开/收起
  panelWidth: number // 右侧面板拖动后固定的宽度;0 = 没拖动过,随窗口变化
}

/** Bangumi 账号(个人令牌或 OAuth)。仅在当前会话使用。 */
export interface BgmAccount {
  token: string
  id?: string
  remember?: boolean
  verifyOnUse?: boolean
  username: string
  nickname: string
  avatar?: string
  mergedOnce?: boolean // 旧版的标记:本机记录和这个账号合并过
  invalid?: boolean // 令牌已失效(401),等用户重新登录
  kind?: 'token' | 'oauth' | 'local' // local 是仅存于本机、不创建同步队列的独立账号
  refreshToken?: string // 仅 oauth:用于到期前静默续期
  expiresAt?: number // 仅 oauth:access_token 过期时刻(epoch ms)
}

export interface FriendState {
  ep: number
  updatedAt?: string
}

/** subjectId → username → 进度 */
export type FriendsMap = Map<number, Map<string, FriendState>>
