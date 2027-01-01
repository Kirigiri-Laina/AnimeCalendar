import { memory } from './memory'
import { isWatchStatus } from './collection'
import type { AirFix, Cancelled, CollectMemo, Edited, Settings, Tracking, WatchStatus } from '../types'
import type { Continuity } from './progress'
import type { AnimeFormat, ReleaseMode } from '../types'
import { FORMATS, RELEASES } from './release'
import { sourceKey, unrestricted, type Selection } from './selection'
import { detectLang } from './i18n'
import { FULL_SCORE_RANGE, readScoreRange, type ScoreRange } from './score'
import { saveItem } from './storage'

export const DATA_KEY = 'btt:v1'
export const LOG_KEY = 'btt:log'

export type RegionClass = 'jp' | 'cn' | 'other'
export type StatusChoice = WatchStatus | 'none'

export interface FilterPrefs extends ScoreRange {
  status: 'all' | StatusChoice | StatusChoice[]
  cont: Selection<Continuity>
  formats: Selection<AnimeFormat>
  modes: Selection<ReleaseMode>
  reg: Selection<RegionClass>
  src: Selection
  tag: Selection
}

const CONT_ALL: Continuity[] = ['new', 'carry', 'long']
const REG_ALL: RegionClass[] = ['jp', 'cn', 'other']
export const FORMAT_KEYS = Object.keys(FORMATS) as AnimeFormat[]
export const MODE_KEYS = Object.keys(RELEASES) as ReleaseMode[]

export const DEFAULT_FILTERS: FilterPrefs = {
  status: 'all', ...FULL_SCORE_RANGE, cont: unrestricted(), reg: unrestricted(),
  formats: unrestricted(), modes: unrestricted(), src: unrestricted(), tag: unrestricted(),
}

const choices = (value: unknown) => [...new Set((Array.isArray(value) ? value : [value])
  .filter((v): v is string => typeof v === 'string' && !!v.trim()))]

function readSelection<T extends string = string>(raw: unknown, allowed?: T[], normalize?: (key: string) => string): Selection<T> {
  const keys = (v: unknown) => [...new Set(choices(v).map(k => normalize ? normalize(k) : k)
    .filter((key): key is T => !allowed || allowed.includes(key as T)))]
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const pair = raw as Record<string, unknown>
    const exclude = keys(pair.exclude)
    return { include: keys(pair.include).filter(key => !exclude.includes(key)), exclude }
  }
  // 旧版固定选项用全选数组表示不限，来源和题材则保存实际选择。
  const include = keys(raw)
  return allowed && include.length === allowed.length ? unrestricted() : { include, exclude: [] }
}

function readRegion(raw: unknown): Selection<RegionClass> {
  const old = choices(raw)
  // 旧版含未知产地时，排除其余已知产地可以保留同一批作品。
  if (old.includes('unknown')) return { include: [], exclude: REG_ALL.filter(k => !old.includes(k)) }
  if (REG_ALL.every(k => old.includes(k))) return { include: [...REG_ALL], exclude: [] }
  return readSelection(raw, REG_ALL)
}

function sanitizeFilters(f: unknown): FilterPrefs {
  const o = (f ?? {}) as Record<string, unknown>
  const statuses = choices(o.status).filter((x): x is StatusChoice => x === 'none' || isWatchStatus(x))
  return {
    status: !statuses.length || statuses.length === 6 ? 'all' : statuses.length === 1 ? statuses[0] : statuses,
    cont: readSelection(o.cont, CONT_ALL),
    formats: readSelection(o.formats, FORMAT_KEYS),
    modes: readSelection(o.modes, MODE_KEYS),
    reg: readRegion(o.reg),
    ...readScoreRange(o.repMin, o.repMax),
    src: readSelection(o.src, undefined, sourceKey),
    tag: readSelection(o.tag),
  }
}

export interface Persisted {
  settings: Settings
  tracking: Tracking
  overrides: Record<number, AirFix> // 本机放送校正,优先于 enhance.json
  filters: FilterPrefs
}

/** 首访默认主题:系统明确偏好浅色 → 白色,否则 Bangumi 深色，已有选择时读取本机设置 */
const defaultTheme = (): Settings['theme'] =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'bgm-dark'

export const DEFAULT_SETTINGS: Settings = {
  theme: defaultTheme(),
  lang: detectLang(),
  tzMode: 'local',
  lateNightCutoff: 2, // 默认凌晨 2:00 前归前日(表记到 25:59)
  weekStart: 1,
  friends: [],
  panelOpen: true,
  panelWidth: 0,
  startPage: 'mine',
  lastPage: 'broadcast',
  personalView: 'week',
  broadcastView: 'season',
  expandWatchingGroups: false,
  rememberFilters: true,
  publicUpdates: true,
  checkUpdates: true,
  autoDownload: false,
  skippedVersion: '',
  imageLimit: 256,
  syncStartup: true,
  syncEdits: true,
  syncFocus: true,
  syncOnline: true,
  syncInterval: 15,
  exitSync: 'auto',
}

