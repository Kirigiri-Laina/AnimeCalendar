import { memory } from './memory'
/**
 * 逐字段比较基准、本机和 Bangumi。单边修改直接采用，两边改成不同值时等待选择。
 * 收藏的更新时间可能来自其他字段，不能据此决定哪次修改优先。
 */
import { STATUS_TO_TYPE, TYPE_TO_STATUS } from './collection'
import type { CollectMemo, Tracking } from '../types'
import type { PushPatch } from './outbox'
import { saveItem } from './storage'

export { STATUS_TO_TYPE, TYPE_TO_STATUS }
export const FIELDS = ['type', 'ep', 'rate', 'tags', 'comment', 'private'] as const
export type Field = (typeof FIELDS)[number]

/** 收藏类型 0 表示未收藏，1 至 5 对应 Bangumi 的五种状态。 */
export interface Row {
  type: number
  ep: number
  rate: number
  tags: string[]
  comment: string
  private: boolean
}
/** bgm 上的一条,at = 收藏的更新时刻(ms,0 = 不知道) */
export type RemoteRow = Row & { at: number }
const NONE: RemoteRow = { type: 0, ep: 0, rate: 0, tags: [], comment: '', private: false, at: 0 }

/** 本机时钟与 bgm 可能有误差,相差 5 分钟以内不判断先后(估计值) */
const CLOCK_SLACK = 5 * 60_000
/** v0 接口一次最多接受 10 个标签 */
export const MAX_TAGS = 10

// ── 基准 ────────────────────────────────────────────────────────

/** 53 位散列,只用于判断内容是否变化 */
function hash(s: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57]
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}
const empty = (v: Row[Field]) => !v || (Array.isArray(v) && !v.length)
/** 一项内容的摘要。内容为空时返回空字符串;标签的顺序不影响结果。 */
const digest = (id: number, f: Field, v: Row[Field]): string => (empty(v) ? '' : hash(`${id}:${f}:${JSON.stringify(Array.isArray(v) ? [...v].sort() : v)}`))
const digestAll = (id: number, r: Row) => FIELDS.map((f) => digest(id, f, r[f]))

/** 兼容旧版的六个摘要和写回时间。最后一项保存可供用户核对的基准。 */
type Entries = Record<number, (string | number | Partial<Row>)[]>

export class Ledger {
  private entries: Entries
  constructor(private username: string) {
    try {
      this.entries = JSON.parse(memory.getItem(this.key) ?? '{}') ?? {}
    } catch {
      this.entries = {}
    }
  }
  private get key() {
    return `btt:bgm:base:${this.username}`
  }
  save = () => saveItem(this.key, JSON.stringify(this.entries))
  has = (id: number) => id in this.entries
  ids = () => Object.keys(this.entries).map(Number)
  drop = (id: number) => void delete this.entries[id]
  /** 该项是否与基准相同;没有基准时返回 undefined */
  matches(id: number, f: Field, v: Row[Field]): boolean | undefined {
    const e = this.entries[id]?.[FIELDS.indexOf(f)]
    return e === undefined || e === '?' ? undefined : e === digest(id, f, v)
  }
  value(id: number, f: Field): Row[Field] | undefined {
    const values = this.entries[id]?.[FIELDS.length + 1]
    return typeof values === 'object' ? values?.[f] : undefined
  }
  stripValues() {
    for (const e of Object.values(this.entries)) e.splice(FIELDS.length + 1)
    this.save()
  }
  agree(id: number, f: Field, v: Row[Field]) {
    const e = (this.entries[id] ??= [...FIELDS.map(() => '?'), 0])
    e[FIELDS.indexOf(f)] = digest(id, f, v)
    const values = e[FIELDS.length + 1] ??= {}
    Object.assign(values, { [f]: v })
  }
  wrote(id: number, at: number) {
    if (this.entries[id]) this.entries[id][FIELDS.length] = at
  }
  wroteAt = (id: number) => Number(this.entries[id]?.[FIELDS.length] ?? 0)
  /** 整条收藏的摘要,取消追番时用来记录当时 bgm 的内容;任何一项没有基准时返回 undefined */
  whole(id: number): string | undefined {
    const e = this.entries[id]?.slice(0, FIELDS.length)
    return e && !e.includes('?') ? e.join('.') : undefined
  }
  static whole = (id: number, r: Row) => digestAll(id, r).join('.')
  /** 导入备份后本机内容可能早于基准,原基准不能再用于判断新旧,需要清除 */
  static forget(username: string) {
    memory.removeItem(new Ledger(username).key)
  }
}

// ── 本机记录 ←→ Row ─────────────────────────────────────────────

