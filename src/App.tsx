import { COLLECTION_STATES, type WatchStatus } from './lib/collection'
import ExitDialog from './components/ExitDialog'
import SyncIndicator from './components/SyncIndicator'
import { checkPublicData } from './lib/publicData'
import { getDisk } from './lib/persistence'
import { android } from './lib/native'
import { listenForBack } from './lib/mobile'
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react'
import type { AirFix, FriendsMap, Scope, Settings, Show, View } from './types'
import { fetchCalendar, fillSubjects, type CalItem, type SubjectInfo } from './lib/api'
import { cachedLibrary, verifyToken } from './lib/bgm'
import { SyncEngine } from './lib/sync'
import { setLocalAvatar } from './lib/persistence'
import { FriendError, fetchFriendWatching } from './lib/friends'
import { useEscape, useKeys } from './lib/keys'
import { useClickOutside } from './lib/useClickOutside'
import { withViewTransition } from './lib/anim'
import { displayName, setLang, t } from './lib/i18n'
import Dropdown from './components/Dropdown'
import ErrorBoundary from './components/ErrorBoundary'
import Icon from './components/Icon'
import Notice from './components/Notice'
import PageNav, { type NavKey } from './components/PageNav'
import { fetchBangumiData } from './lib/bangumiData'
import { buildShows, buildUpcoming, fetchEnhance, NO_ENHANCE, withOverride, type Upcoming } from './lib/merge'
import type { SeasonSource } from './lib/discuss'
import { buildTimeline, readHistory, watchingShows, type HistoryData } from './lib/timeline'
import { moveDay, periodFor, quarter, quarterCursor, scopeView, startScope, type Day } from './lib/period'
import { candidates, quarterIndex, roster, statusCounts } from './lib/roster'
import { isTracked, type Continuity } from './lib/progress'
import { FORMATS, RELEASES } from './lib/release'
import { classifyCounts, matchesBroadcast, periodStates, selectedStatus, toggleChoice, toggleStatus } from './lib/filters'
import type { Occurrence } from './lib/schedule'
import { addDays, airDay, currentSeason, dayNumber } from './lib/time'
import { fmtSeason, fmtSeasonShort, seasonStartOf } from './lib/seasons'
import { buildIcs, downloadIcs } from './lib/ics'
import { DEFAULT_FILTERS, LocalStore, type FilterPrefs, type RegionClass } from './lib/store'
import WeekView from './components/WeekView'
import PeriodNav from './components/PeriodNav'
import SeasonView from './components/SeasonView'
import WatchingGroups from './components/WatchingGroups'
import MonthView from './components/MonthView'
import DetailModal from './components/DetailModal'
import SidePanel, { MiniCal } from './components/SidePanel'
import KeepPlace from './components/KeepPlace'
import SettingsPanel from './components/SettingsPanel'
import LocalImportDialog from './components/LocalImportDialog'
import type { PushPatch } from './lib/outbox'
import UpdateDialog from './components/UpdateDialog'
import HelpModal from './components/HelpModal'
import { checkLatestRelease, type UpdateRelease } from './lib/update'

const lazyPage = lazy
const StatsPage = lazyPage(() => import('./components/StatsPage'))
const AboutModal = lazyPage(() => import('./components/AboutModal'))

const WIDE = '(min-width: 1000px)' // 详情走右侧常驻面板而非弹窗
const PHONE = '(max-width: 720px)' // 与 styles.css 的手机断点一致
declare const __APP_VERSION__: string

function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const fn = () => setOn(window.matchMedia(query).matches)
    mq.addEventListener('change', fn)
    window.addEventListener('resize', fn) // 部分环境 MQL change 不触发,resize 兜底
    return () => {
      mq.removeEventListener('change', fn)
      window.removeEventListener('resize', fn)
    }
  }, [query])
  return on
}

const NO_SHOWS: Show[] = []

type Filter = 'all' | WatchStatus | 'none'

const FILTERS: { k: Filter; label: string }[] = [
  { k: 'all', label: '全部' },
  ...COLLECTION_STATES,
  { k: 'none', label: '未收藏' },
]

const CONT_OPTS: { k: Continuity; label: string; title: string }[] = [
  { k: 'new', label: '本季新番', title: '本季开播' },
  { k: 'carry', label: '跨季续播', title: '此前开播，本季继续放送或恢复放送' },
  { k: 'long', label: '长期放送', title: '有明确长期依据，或持续放送满一年且未定完结，或持续放送超过两年' },
]

const REG_OPTS: { k: RegionClass; label: string; title: string }[] = [
  { k: 'jp', label: '日本', title: '已确认产地为日本' },
  { k: 'cn', label: '中国', title: '已确认产地为中国' },
  { k: 'other', label: '其他地区', title: '欧美、韩国等其他地区' },
  { k: 'unknown', label: '未知', title: '产地尚未确认，数据每日更新' },
]

const REP_OPTS: { v: number; label: string }[] = [
  { v: 0, label: '不限' },
  { v: 6.5, label: '≥6.5' },
  { v: 7, label: '≥7' },
  { v: 7.5, label: '≥7.5' },
]

type Page = 'timetable' | 'stats'
const PAGE_HASH: Record<Page, string> = { timetable: '', stats: '#stats' }
const pageOfHash = (): Page => location.hash === '#stats' ? 'stats' : 'timetable'
const local = new LocalStore()
const patchSettings = (patch: Partial<Settings>) => local.update({ settings: { ...local.get().settings, ...patch } })
const patchFilters = (patch: Partial<FilterPrefs>) => local.update({ filters: { ...local.get().filters, ...patch } })
/** 筛选面板的一行标签按钮 */
function ChipRow({ label, chips, all, reset }: {
  label: string
  chips: { key: string; text: string; title?: string; count: number; on: boolean; onClick: () => void }[]
  all?: boolean
  reset?: () => void
}) {
  return (
    <div className="fp-row" role="group" aria-label={label}>
      <span className="fp-t">{label}</span>
      <span className="fp-chips">
        {reset && <button className={all ? 'chip on' : 'chip'} aria-pressed={all} onClick={reset}>{t('全部')}</button>}
        {chips.map((c) => (
          <button key={c.key} className={`chip${!all && c.on ? ' on' : ''}`} title={c.title} aria-pressed={!all && c.on} onClick={c.onClick}>
            {c.text} <i>{c.count}</i>
          </button>
        ))}
      </span>
    </div>
  )
}