export const emptyTracking = (): Tracking => ({ status: {}, watched: {}, rates: {}, memos: {}, edited: {}, cancelled: {} })

const readRaw = (): string | null => {
  try {
    return memory.getItem(DATA_KEY)
  } catch {
    return null
  }
}

export const loadPersisted = (): Persisted =>
  parsePersisted(readRaw()) ?? {
    settings: { ...DEFAULT_SETTINGS },
    tracking: emptyTracking(),
    overrides: {},
    filters: { ...DEFAULT_FILTERS },
  }

/** 没有内容或内容坏了返回 null */
function parsePersisted(raw: string | null): Persisted | null {
  try {
    return raw ? sanitizePersisted(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

/** 只留认得的字段和类型对得上的值:旧版数据、导入的备份、手改过的存储,最坏也只是回到默认 */
export function sanitizePersisted(p: any): Persisted {
  const old = { ...(p?.settings ?? {}) }
  // 旧布尔版深夜表记迁移:开着的迁到新默认 2 点边界,关着的保持按实际日期
  if ('lateNight' in old && !('lateNightCutoff' in old)) old.lateNightCutoff = old.lateNight ? 2 : 0
  // 380 是以前写进每个人设置里的默认宽度,不代表拖动过
  if (old.panelWidth === 380) old.panelWidth = 0
  // 2.0 的默认视图只对原来的公共日历生效，保留原来的视图选择。
  if (!('broadcastView' in old) && ['day', 'week', 'month'].includes(old.defaultView)) old.broadcastView = old.defaultView
  const settings: any = { ...DEFAULT_SETTINGS }
  for (const [k, dflt] of Object.entries(DEFAULT_SETTINGS)) {
    const v = old[k]
    const choices = CHOICES[k as keyof Settings] as unknown[] | undefined
    const ok = choices ? choices.includes(v) : Array.isArray(dflt) ? Array.isArray(v) && v.every((x) => typeof x === 'string') : typeof v === typeof dflt
    if (ok) settings[k] = v
  }
  const tr = p?.tracking ?? {}
  return {
    settings,
    tracking: {
      status: mapOf<WatchStatus>(tr.status, isWatchStatus),
      watched: mapOf<number>(tr.watched, (v) => Number.isFinite(v) && v >= 0),
      rates: mapOf<number>(tr.rates, (v) => Number.isInteger(v) && v >= 1 && v <= 10),
      memos: mapOf<CollectMemo>(tr.memos, (v) => typeof v === 'object' && v !== null && (v.tags === undefined || Array.isArray(v.tags))),
      edited: mapOf<Edited>(tr.edited, (v) => typeof v === 'object' && v !== null && Object.values(v).every(Number.isFinite)),
      cancelled: mapOf<Cancelled>(tr.cancelled, (v) => Number.isFinite(v?.at) &&
        (v.was === undefined || typeof v.was === 'string') && (v.title === undefined || typeof v.title === 'string')),
      owner: typeof tr.owner === 'string' && tr.owner ? tr.owner : undefined,
    },
    overrides: mapOf<AirFix>(p?.overrides, (v) => typeof v === 'object' && v !== null),
    filters: settings.rememberFilters ? sanitizeFilters(p?.filters) : { ...DEFAULT_FILTERS },
  }
}
export const THEMES: [Settings['theme'], string][] = [
  ['bgm-dark', 'Bangumi 深色'],
  ['dark', '深色'],
  ['contrast', '高对比度'],
  ['light', '浅色'],
] // index.html 开头的防闪烁脚本里另有一份名单,加主题时一起改
const CHOICES: Partial<Record<keyof Settings, unknown[]>> = {
  theme: THEMES.map(([k]) => k),
  lang: ['zh-Hans', 'zh-Hant', 'ja', 'en'],
  tzMode: ['local', 'jst'],
  lateNightCutoff: [0, 1, 2, 3, 4, 5, 6],
  weekStart: [1, 7],
  startPage: ['mine', 'broadcast', 'last'],
  lastPage: ['mine', 'broadcast'],
  personalView: ['day', 'week', 'month', 'season'],
  broadcastView: ['day', 'week', 'month', 'season'],
  syncInterval: [0, 5, 15, 30, 60],
  exitSync: ['off', 'auto', 'required'],
  imageLimit: [0, 64, 128, 256, 512, 1024],
}
function mapOf<V>(m: unknown, ok: (v: any) => boolean): Record<number, V> {
  const out: Record<number, V> = {}
  if (typeof m === 'object' && m) for (const [k, v] of Object.entries(m)) if (/^\d+$/.test(k) && ok(v)) out[Number(k)] = v
  return out
}

const sameJson = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

/** 三方合并一张表:以 disk 为底,只叠加 mine 相对 base 改过的键。内容没变的值沿用原来的引用,不触发重新渲染。 */
function rebase<T extends object>(disk: T, base: T, mine: T): T {
  const out = { ...disk }
  for (const k of new Set([...Object.keys(disk), ...Object.keys(base), ...Object.keys(mine)]) as Set<keyof T>) {
    if (mine[k] === base[k]) {
      if (k in disk && sameJson(disk[k], base[k])) out[k] = base[k]
    } else if (mine[k] === undefined) delete out[k]
    else out[k] = mine[k]
  }
  return out
}

/**
 * 本机数据(btt:v1)。改动立即落盘;开着几个标签页时,每页只写自己改过的键,
 * 并跟随别的页写进来的内容 —— 整份覆盖会抹掉另一页刚记下的进度。
 * 筛选是每页自己的事:改了才写,不跟随别的页。
 */
export class LocalStore {
  private raw = readRaw() // 磁盘上的原文;没变就说明没有别的页写过
  private data = loadPersisted()
  private base = this.data // 上次和磁盘对齐时的内容
  private subs = new Set<() => void>()
  saved = true // 最近一次改动有没有真的存进去

  reset() {
    this.raw = readRaw()
    this.data = this.base = loadPersisted()
    this.saved = true
    this.emit()
  }

  get = () => this.data
  subscribe = (fn: () => void) => {
    this.subs.add(fn)
    return () => void this.subs.delete(fn)
  }

  update(patch: Partial<Persisted>) {
    this.data = { ...this.data, ...patch }
    const disk = this.follow()
    const kept = this.data.filters === this.base.filters && disk ? disk.filters : this.data.filters
    const text = JSON.stringify({ ...this.data, filters: kept })
    this.saved = saveItem(DATA_KEY, text)
    if (this.saved) {
      this.raw = text
      this.base = this.data
    }
    this.emit()
  }

  /** 另一个标签页写了 btt:v1 */
  pull = () => {
    const disk = this.follow()
    if (!disk) return
    this.raw = readRaw()
    this.base = { ...this.data, filters: this.base.filters }
    this.emit()
  }

  /** 把别的页写的内容并进 data;没有新内容返回 null */
  private follow(): Persisted | null {
    const raw = readRaw()
    const disk = raw === this.raw ? null : parsePersisted(raw)
    if (!disk) return null
    const { base, data: mine } = this
    const [a, b, c] = [disk.tracking, base.tracking, mine.tracking]
    // 本页刚换了账号:整份换掉,不和上一个人的记录逐条合并
    const switched = c.owner !== b.owner && b.owner !== undefined
    this.data = {
      settings: rebase(disk.settings, base.settings, mine.settings),
      tracking: switched
        ? c
        : {
            status: rebase(a.status, b.status, c.status),
            watched: rebase(a.watched, b.watched, c.watched),
            rates: rebase(a.rates, b.rates, c.rates),
            memos: rebase(a.memos, b.memos, c.memos),
            edited: rebase(a.edited, b.edited, c.edited),
            cancelled: rebase(a.cancelled, b.cancelled, c.cancelled),
            owner: c.owner === b.owner ? a.owner : c.owner,
          },
      overrides: rebase(disk.overrides, base.overrides, mine.overrides),
      filters: mine.filters,
    }
    return disk
  }

  private emit() {
    for (const fn of this.subs) fn()
  }
}

// ── 换账号:每个账号的记录各放各的 ─────────────────────────────

const shelfKey = (owner: string) => `btt:v1:of:${owner}`

/** 把当前记录(和操作日志)收进原主人名下,取出 owner 自己的。收不下(存储满)返回 null,什么都不动。 */
export function swapTracking(cur: Tracking, owner: string): Tracking | null {
  if (cur.owner && !saveItem(shelfKey(cur.owner), JSON.stringify({ tracking: cur, log: memory.getItem(LOG_KEY) }))) return null
  let mine: { tracking?: Tracking; log?: string | null } = {}
  try {
    mine = JSON.parse(memory.getItem(shelfKey(owner)) ?? '{}') ?? {}
  } catch {}
  if (mine.log) saveItem(LOG_KEY, mine.log)
  else memory.removeItem(LOG_KEY)
  memory.removeItem(shelfKey(owner))
  return { ...emptyTracking(), ...mine.tracking, owner }
}