export const localRow = (t: Tracking, id: number): Row => ({
  type: t.status[id] ? STATUS_TO_TYPE[t.status[id]] : 0,
  ep: t.watched[id] ?? 0,
  rate: t.rates[id] ?? 0,
  tags: t.memos[id]?.tags ?? [],
  comment: t.memos[id]?.comment ?? '',
  private: t.memos[id]?.private ?? false,
})

/** 直接修改传入的记录;调用方须先用 copy 复制 */
function writeRow(t: Tracking, id: number, r: Row) {
  const put = <V>(m: Record<number, V>, v: V | undefined) => (v ? (m[id] = v) : delete m[id])
  put(t.status, TYPE_TO_STATUS[r.type])
  put(t.watched, r.ep)
  put(t.rates, r.rate)
  const memo: CollectMemo = {}
  if (r.tags.length) memo.tags = r.tags
  if (r.comment) memo.comment = r.comment
  if (r.private) memo.private = true
  put(t.memos, Object.keys(memo).length ? memo : undefined)
}

const copy = (t: Tracking): Tracking => ({
  ...t,
  status: { ...t.status }, watched: { ...t.watched }, rates: { ...t.rates }, memos: { ...t.memos }, edited: { ...t.edited }, cancelled: { ...t.cancelled },
})

// ── 比较 ────────────────────────────────────────────────────────

export interface Conflict {
  id: number
  field: Field
  base?: Row[Field]
  local: Row[Field]
  remote: Row[Field] // type 为 0 表示 bgm 上的收藏已删除
}

export interface Remote {
  rows: Record<number, RemoteRow>
  partial: boolean // 未完整读取,缺少的条目不能视为已删除
}
/** 出现分歧时才单独查询的信息 */
export interface Probe {
  gone: Set<number> // 单独查询后确认不在收藏中的条目
  restore?: number // 用户要求从刚读到的 Bangumi 收藏恢复本地状态
}
export const NO_PROBE: Probe = { gone: new Set() }

export interface Outcome {
  tracking: Tracking
  /** 需要写回的内容。cur = 写回时 bgm 上应有的收藏状态 */
  pushes: Map<number, { patch: PushPatch; cur: number }>
  conflicts: Conflict[]
  needGone: number[]
}

/** 比较全部条目。会直接修改 ledger,由调用方保存;need* 列出需要单独查询的条目,查询后应再次比较。 */
export function reconcile(tracking: Tracking, remote: Remote, ledger: Ledger, probe: Probe, now: number, only?: number): Outcome {
  const t = copy(tracking)
  const out: Outcome = { tracking: t, pushes: new Map(), conflicts: [], needGone: [] }
  const ids = only !== undefined ? [only] : new Set([...Object.keys(remote.rows), ...Object.keys(t.status), ...Object.keys(t.cancelled)].map(Number).concat(ledger.ids()))
  for (const id of ids) {
    const r = remote.rows[id]
    if (t.cancelled[id] && !t.status[id]) {
      if (!r) {
        if (probe.gone.has(id)) {
          delete t.cancelled[id]
          ledger.drop(id)
        } else out.needGone.push(id)
        continue
      }
      const pending = t.cancelled[id]
      const restoring = probe.restore === id
      if (restoring) delete t.cancelled[id]
      else if (pending.changed || changedAfterCancellation(t, id, r, ledger)) {
        // 用户选择恢复或前往网页处理之前，不自动重新收藏，也不覆盖任一端的改动。
        t.cancelled[id] = { ...pending, changed: true }
        continue
      } else if (pending.was === undefined) {
        t.cancelled[id] = { ...pending, was: Ledger.whole(id, r) }
      }
      // 收藏状态由网站决定。进度等字段按原有规则合并，恢复时无需再上传一次状态。
      if (TYPE_TO_STATUS[r.type]) t.status[id] = TYPE_TO_STATUS[r.type]!
      ledger.agree(id, 'type', r.type)
      compare(out, id, r, ledger, now)
      if (!restoring) delete t.status[id]
      continue
    } else if (t.cancelled[id]) delete t.cancelled[id]
    if (r) compare(out, id, r, ledger, now)
    else missing(out, id, remote.partial, ledger, probe)
  }
  return out
}

/** 内容变化，或网站在本机取消后重新标记了同一状态。 */
function changedAfterCancellation(t: Tracking, id: number, r: RemoteRow, ledger: Ledger): boolean {
  const { at, was } = t.cancelled[id]
  return (was !== undefined && was !== Ledger.whole(id, r)) || r.at > Math.max(at, ledger.wroteAt(id)) + CLOCK_SLACK
}