export default function App() {
  const { settings, tracking, overrides, filters } = useSyncExternalStore(local.subscribe, local.get)
  setLang(settings.lang) // 渲染最上游设定语言,子组件的 t() 全部生效

  const [shows, setShows] = useState<Show[] | null>(null)
  const showsRef = useRef(shows)
  showsRef.current = shows
  /** 已经读进来的任何一季里找这部番(套上本机校正) */
  const findShow = useRef((_: number): Show | undefined => undefined)
  // 加载失败按来源记:一个历史季打不开,不影响当季和别的季
  const [errors, setErrors] = useState<Record<string, unknown>>({}) // 'live' 或归档季 YYYYMM
  const [noEnhance, setNoEnhance] = useState(false) // 放送校正数据没读到
  const [dataTry, setDataTry] = useState(0) // 加一 = 重新读取日历数据
  const [reloading, setReloading] = useState(false)
  const packed = useRef(new Set<number>()) // 每日数据包里收过的条目:它没写的封面、集数,bgm 上当天也没有
  const [seasonList, setSeasonList] = useState<string[]>([])
  const [historyData, setHistoryData] = useState<HistoryData | null>(null)
  const [engine] = useState(() => new SyncEngine(local))
  const sync = useSyncExternalStore(engine.subscribe, engine.get)
  const account = sync.account
  const [scope, setScope] = useState<Scope>(() => startScope(settings, !!account))
  const [view, setView] = useState<View>(() => scopeView(scope, settings))
  const personal = scope === 'mine' && !!account
  const filter = filters.status
  const statuses = selectedStatus(filter)
  const statusKeys = statuses.length ? statuses : ['all']
  const [cursor, setCursor] = useState<Day | null>(null) // 空值跟随今天；手动翻页后固定到所选日期。
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false) // 手机上搜索框平时收起
  // 筛选面板(搜索框左侧):范围多选 / 产地 / 口碑加权分下限 / 来源 / 题材,选择持久化
  const [advOpen, setAdvOpen] = useState(false)
  const { cont: contSel, formats, modes, reg: regSel, repMin, src: srcSel, tag: tagSel } = filters
  const [openId, setOpenId] = useState<number | null>(null)
  const [openOccurrence, setOpenOccurrence] = useState<Occurrence>()
  const [showSettings, setShowSettings] = useState<boolean | 'account' | 'sync' | 'storage'>(false)
  const [jump, setJump] = useState<{ id: number; from: number; to: number; owner?: string } | null>(null)
  const [showAbout, setShowAbout] = useState(false)
  const [showLocalImport, setShowLocalImport] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [updateRelease, setUpdateRelease] = useState<UpdateRelease | null>(null)
  const updateCheckedAt = useRef(0)
  const updateRetryAt = useRef(0)
  // 顶层页面:日历 / 统计(#stats),浏览器后退可回日历
  const [page, setPage] = useState<Page>(() => pageOfHash())
  // 下季首播资料只用于补齐时间轴，浏览范围始终由日期决定。
  const [nextUp, setNextUp] = useState<Upcoming | null>(null)
  const [seasonSrc, setSeasonSrc] = useState<SeasonSource | null>(null)
  const pageRef = useRef(page)
  const [friendsMap, setFriendsMap] = useState<FriendsMap>(new Map())
  const [friendErrors, setFriendErrors] = useState<Record<string, FriendError['kind']>>({})
  const [now, setNow] = useState(() => Date.now())
  const previousUser = useRef(account?.username)
  const loginToMine = useRef(false)
  useEffect(() => {
    if (previousUser.current === account?.username) return
    previousUser.current = account?.username
    const next = account && loginToMine.current ? 'mine' : startScope(settings, !!account)
    loginToMine.current = false
    setOpenId(null)
    setScope(next)
    setView(scopeView(next, settings))
    setQuery('')
    setAdvOpen(false)
  }, [account?.username, settings])
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme)
    document.documentElement.lang = settings.lang
  }, [settings.theme, settings.lang])

  // 主题切换时给全站颜色一个短暂的渐变窗口(首次挂载不做,避免开屏闪变)
  const themeAnimReady = useRef(false)
  useEffect(() => {
    if (!themeAnimReady.current) {
      themeAnimReady.current = true
      return
    }
    const el = document.documentElement
    el.setAttribute('data-theme-anim', '')
    const t = window.setTimeout(() => el.removeAttribute('data-theme-anim'), 300)
    return () => {
      window.clearTimeout(t)
      el.removeAttribute('data-theme-anim')
    }
  }, [settings.theme])

  // ── 页面切换(#stats):进入子页 pushState,浏览器后退回日历 ──
  const gotoPage = useCallback((p: Page) => {
    if (p === pageRef.current) return
    pageRef.current = p
    setPage(p)
    if (p !== 'timetable') history.pushState(null, '', PAGE_HASH[p])
    else if (location.hash) history.pushState(null, '', location.pathname + location.search)
  }, [])
  useEffect(() => {
    const onPop = () => {
      const p = pageOfHash()
      pageRef.current = p
      setPage(p)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // ── Bangumi 账号:登录与同步都在 lib/sync.ts ─────────────────────
  useEffect(() => engine.start(), [engine])
  useEffect(listenForBack, [])

  const endSession = useCallback(async (erase: boolean) => {
    await engine.switchProfile(null, erase)
    setOpenId(null)
    setFriendsMap(new Map())
  }, [engine])

  const bgmLogin = useCallback(async (token: string, remember: boolean) => {
    const me = await verifyToken(token.trim())
    const previous = engine.get().account
    if (previous?.kind !== 'local' && previous && previous.id !== me.id) throw Error('Account mismatch')
    await engine.switchProfile({ token: token.trim(), ...me, remember })
  }, [engine])

  const useLocalAccount = useCallback(async (remember: boolean) => {
    await engine.switchProfile({ kind: 'local', token: '', id: 'local:default', username: 'local:default', nickname: '本机账号', remember })
  }, [engine])

  const changeLocalAvatar = useCallback(async (avatar: string | undefined) => {
    await setLocalAvatar(avatar)
    engine.follow()
  }, [engine])

  const importLocalRecords = useCallback(async (changes: { id: number; patch: PushPatch }[]) => {
    await engine.importSelected(changes)
  }, [engine])

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])

  const refreshPublic = useCallback(async (manual = true, rebuild = false) => {
    const changed = await checkPublicData(rebuild)
    if (changed || manual) {
      setErrors({})
      setDataTry((n) => n + 1)
    }
  }, [])

  useEffect(() => {
    if (!settings.publicUpdates) return
    let checked = 0
    const check = () => {
      checked = Date.now()
      void refreshPublic(false)
    }
    const resume = () => {
      if (!document.hidden && Date.now() - checked >= 6 * 3600_000) check()
    }
    check()
    const id = window.setInterval(check, 6 * 3600_000)
    window.addEventListener('online', check)
    if (android) document.addEventListener('visibilitychange', resume)
    return () => {
      clearInterval(id)
      window.removeEventListener('online', check)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [refreshPublic, settings.publicUpdates])

  useEffect(() => {
    if (!settings.checkUpdates) return
    let alive = true
    const check = async () => {
      if (document.hidden || navigator.onLine === false || Date.now() < updateRetryAt.current || Date.now() - updateCheckedAt.current < 6 * 3600_000) return
      try {
        const release = await checkLatestRelease(__APP_VERSION__)
        updateCheckedAt.current = Date.now()
        updateRetryAt.current = 0
        if (alive && release && release.version !== settings.skippedVersion) setUpdateRelease(release)
      } catch {
        updateRetryAt.current = Date.now() + 5 * 60_000
      }
    }
    void check()
    const interval = window.setInterval(() => void check(), 60_000)
    const online = () => void check()
    const visible = () => { if (!document.hidden) void check() }
    window.addEventListener('online', online)
    document.addEventListener('visibilitychange', visible)
    return () => {
      alive = false
      clearInterval(interval)
      window.removeEventListener('online', online)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [settings.checkUpdates, settings.skippedVersion])

  const sourceSeason = currentSeason(now).yyyymm
  // 先用随站点发布的放送表快照出图,实时的到了再换上:首屏不等 bgm,bgm 接口挂了日历也照常。
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        let missing = false
        const [bd, enh] = await Promise.all([
          fetchBangumiData(),
          fetchEnhance().catch(() => {
            missing = true
            return NO_ENHANCE
          }),
        ])
        if (!alive) return
        setNoEnhance(missing || bd.byId.size === 0) // 排期数据整个没有,时刻全靠星期,同样要说明
        setReloading(false)
        packed.current = new Set(Object.keys(bd.subjects).map(Number))
        const put = (cal: CalItem[]) =>
          setShows((prev) => {
            const known = new Map((prev ?? []).map((s) => [s.id, s]))
            return buildShows(cal, bd, enh, Date.now()).map((s) => {
              const k = known.get(s.id) // 换表时留住已经补全的封面和集数
              return k ? { ...s, image: s.image ?? k.image, epsTotal: s.epsTotal ?? k.epsTotal, platform: s.platform ?? k.platform } : s
            })
          })
        if (bd.calendar?.length) put(bd.calendar)
        setNextUp(buildUpcoming(bd, enh, Date.now()))
        setSeasonSrc({ bd, enh })
        try {
          const cal = await fetchCalendar()
          if (alive) put(cal)
        } catch (e) {
          if (!bd.calendar?.length) throw e
        }
      } catch (e) {
        if (alive) {
          setErrors((x) => ({ ...x, live: e }))
          setReloading(false)
        }
      }
    })()
    readHistory().then((data) => {
      if (!alive) return
      setHistoryData(data)
      setSeasonList(data.seasons)
    }).catch((err) => {
      if (!alive) return
      setErrors((x) => ({ ...x, history: err }))
      setHistoryData({ packs: {}, seasons: [], timeline: {}, failed: ['index'] })
    })
    return () => {
      alive = false
    }
  }, [dataTry, sourceSeason])

  // ── 背景补全:每日数据包里没收的(当天刚上放送表、数据包缺失),懒拉 bgm 条目 ──
  // 收了但缺集数的不问:打包时刚问过,bgm 上也没有。集数只替在追的问。
  const enriched = useRef(new Set<number>())
  useEffect(() => {
    const mine = (s: Show) => isTracked(tracking, s.id)
    const targets = (showsRef.current ?? [])
      .filter((s) => (!s.image || (!s.epsTotal && mine(s))) && !packed.current.has(s.id) && !enriched.current.has(s.id))
      .sort((a, b) => Number(mine(b)) - Number(mine(a))) // 在追的先补
    if (targets.length === 0) return
    let alive = true
    // 途中改了收藏、这一轮作废了,取到的照样用上
    fillSubjects(targets, () => alive, applySubjectInfo, enriched.current, 40)
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shows?.length, tracking.status]) // 条目本身补全了不重跑,多了、少了才重跑

  /** 用取到的条目信息补上日历里缺的几项。没有可补的就原样返回,整张日历不重新计算 */
  const applySubjectInfo = useCallback((info: SubjectInfo) => {
    const fill = (list: Show[]): Show[] => {
      const s = list.find((x) => x.id === info.id)
      if (!s) return list
      const more: Partial<Show> = {
        platform: info.platform ?? s.platform,
        epsTotal: s.epsTotal ?? info.eps,
        image: s.image ?? info.image,
        score: s.score ?? info.score,
        rank: s.rank ?? info.rank,
        ratingTotal: s.ratingTotal ?? info.ratingTotal,
        wish: s.wish ?? (s.upcoming ? info.wish : undefined), // 只有下季番剧显示想看人数
      }
      return (Object.keys(more) as (keyof Show)[]).some((k) => more[k] !== s[k]) ? list.map((x) => (x === s ? { ...s, ...more } : x)) : list
    }
    setShows((prev) => prev && fill(prev))
    setNextUp((prev) => {
      const shows = prev && fill(prev.shows)
      return shows && shows !== prev.shows ? { ...prev, shows } : prev
    })
  }, [])


  // ── 好友进度 ───────────────────────────────────────────────────
  useEffect(() => {
    let alive = true
    if (settings.friends.length === 0) {
      setFriendsMap(new Map())
      setFriendErrors({})
      return
    }
    ;(async () => {
      const map: FriendsMap = new Map()
      const errs: Record<string, FriendError['kind']> = {}
      for (const user of settings.friends) {
        try {
          const cols = await fetchFriendWatching(user)
          for (const c of cols) {
            let m = map.get(c.subjectId)
            if (!m) {
              m = new Map()
              map.set(c.subjectId, m)
            }
            m.set(user, { ep: c.ep, updatedAt: c.updatedAt })
          }
        } catch (e) {
          errs[user] = e instanceof FriendError ? e.kind : 'network'
        }
        if (!alive) return
      }
      if (alive) {
        setFriendsMap(map)
        setFriendErrors(errs)
      }
    })()
    return () => {
      alive = false
    }
  }, [settings.friends])

  const today = airDay(now, settings)
  const anchor = cursor ?? today
  const period = useMemo(() => periodFor(anchor, view, settings), [anchor.y, anchor.mo, anchor.d, view, settings])
  const current = periodFor(today, view, settings)
  const seasonSel = period.season
  const seasonStart = seasonStartOf(seasonSel)
  const archive = seasonSel < current.season
  const nextKey = quarter(moveDay(today, 'season', 1))
  const todayIdx = (today.wd - settings.weekStart + 7) % 7
  const selDay = dayNumber(period.day) - dayNumber(period.week)
  const weekCursor = (dayNumber(period.week) - dayNumber(today) + todayIdx) / 7
  const allShows = useMemo(() => {
    if (!historyData || !shows || !seasonSrc) return null
    const map = buildTimeline(historyData, shows, nextUp, seasonSrc.bd, seasonSrc.enh, Date.now())
    for (const [key, fix] of Object.entries(overrides)) {
      const show = map.get(+key)
      if (show) map.set(+key, withOverride(show, fix))
    }
    return map
  }, [shows, historyData, nextUp, seasonSrc, overrides])
  const index = useMemo(() => allShows && quarterIndex(allShows.values()), [allShows])
  const menuSeasons = useMemo(() => [...new Set([
    ...seasonList, current.season, nextKey, seasonSel, ...[...(index?.keys() ?? [])].filter((key) => key < '201401'),
  ])].sort().reverse(), [seasonList, seasonSel, current.season, nextKey, index])
  const otherSeasons = menuSeasons.filter((key) => key !== current.season && key !== nextKey)
  const library = useMemo(() => account ? cachedLibrary(account.username)?.items ?? [] : [],
    [account?.username, sync.at, tracking.owner])
  const watching = useMemo(() => account && allShows ? watchingShows(allShows, tracking, library, overrides) : NO_SHOWS,
    [account?.username, allShows, tracking.status, library, overrides])
  const selected = useMemo(() => {
    if (!index) return null
    if (!personal) return roster(candidates(index, period), period, settings, now, false)
    const seasonPool = period.view === 'season' ? candidates(index, period) : undefined
    return roster(watching, period, settings, now, true, seasonPool)
  }, [index, personal, watching, period, settings, now])
  const effShows = selected ? (personal ? watching : selected.main) : null

  const setOverride = useCallback((id: number, fix: AirFix | null) => {
    const overrides = { ...local.get().overrides }
    if (fix === null) delete overrides[id]
    else overrides[id] = fix
    local.update({ overrides })
  }, [])

  // 整季都没有产地资料(归档包)时不按产地筛,否则取消过「未知」的人会看到一张空表
  const hasRegions = useMemo(() => !!effShows?.some((s) => s.region !== 'unknown'), [effShows])

  // ── 过滤 ───────────────────────────────────────────────────────
  const states = useMemo(() => periodStates(personal ? [] : effShows ?? [], period, settings, now),
    [effShows, period, settings, now, personal])
  const scoped = useMemo(() => {
    if (!effShows) return []
    const q = query.trim().toLowerCase()
    const choices: FilterPrefs = { ...filters, status: 'all' }
    return effShows.filter((s) => {
      if (!personal && !matchesBroadcast(s, choices, tracking, states.get(s.id), hasRegions)) return false
      if (q) {
        const hay = `${s.nameCn} ${s.nameJp} ${s.nameHant ?? ''} ${s.nameEn ?? ''} ${(s.tags ?? []).join(' ')}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [effShows, personal, hasRegions, filters, query, tracking.status, states])
  const matches = useMemo(() => {
    const chosen = selectedStatus(filter)
    return personal || !chosen.length ? scoped : scoped.filter((s) => chosen.includes(tracking.status[s.id] ?? 'none'))
  }, [scoped, personal, filter, tracking.status])

  const filtered = useMemo(() => {
    if (!personal || !selected) return { main: matches, groups: undefined }
    if (!query.trim()) return selected
    const ids = new Set(matches.map((s) => s.id))
    const keep = (s: Show) => ids.has(s.id)
    const { other, off, ended, future, unknown } = selected.groups
    return { main: selected.main.filter(keep), groups: {
      other: other.filter(keep),
      off: off.filter(keep), ended: ended.filter(keep), future: future.filter(keep), unknown: unknown.filter(keep),
    } }
  }, [matches, personal, selected, query])
  const visibleShows = filtered.main

  // 筛选面板的 facet 统计(基于未过滤全集,数量不随选择跳动)
  const facets = useMemo(() => {
    const counts = classifyCounts(effShows ?? [], states)
    const choices = (values: Map<string, number>, picked: string[], limit?: number) => {
      const ordered = [...values].sort((a, b) => b[1] - a[1]).slice(0, limit)
      for (const key of picked) if (!ordered.some(([k]) => k === key)) ordered.push([key, values.get(key) ?? 0])
      return ordered
    }
    return { ...counts, src: choices(counts.src, srcSel), tags: choices(counts.tags, tagSel, 24) }
  }, [effShows, states, srcSel, tagSel])

  const advCount =
    (contSel.length < DEFAULT_FILTERS.cont.length ? 1 : 0) +
    (hasRegions && regSel.length < DEFAULT_FILTERS.reg.length ? 1 : 0) +
    (repMin > 0 ? 1 : 0) +
    (formats.length < DEFAULT_FILTERS.formats.length ? 1 : 0) +
    (modes.length < DEFAULT_FILTERS.modes.length ? 1 : 0) +
    (srcSel.length ? 1 : 0) +
    (tagSel.length ? 1 : 0)

  // 点击面板外关闭
  useClickOutside(advOpen, (el) => !!el.closest('.adv-wrap'), () => setAdvOpen(false))

  const stats = useMemo(() => {
    const counts = statusCounts(scoped, tracking)
    return { ...counts, none: counts.all - COLLECTION_STATES.reduce((n, s) => n + counts[s.k], 0) }
  }, [scoped, tracking.status])
  const tracked = useMemo(() => [...(allShows?.values() ?? [])].filter((s) => isTracked(tracking, s.id)),
    [allShows, tracking.status])
  const exportIcs = useCallback(async (share = false) => {
    const ics = buildIcs(tracked, tracking, Date.now())
    if (!ics.includes('BEGIN:VEVENT')) {
      window.alert(t('暂无可导出的放送。日历仅包含在看和想看番剧的后续更新。'))
      return
    }
    try {
      await downloadIcs(ics, share)
    } catch {
      window.alert(t('无法导出日历，请检查可用空间或选择其他应用。'))
    }
  }, [tracked, tracking])

  const wide = useMedia(WIDE)
  const phone = useMedia(PHONE)
  const compactFilters = useMedia(settings.lang === 'en' ? '(max-width: 1579px)' : '(max-width: 1309px)')
  const openShow = openId === null ? null : personal ?
    watching.find((show) => show.id === openId) ?? null : allShows?.get(openId) ?? null
  useEffect(() => {
    if (personal && openId !== null && tracking.status[openId] !== 'watching') setOpenId(null)
  }, [personal, tracking.status, openId])

  // 点卡片打开详情;侧栏收起时自动展开
  const openDetail = useCallback(
    (id: number, occurrence?: Occurrence) => {
      const open = () => { setOpenId(id); setOpenOccurrence(occurrence) }
      if (wide && settings.panelOpen) withViewTransition(open, 'panel')
      else open() // 窄屏是弹窗,自带入场;侧栏收着时列宽要变,淡化会叠出两张表
    },
    [wide, settings.panelOpen],
  )
  const jumpToDay = (offset: number) => withViewTransition(() => {
    setOpenOccurrence(undefined)
    setCursor(offset ? addDays(today, offset) : null)
    setView('day')
  })
  const focusDay = (offset: number) => {
    setOpenOccurrence(undefined)
    setCursor(offset ? addDays(today, offset) : null)
  }
  const selectQuarter = (key: string) => withViewTransition(() => {
    setCursor(quarterCursor(key, current.season))
    setOpenId(null)
  })
  const changeView = (next: View) => withViewTransition(() => {
    if (view !== next) setOpenOccurrence(undefined)
    setView(next)
  })
  const changeFilter = (f: Filter) => withViewTransition(() => patchFilters({ status: toggleStatus(filter, f) }), 'table')
  const turn = (delta: number) => withViewTransition(() => {
    setCursor((old) => moveDay(old ?? today, view, delta))
    setOpenId(null)
  })
  const resetPeriod = () => withViewTransition(() => { setCursor(null); setOpenId(null) })

  // 点详情页的题材标签 → 落到筛选面板的题材项(精确匹配,筛选按钮亮起计数)
  const searchTag = useCallback(
    (t: string) => {
      patchFilters({ tag: [t] })
      if (!wide) setOpenId(null)
    },
    [wide],
  )

  useLayoutEffect(() => {
    document.querySelector('.view-area')?.scrollTo(0, 0)
  }, [page, scope, view, period.lo])

  useKeys((e) => {
    if (page !== 'timetable') return
    switch (e.key.toLowerCase()) {
      case 'arrowleft': turn(-1); break
      case 'arrowright': turn(1); break
      case 'home': resetPeriod(); break
      case 'd': changeView('day'); break
      case 'w': changeView('week'); break
      case 'm': changeView('month'); break
      case 's': changeView('season'); break
      case 'escape':
        if (advOpen) setAdvOpen(false)
        else if (phone && searchOpen) setSearchOpen(false)
        else if (phone && query) setQuery('')
        else return
        break
      default: return
    }
    e.preventDefault()
    return true
  })

  // 侧栏收起时点开番剧,临时展开;关闭详情后收回
  const panelOn = wide && (settings.panelOpen || openShow !== null)
  const viewProps = { tracking, settings, now, seasonStart, friendsMap, continuityFilter: personal ? undefined : contSel, onOpen: openDetail, openId: wide ? openId : null }
  const loadError = errors.live
  findShow.current = (id) => allShows?.get(id) ?? watching.find((s) => s.id === id)
  const libraryNames = useMemo(() => new Map(library.map((item) => [item.id, item.nameCn || item.name])), [library])
  const nameOf = (id: number) => {
    const s = findShow.current(id)
    return s ? displayName(s) : libraryNames.get(id) || `#${id}`
  }


  const subPage = (el: ReactNode) => (
    <ErrorBoundary key={page} onBack={() => gotoPage('timetable')}>
      <Suspense fallback={<div className="loading">{t('正在加载…')}</div>}>{el}</Suspense>
    </ErrorBoundary>
  )

  // 日历上方的提示
  const failedCount = account && !account.invalid ? sync.failed.length : 0
  const conflictCount = account ? sync.conflicts.length : 0
  const enhanceMissing = page === 'timetable' && (noEnhance || !!historyData?.failed.length)
  const partial = page === 'timetable' && (seasonSel < '201401' || seasonSel > nextKey)
  const allHidden = page === 'timetable' && !!effShows?.length && matches.length === 0

  const navItems: NavKey[] = ['mine', 'broadcast', 'stats']
  const navCurrent: NavKey = page === 'timetable' ? scope : 'stats'
  const goNav = (k: NavKey) => {
    if (k === 'stats') return gotoPage(k)
    if (k === 'mine' && !account) {
      loginToMine.current = true
      setShowSettings('account')
      return
    }
    gotoPage('timetable')
    if (scope === k) return
    withViewTransition(() => {
      setScope(k)
      setView(scopeView(k, settings))
      setQuery('')
      setOpenId(null)
      setAdvOpen(false)
      patchSettings({ lastPage: k })
    })
  }

  const tzSeg = (
    <span className="seg small" title={t('时区')}>
      <button className={settings.tzMode === 'local' ? 'on' : ''} onClick={() => patchSettings({ tzMode: 'local' })}>
        {t('本地时间')}
      </button>
      <button className={settings.tzMode === 'jst' ? 'on' : ''} onClick={() => patchSettings({ tzMode: 'jst' })}>
        {t('日本时间')}
      </button>
    </span>
  )

  // 宽屏侧栏和窄屏弹窗里的详情共用的参数
  const requireAccount = <Args extends unknown[]>(action: (...args: Args) => void) => (...args: Args) => {
    if (!account || engine.get().switching) return setShowSettings('account')
    action(...args)
  }
  const detailProps = {
    period,
    occurrence: openShow && view !== 'season' ? openOccurrence : undefined,
    tracking,
    settings,
    now,
    seasonStart,
    friendsMap,
    onSetStatus: requireAccount(engine.setStatus),
    onSetWatched: requireAccount((id: number, to: number) => {
      if (!Number.isSafeInteger(to) || to < 0) return
      const from = tracking.watched[id] ?? 0
      if (to - from >= 12) return setJump({ id, from, to, owner: account?.username })
      if (to !== from) engine.setWatched(id, to)
    }),
    onSetRate: requireAccount(engine.setRate),
    onSetMemo: requireAccount(engine.setMemo),
    stored: local.saved,
    onSetOverride: setOverride,
    onSubjectInfo: applySubjectInfo,
    onTag: personal ? undefined : searchTag,
  }

  return (
    <div className="container">
      <header className="site-header">
        <h1>
          <img className="brand-icon" src="./icon.svg" width="30" height="30" alt="" />
          <span className="brand-name">{t('追番日历')}</span>
          <Dropdown
            className="season-sel"
            title={t('切换季度')}
            inline
            value={seasonSel}
            summary={phone ? (page === 'timetable' && view === 'season' ? t('切换季度') : fmtSeason(seasonSel)) : undefined}
            reselect
            onChange={(key) => { gotoPage('timetable'); selectQuarter(key) }}
            groups={[
              {
                options: [
                  { value: current.season, label: `${fmtSeason(current.season)}${t('（当季）')}` },
                  { value: nextKey, label: `${fmtSeason(nextKey)}${t('（下季）')}` },
                ],
              },
              ...Object.entries(
                otherSeasons
                  .reduce<Record<string, string[]>>((acc, s) => {
                    ;(acc[s.slice(0, 4)] ??= []).push(s)
                    return acc
                  }, {}),
              )
                .sort(([a], [b]) => b.localeCompare(a)) // 年份键会被对象按数值升序排,这里按新→旧
                .map(([year, list]) => ({
                  label: year,
                  options: [...list].sort().map((s) => ({ value: s, label: fmtSeasonShort(s), title: fmtSeason(s) })), // 一行内 1→10 月
                })),
            ]}
          />
        </h1>
        {!phone && <PageNav items={navItems} current={navCurrent} onGo={goNav} />}
        <span className="spacer" />
        {!phone && page === 'timetable' && (
          <label className="searchbox">
            <Icon name="search" />
            <input type="search" className="search" placeholder={t('搜索标题或标签')} value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
        )}
        <SyncIndicator sync={sync} onOpen={() => setShowSettings(getDisk().unavailable || getDisk().failed ? 'storage' :
          account?.token && !account.invalid ? 'sync' : 'account')} />
        <button className="iconbtn" aria-label={t('设置')} title={t('设置')} onClick={() => setShowSettings(true)}>
          <Icon name="gear" size={phone ? 21 : 16} />
          {!phone && t('设置')}
        </button>
      </header>

      {page === 'timetable' && (
      <div className="toolbar">
        <span className="seg">
          {(
            [
              ['day', '日'],
              ['week', '周'],
              ['month', '月'],
              ['season', '季'],
            ] as [View, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              className={view === k ? 'on' : ''}
              aria-pressed={view === k}
              onClick={() => changeView(k)}
            >
              {t(label)}
            </button>
          ))}
        </span>

        <span className="period-nav">
          <PeriodNav key={view} period={period} current={current} onPage={turn} onToday={resetPeriod}
            calendar={(close) => (
              <MiniCal
                shows={personal ? watching : tracked}
                tracking={tracking}
                settings={settings}
                now={now}
                selected={dayNumber(anchor) - dayNumber(today)}
                onJumpDay={(offset) => { close(); jumpToDay(offset) }}
              />
            )}
          />
        </span>
        <span className="spacer" style={{ flex: 1 }} />
        {personal ? (
          <span className="watch-summary">
            {t('在看 {n} 部', { n: watching.length })}
            <span>{t(view === 'season' ? '本季在看 {n} 部' : '有放送 {n} 部', { n: visibleShows.length })}</span>
            {query.trim() && <span>{t('匹配 {n} 部', { n: matches.length })}</span>}
          </span>
        ) : <>
        {compactFilters ? (
          <Dropdown
            align="right"
            className={`chip chip-dd${filter === 'all' ? '' : ' on'}`}
            title={t('显示范围')}
            value={statusKeys[0]}
            selected={statusKeys}
            summary={statuses.length > 1 ? t('已选 {n} 种状态', { n: statuses.length }) : undefined}
            onChange={(v) => changeFilter(v as Filter)}
            groups={[{ options: FILTERS.map((f) => ({ value: f.k, label: stats ? `${t(f.label)} · ${stats[f.k]}` : t(f.label) })) }]}
          />
        ) : (
          <span className="seg who">
            {FILTERS.map((f) => (
              <button key={f.k} aria-pressed={statusKeys.includes(f.k)} className={statusKeys.includes(f.k) ? (f.k === 'all' ? 'on' : 'on sel') : ''} onClick={() => changeFilter(f.k)}>
                {f.k !== 'all' && f.k !== 'none' ? <b className={`sw ${f.k}`} /> : null}
                {t(f.label)}
                {stats ? <i>{stats[f.k]}</i> : null}
              </button>
            ))}
          </span>
        )}

        <span className="adv-wrap">
          <button
            className={`chip${advCount > 0 ? ' on' : ''}`}
            title={t('按连载状态、类型、放送方式等筛选')}
            aria-expanded={advOpen}
            onClick={() => setAdvOpen((v) => !v)}
          >
            <Icon name="sliders" />
            {t('筛选')}
            {advCount > 0 ? <b className="cnt">{advCount}</b> : null}
          </button>
          {advOpen && (
            <div className="filter-pop">
              <ChipRow
                label={t('连载状态')}
                all={contSel.length === DEFAULT_FILTERS.cont.length} reset={() => patchFilters({ cont: DEFAULT_FILTERS.cont })}
                chips={CONT_OPTS.map((o) => ({
                  key: o.k,
                  text: t(o.label),
                  title: t(o.title),
                  count: facets.cont[o.k],
                  on: contSel.includes(o.k),
                  onClick: () => patchFilters({ cont: toggleChoice(contSel, o.k, DEFAULT_FILTERS.cont) }),
                }))}
              />
              <ChipRow label={t('作品类型')} all={formats.length === DEFAULT_FILTERS.formats.length}
                reset={() => patchFilters({ formats: DEFAULT_FILTERS.formats })} chips={DEFAULT_FILTERS.formats.map((key) => ({
                key, text: t(FORMATS[key]), count: facets.formats[key], on: formats.includes(key),
                onClick: () => patchFilters({ formats: toggleChoice(formats, key, DEFAULT_FILTERS.formats) }),
              }))} />
              <ChipRow label={t('放送方式')} all={modes.length === DEFAULT_FILTERS.modes.length}
                reset={() => patchFilters({ modes: DEFAULT_FILTERS.modes })} chips={DEFAULT_FILTERS.modes.map((key) => ({
                key, text: t(RELEASES[key]), count: facets.modes[key], on: modes.includes(key),
                onClick: () => patchFilters({ modes: toggleChoice(modes, key, DEFAULT_FILTERS.modes) }),
              }))} />
              {hasRegions && (facets.reg.cn + facets.reg.other + facets.reg.unknown > 0 || regSel.length < DEFAULT_FILTERS.reg.length) && (
                <ChipRow
                  label={t('产地')}
                  all={regSel.length === DEFAULT_FILTERS.reg.length} reset={() => patchFilters({ reg: DEFAULT_FILTERS.reg })}
                  chips={REG_OPTS.filter((o) => facets.reg[o.k] > 0 || regSel.length < DEFAULT_FILTERS.reg.length).map((o) => ({
                    key: o.k,
                    text: t(o.label),
                    title: t(o.title),
                    count: facets.reg[o.k],
                    on: regSel.includes(o.k),
                    onClick: () => patchFilters({ reg: toggleChoice(regSel, o.k, DEFAULT_FILTERS.reg) }),
                  }))}
                />
              )}
              <div className="fp-row">
                <span className="fp-t">{t('评分')}</span>
                <span className="seg small">
                  {REP_OPTS.map((o) => (
                    <button key={o.v} className={repMin === o.v ? 'on' : ''} onClick={() => patchFilters({ repMin: o.v })}>
                      {o.v === 0 ? t('不限') : o.label}
                    </button>
                  ))}
                </span>
                <span className="fp-hint">{t('按评分人数加权计算')}</span>
              </div>
              {facets.src.length > 0 && (
                <ChipRow
                  label={t('来源')}
                  chips={facets.src.map(([k, n]) => ({ key: k, text: k, count: n, on: srcSel.includes(k), onClick: () => patchFilters({ src: srcSel.includes(k) ? srcSel.filter((s) => s !== k) : [...srcSel, k] }) }))}
                />
              )}
              {facets.tags.length > 0 && (
                <ChipRow
                  label={t('题材')}
                  chips={facets.tags.map(([k, n]) => ({ key: k, text: k, count: n, on: tagSel.includes(k), onClick: () => patchFilters({ tag: tagSel.includes(k) ? tagSel.filter((s) => s !== k) : [...tagSel, k] }) }))}
                />
              )}
              <div className="fp-row">
                <span className="fp-t">{t('时区')}</span>
                {tzSeg}
              </div>
              <div className="fp-row">
                <button className="iconbtn" disabled={advCount === 0 && filter === 'all'} onClick={() => patchFilters(DEFAULT_FILTERS)}>
                  {t('清除筛选')}
                </button>
                <span className="fp-explain">{t('同组可多选，全部含未分类作品')}</span>
                <span className="fp-result">{t('匹配 {n} 部', { n: visibleShows.length })}</span>
              </div>
            </div>
          )}
        </span>

        </>}
        {phone && (
          <button className={`chip find-toggle${searchOpen || query ? ' on' : ''}`} title={t('搜索')} aria-label={t('搜索')} aria-expanded={searchOpen} onClick={() => setSearchOpen((v) => !v)}>
            <Icon name="search" size={19} />
          </button>
        )}
        {phone && searchOpen && (
          <input
            type="search"
            className="search"
            placeholder={t('搜索标题或标签')}
            value={query}
            autoFocus={phone}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}

        {wide && (
          <button
            className="iconbtn"
            title={panelOn ? t('收起侧栏') : t('展开侧栏')}
            aria-expanded={panelOn}
            onClick={() => {
              setOpenId(null)
              patchSettings({ panelOpen: !panelOn })
            }}
          >
            <Icon name="panel" />
          </button>
        )}
      </div>

      )}

      {(failedCount > 0 || conflictCount > 0 || enhanceMissing || allHidden || partial) && (
        <div className="notices">
          {(failedCount > 0 || conflictCount > 0) && (
            <Notice err={failedCount > 0} action={t('查看')} onAction={() => setShowSettings('sync')}>
              {failedCount > 0 && conflictCount > 0
                ? t('{n} 条更改未上传，{m} 项记录需要选择', { n: failedCount, m: conflictCount })
                : failedCount > 0
                  ? t('{n} 条更改未上传', { n: failedCount })
                  : t('{n} 项记录需要选择', { n: conflictCount })}
            </Notice>
          )}
          {partial && <div className="notice">
            {t(seasonSel < '201401' ? '早期资料不完整，部分作品仅有放送日期。' : '远期放送安排尚不完整。')}
          </div>}
          {enhanceMissing && (
            <Notice
              err
              action={t(reloading ? '正在加载…' : '重新加载')}
              disabled={reloading}
              onAction={() => {
                setReloading(true)
                setDataTry((n) => n + 1)
              }}
            >
              {t('放送校正数据未加载，部分时间可能不准确')}
            </Notice>
          )}
          {allHidden && (
            <Notice
              action={t('清除筛选')}
              onAction={() => {
                if (!personal) patchFilters(DEFAULT_FILTERS)
                setQuery('')
              }}
            >
              {t('{n} 部番剧因筛选条件未显示', { n: effShows!.length })}
            </Notice>
          )}
        </div>
      )}

      {page === 'stats' ? (
        <div className="content-row">
          <div className="view-area">
            {subPage(
              <StatsPage
                key={account?.id ?? account?.username ?? ''}
                account={account}
                tracking={tracking}
                lookup={findShow.current}
                onSync={() => engine.sync(true)}
                loading={sync.busy}
                syncError={sync.error?.kind === 'sync' ? sync.error.detail || 'offline' : undefined}
                onLogin={() => setShowSettings('account')}
                seasonList={menuSeasons}
                friends={settings.friends}
                onOpenSeason={(s) => {
                  gotoPage('timetable')
                  if (personal) goNav('broadcast')
                  selectQuarter(s)
                }}
                onClose={() => gotoPage('timetable')}
              />,
            )}
          </div>
        </div>
      ) : loadError && !effShows ? (
        <div className="error-box">
          {t('无法加载放送数据。请检查网络连接后重试。')}
          <div className="error-actions">
            <button className="iconbtn accent" onClick={() => setDataTry((n) => n + 1)}>
              {t('重试')}
            </button>
          </div>
          <p className="error-detail">{t('详细信息：{e}', { e: /HTTP \d+/.exec(String(loadError))?.[0] ?? t('网络连接失败') })}</p>
        </div>
      ) : effShows === null ? (
        <div className="loading">
          {archive ? t('正在加载 {s}日历…', { s: fmtSeason(seasonSel) }) : t('正在加载本季日历…')}
        </div>
      ) : (
        <div className="content-row">
          <KeepPlace key={`${scope} ${view} ${period.lo}`} on={[visibleShows, panelOn]} anchor={openId}>
            {personal && !watching.length ? (
              <div className="empty-range">{t(sync.busy ? '正在同步…' : '暂无在看的动画')}</div>
            ) : <>
              {view === 'season' && <SeasonView shows={visibleShows} phone={phone} {...viewProps} />}
              {(view === 'day' || view === 'week') && (
                <WeekView
                  layout={view}
                  phone={phone}
                  selDay={selDay}
                  onSelDay={(i) => focusDay(weekCursor * 7 + i - todayIdx)}
                  onJumpDay={jumpToDay}
                  shows={visibleShows}
                  weekOffset={weekCursor}
                  {...viewProps}
                />
              )}
              {view === 'month' && (
                <MonthView
                  shows={visibleShows}
                  cursor={period.day}
                  onSelect={focusDay}
                  onJumpDay={jumpToDay}
                  phone={phone}
                  {...viewProps}
                />
              )}
              {!visibleShows.length && !filtered.groups?.other.length && !allHidden && view !== 'day' && (
                <div className="empty-range">{t('所选时段暂无放送记录')}</div>
              )}
              {personal && filtered.groups && <WatchingGroups period={period} groups={filtered.groups}
                searching={!!query.trim()} {...viewProps} />}
            </>}
          </KeepPlace>
          {wide && (
            <SidePanel
              {...detailProps}
              open={panelOn}
              openShow={openShow}
              shows={effShows}
              personal={personal}
              hasLocalOverride={openShow ? openShow.id in overrides : false}
              width={settings.panelWidth}
              onResizeEnd={(w) =>
                w === null
                  ? (setOpenId(null), patchSettings({ panelOpen: false }))
                  : patchSettings({ panelWidth: w })
              }
              onOpen={openDetail}
              onClose={() => (settings.panelOpen ? withViewTransition(() => setOpenId(null), 'panel') : setOpenId(null))}
            />
          )}
        </div>
      )}

      {phone && <PageNav items={navItems} current={navCurrent} onGo={goNav} />}
      {!wide && page === 'timetable' && openShow && (
        <DetailModal {...detailProps} show={openShow} hasLocalOverride={openShow.id in overrides} onClose={() => setOpenId(null)} />
      )}

      {showAbout && (
        <ErrorBoundary onBack={() => setShowAbout(false)}>
          <Suspense>
            <AboutModal onClose={() => setShowAbout(false)} onHelp={() => { setShowAbout(false); setShowHelp(true) }} />
          </Suspense>
        </ErrorBoundary>
      )}
      {showHelp && <HelpModal onClose={() => setShowHelp(false)} />}
      {showLocalImport && account && account.kind !== 'local' && account.token && (
        <LocalImportDialog account={account} nameOf={nameOf} onClose={() => setShowLocalImport(false)} onImport={importLocalRecords} />
      )}
      {updateRelease && <UpdateDialog release={updateRelease} onLater={() => setUpdateRelease(null)} onSkip={() => {
        patchSettings({ skippedVersion: updateRelease.version })
        setUpdateRelease(null)
      }} />}

      {jump && <ProgressCheck name={nameOf(jump.id)} from={jump.from} to={jump.to}
        cancel={() => setJump(null)}
        apply={() => {
          if (account && account.username === jump.owner && (tracking.watched[jump.id] ?? 0) === jump.from)
            engine.setWatched(jump.id, jump.to)
          setJump(null)
        }}
      />}
      {!android && <ExitDialog engine={engine} local={local} />}
      {showSettings && (
        <SettingsPanel
          settings={settings}
          friendErrors={friendErrors}
          account={account}
          initial={showSettings === true ? 'general' : showSettings}
          sync={sync}
          nameOf={nameOf}
          onRefreshPublic={(rebuild = false) => refreshPublic(true, rebuild)}
          onLogin={bgmLogin}
          onUseLocal={useLocalAccount}
          onChangeLocalAvatar={changeLocalAvatar}
          onImportLocal={() => setShowLocalImport(true)}
          onHelp={() => { setShowSettings(false); setShowHelp(true) }}
          onLogout={endSession}
          onSyncNow={() => void engine.sync(true)}
          onResolve={(c, side) => engine.resolve(c, side)}
          onResolveAll={(side) => engine.resolveAll(side)}
          onChange={patchSettings}
          onExportIcs={exportIcs}
          onAbout={() => {
            setShowSettings(false)
            setShowAbout(true)
          }}
          onClose={() => { loginToMine.current = false; setShowSettings(false) }}
        />
      )}
    </div>
  )
}

function ProgressCheck({ name, from, to, cancel, apply }: {
  name: string; from: number; to: number; cancel: () => void; apply: () => void
}) {
  useEscape(cancel)
  return <div className="overlay prefs-overlay" role="alertdialog" aria-modal="true" aria-label={t('确认批量标记')}>
    <div className="modal exit-modal">
      <h2 className="modal-t">{t('确认批量标记')}</h2>
      <p>{t('将《{name}》从 {a} 话改到 {b} 话？同步时会先核对 Bangumi 正片列表。', { name, a: from, b: to })}</p>
      <div className="set-row">
        <button className="iconbtn" autoFocus onClick={cancel}>{t('取消')}</button>
        <button className="iconbtn accent" onClick={apply}>{t('全部标为已看')}</button>
      </div>
    </div>
  </div>
}