function compare(out: Outcome, id: number, r: RemoteRow, ledger: Ledger, now: number) {
  const t = out.tracking
  const before = localRow(t, id)
  const l = { ...before }
  const edited = { ...t.edited[id] }
  const next: Row = { ...l }
  const patch: PushPatch = {}
  const take = (f: Field, v: Row[Field]) => ((next as any)[f] = v)
  const settled = (f: Field) => {
    ledger.agree(id, f, r[f])
    delete edited[f]
  }

  // 2.0.0 不保存搁置状态。即使基准相同，也要恢复搁置，不能推断为旧版取消。
  if (!l.type) {
    if (ledger.matches(id, 'type', r.type) && r.type !== STATUS_TO_TYPE.hold) {
      t.cancelled[id] = { at: edited.type ?? now, was: Ledger.whole(id, r) }
      return
    }
    settled('type')
    take('type', r.type)
    l.type = r.type
  }

  for (const f of FIELDS) {
    const [a, b] = [l[f], r[f]]
    if (digest(id, f, a) === digest(id, f, b)) {
      settled(f)
      continue
    }
    const [mine, theirs] = [ledger.matches(id, f, a), ledger.matches(id, f, b)]
    const known = mine !== undefined && theirs !== undefined
    const lNew = known ? !mine : !empty(a) || edited[f] !== undefined
    const rNew = known ? !theirs : !empty(b)
    if (!lNew) {
      take(f, b)
      settled(f)
      continue
    }
    if (rNew) {
      out.conflicts.push({ id, field: f, base: ledger.value(id, f), local: a, remote: b })
      continue
    }
    // 没有收藏状态的条目只保存在本机,不在 bgm 上新建收藏
    if (TYPE_TO_STATUS[next.type]) (patch as any)[f] = a
  }

  // 内容没有变化时不写入:LocalStore 按引用判断本页修改过哪些键,多余的写入会覆盖其他标签页的修改
  if (FIELDS.some((f) => next[f] !== before[f])) writeRow(t, id, next)
  if (!Object.keys(edited).length) delete t.edited[id]
  else if (Object.keys(edited).length !== Object.keys(t.edited[id] ?? {}).length) t.edited[id] = edited
  if (Object.keys(patch).length) out.pushes.set(id, { patch, cur: patch.type ?? r.type })
}

/** bgm 上没有这一条 */
function missing(out: Outcome, id: number, partial: boolean, ledger: Ledger, probe: Probe) {
  const t = out.tracking
  const l = localRow(t, id)
  if (!ledger.has(id)) {
    // 没有基准:本机新增的收藏,整条写回。未完整读取时 bgm 上可能已有这条收藏,只写回在本机改过状态的
    if (!l.type || (partial && t.edited[id]?.type === undefined)) return
    const patch: PushPatch = {}
    for (const f of FIELDS) if (!empty(l[f])) (patch as any)[f] = l[f]
    out.pushes.set(id, { patch, cur: l.type })
    return
  }
  if (partial) return
  if (!probe.gone.has(id)) return void out.needGone.push(id) // 分页读取期间列表会变化,可能漏读,需要单独查询确认
  // 新建时可能只确认了收藏状态。其他字段尚无基准时，也要保护其间的本机编辑。
  const changed = FIELDS.some((f) => {
    const same = ledger.matches(id, f, l[f])
    return same === undefined ? t.edited[id]?.[f] !== undefined || !empty(l[f]) : !same
  })
  if (l.type && changed) return void out.conflicts.push({ id, field: 'type', base: ledger.value(id, 'type'), local: l.type, remote: 0 })
  // bgm 上的收藏已删除:本机同步取消,观看进度保留
  writeRow(t, id, { ...NONE, ep: l.ep })
  delete t.edited[id]
  ledger.drop(id)
}

/** 应用用户的选择。之后需要再次比较,才会产生写回内容。 */
export function choose(tracking: Tracking, c: Conflict, side: 'local' | 'remote', ledger: Ledger, now: number): Tracking {
  const t = copy(tracking)
  if (c.field === 'type' && c.remote === 0) {
    if (side === 'remote') {
      writeRow(t, c.id, { ...NONE, ep: localRow(t, c.id).ep })
      delete t.edited[c.id]
    }
    ledger.drop(c.id) // 保留本机时,下次比较会按本机新增的收藏整条写回
    return t
  }
  ledger.agree(c.id, c.field, c.remote)
  const edited = { ...t.edited[c.id] }
  if (side === 'local') edited[c.field] = now
  else {
    writeRow(t, c.id, { ...localRow(t, c.id), [c.field]: c.remote })
    delete edited[c.field]
  }
  if (Object.keys(edited).length) t.edited[c.id] = edited
  else delete t.edited[c.id]
  return t
}
