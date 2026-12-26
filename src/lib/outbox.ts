import { memory } from './memory'
/**
 * 写回队列:桌面端先保存本地事务，再逐条核对并上传。
 *
 *  - 只有 bgm 明确拒绝(4xx)才算失败:记下原因、留在队列里,等用户再改、点立即同步,或一天后再试。
 *    断网、超时、5xx、限流都只是「还没送到」,不计次数。
 *  - 写回内容以比较结果为准(settle):bgm 较新的,以及需要用户选择的,从队列中移除。
 *  - 确认按内容比对:发送期间又改过的字段留着继续发。
 *  - 每个账号一份队列。换号、断开以后,旧账号还在路上的发送到此为止(alive)。
 *  - 送到的改动记下时刻(acks):比它更早开始的拉取可能还是旧值,由 overlayAcks 补正,跨标签页同样有效。
 */
import { applyPatch, confirmPushed, fetchEpisodes, remoteType, verifySubject, type RemotePull } from './bgm'
import { BgmAuthError, JSON_HDR, Rejected, ensureOk, v0 } from './p1'
import { FIELDS } from './reconcile'
import { flushDisk } from './persistence'
import { saveItem } from './storage'

const LEGACY_KEY = 'btt:bgm:queue' // 旧版所有账号共用一份
const DAY_MS = 86400_000
const ACK_KEEP = 3600_000 // 一次拉取不会超过这么久

export interface PushPatch {
  type?: number // 只在状态变了时带:bgm 每收到一次就发一条「在看 XX」的动态
  ep?: number
  rate?: number // 0 = 清除评分
  tags?: string[]
  comment?: string // '' = 清空吐槽
  private?: boolean
}
interface QueueItem extends PushPatch {
  cur?: number // 改动时本机的收藏状态;bgm 上还没有这条收藏时用它新建
  error?: string // bgm 拒绝的原因
  errorAt?: number
}
type Queue = Record<string, QueueItem>
interface Ack {
  id: number
  at: number
  sent: PushPatch
}
interface Box {
  items: Queue
  acks: Ack[]
}
const hasWork = (it: QueueItem) => FIELDS.some((f) => it[f] !== undefined)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export interface PushSummary {
  waiting: number // 还没送到,会自动再试
  failed: { id: number; reason: string }[] // bgm 拒绝
}

/** 旧版的共用队列归当时登录着的账号 */
export function adoptLegacyQueue(username: string) {
  try {
    const items: Queue = JSON.parse(memory.getItem(LEGACY_KEY) ?? 'null')
    if (items) new Outbox(username).adopt(items)
    memory.removeItem(LEGACY_KEY)
  } catch {}
}

// ── 发送 ──────────────────────────────────────────────────────────

/** 失败原因:bgm 的章节列表比要写的进度短,后面跟实际集数 */
export const SHORT_EPS = 'eps:'

/** 状态、评分、标签、吐槽、可见性。进度不能走这里:v0 的 ep_status 只收书籍,带上就整条退回。 */
async function pushFields(token: string, id: number, f: PushPatch, create: boolean) {
  // 写操作超时后，等下次重新核对再重试，避免向备用接口重复提交。
  await ensureOk(await v0(token, `/v0/users/-/collections/${id}`, { method: create ? 'POST' : 'PATCH', headers: JSON_HDR, body: JSON.stringify(f) }))
}

export const INVALID_SUBJECT = 'invalid-subject'
export const INVALID_EPISODES = 'invalid-episodes'

/** Bangumi 进度包含所有已标记章节。只增减正片，保留特别篇和其他类型的标记。 */
async function pushProgress(token: string, id: number, want: number, seen: number, alive: () => boolean) {
  const rows = await fetchEpisodes(token, id)
  if (!alive()) return
  const ids = new Set<number>()
  for (const { episode: e, type } of rows) {
    if (!e || !Number.isSafeInteger(e.id) || e.id <= 0 || ids.has(e.id) ||
        (e.subject_id != null && e.subject_id !== id) || !Number.isFinite(e.sort) ||
        !Number.isInteger(e.type) || !Number.isInteger(type)) throw new Rejected(INVALID_EPISODES)
    ids.add(e.id)
  }
  const main = rows.filter((r) => r.episode.type === 0)
  const marked = rows.filter((r) => r.type !== 0)
  if (seen !== marked.length) throw new Rejected(INVALID_EPISODES)
  if (!Number.isSafeInteger(want) || want < 0) throw new Rejected(INVALID_EPISODES)
  const more = want - marked.length
  if (!more) return true
  const available = main.filter((r) => r.type === 0)
  if (more > available.length) throw new Rejected(`${SHORT_EPS}${marked.length + available.length}`)
  const picked = more > 0
    ? available.sort((a, b) => a.episode.sort - b.episode.sort).slice(0, more)
    : main.filter((r) => r.type === 2).sort((a, b) => b.episode.sort - a.episode.sort).slice(0, -more)
  if (picked.length !== Math.abs(more)) throw new Rejected(INVALID_EPISODES)
  const body = JSON.stringify({ episode_id: picked.map((r) => r.episode.id), type: more > 0 ? 2 : 0 })
  await ensureOk(await v0(token, `/v0/users/-/collections/${id}/episodes`, { method: 'PATCH', headers: JSON_HDR, body }))
  return true
}

export class Outbox {
  private key: string
  private tail: Promise<unknown> = Promise.resolve()
  private unsaved: Box | null = null // 存储写不进去时退到内存,至少本次打开期间还能送出去

  /** 每条写回前都重新核对收藏，返回当前进度。 */
  constructor(
    private username: string,
    private onConfirm: (id: number, state: PushPatch, sent: PushPatch) => void = () => {},
    private check?: (id: number) => Promise<number | null>,
  ) {
    this.key = `btt:bgm:box:${username}`
  }

  private load(): Box {
    if (this.unsaved) return structuredClone(this.unsaved)
    try {
      const b = JSON.parse(memory.getItem(this.key) ?? 'null')
      return { items: b?.items ?? {}, acks: b?.acks ?? [] }
    } catch {
      return { items: {}, acks: [] }
    }
  }
  private save(b: Box) {
    this.unsaved = saveItem(this.key, JSON.stringify(b)) ? null : b
  }

  adopt(items: Queue) {
    const b = this.load()
    this.save({ ...b, items: { ...items, ...b.items } })
  }

  /** cur = 本机现在的收藏状态 */
  enqueue(id: number, patch: PushPatch, cur?: number) {
    const b = this.load()
    const { error, errorAt, ...old } = b.items[id] ?? {}
    b.items[id] = { ...old, ...patch, cur: patch.type ?? cur ?? old.cur }
    this.save(b)
  }

  /**
   * 本机取消追番:撤回还没送出去的状态改动。
   * bgm 上本来就没有这条收藏的,整条撤掉;有的只撤状态,评分、标签等改动照发。
   */
  cancelStatus(id: number) {
    const b = this.load()
    const it = b.items[id]
    if (!it) return
    const remote = remoteType(this.username, id)
    delete it.type
    it.cur = remote // 搁置、看过等原样留着
    if (remote === undefined || !hasWork(it)) delete b.items[id]
    this.save(b)
  }

  clear() {
    this.unsaved = null
    try {
      memory.removeItem(this.key)
    } catch {}
  }

  summary(): PushSummary {
    const all = Object.entries(this.load().items)
    const failed = all.filter(([, it]) => it.error !== undefined).map(([id, it]) => ({ id: Number(id), reason: it.error! }))
    return { waiting: all.length - failed.length, failed }
  }

  /** 拉取期间送到的改动补进拉取结果 */
  overlayAcks(r: RemotePull) {
    for (const a of this.load().acks) if (a.at >= r.at) applyPatch(r, a.id, a.sent)
  }

  pending = (): number[] => Object.keys(this.load().items).map(Number)

  /** 等待写回的条目,不含被 bgm 拒绝的 */
  waiting = (): number[] => Object.entries(this.load().items).filter(([, it]) => it.error === undefined).map(([id]) => Number(id))

  /** 使队列与比较结果一致:没有写回内容的条目移除。内容不变的条目保留失败记录,避免重复发送。 */
  settle(want: Map<number, { patch: PushPatch; cur: number }>, keep: (id: number) => boolean) {
    const b = this.load()
    for (const key of Object.keys(b.items)) if (!want.has(Number(key)) && !keep(Number(key))) delete b.items[key]
    for (const [id, { patch, cur }] of want) {
      const old = b.items[id]
      const unchanged = old && FIELDS.every((f) => same(old[f], patch[f]))
      b.items[id] = unchanged ? { ...old, cur } : { ...patch, cur }
    }
    this.save(b)
  }

  /** 送到了:从队列里划掉这几个字段(期间又改过的留着),并补进拉取缓存 */
  private confirm(id: number, state: PushPatch, sent = state) {
    confirmPushed(this.username, id, state)
    const b = this.load()
    const now = Date.now()
    b.acks = [...b.acks.filter((a) => now - a.at < ACK_KEEP), { id, at: now, sent: state }]
    const it = b.items[id]
    if (it) {
      for (const f of FIELDS) if (sent[f] !== undefined && same(it[f], sent[f])) delete it[f]
      if (!hasWork(it)) delete b.items[id]
    }
    this.save(b)
    this.onConfirm(id, state, sent)
  }

  private async pushOne(token: string, id: number, it: QueueItem, alive: () => boolean, seen: number | null) {
    const { ep } = it
    const fields = Object.fromEntries(FIELDS.filter((f) => f !== 'ep' && it[f] !== undefined).map((f) => [f, it[f]])) as PushPatch
    if (seen === null) {
      if (fields.type === undefined || !await verifySubject(token, id)) throw new Rejected(INVALID_SUBJECT)
      if (!alive() || !same(this.load().items[id], it)) return
    }
    if (Object.keys(fields).length) {
      await pushFields(token, id, fields, seen === null)
      if (!alive()) return
      this.confirm(id, fields)
    }
    if (ep === undefined) return
    await flushDisk()
    if (!alive()) return
    const current = () => alive() && this.load().items[id]?.ep === ep
    if (!current()) return
    const applied = await pushProgress(token, id, ep, seen ?? 0, current)
    if (alive() && applied) this.confirm(id, { ep })
  }

  /**
   * 逐条写回,直到队列里没有可发的(期间新加的也一并送走),返回送到的条数。
   * 几个标签页开着时排队进行,不会同一条各发一次。令牌失效时抛 BgmAuthError。
   */
  drain(token: string, alive: () => boolean, retryFailed = false): Promise<number> {
    const run = () => this.drainAll(token, alive, retryFailed)
    const round = this.tail.then(() => (navigator.locks ? navigator.locks.request(this.key, run) : run()))
    this.tail = round.catch(() => {})
    return round
  }

  private async drainAll(token: string, alive: () => boolean, retryFailed: boolean): Promise<number> {
    const tried = new Set<string>() // 本轮没送到的内容不再原地重发
    let pushed = 0
    let misses = 0
    while (misses < 2 && alive()) {
      const next = Object.entries(this.load().items).find(
        ([id, it]) =>
          !tried.has(id + JSON.stringify(it)) &&
          (it.error === undefined || (retryFailed && !tried.has(id)) || Date.now() - it.errorAt! > DAY_MS),
      )
      if (!next) break
      const [key] = next
      let it = next[1]
      try {
        if (!this.check) throw Error('Missing Bangumi check')
        await flushDisk()
        if (!alive()) break
        const seen = await this.check(Number(key))
        if (!alive()) break
        const checked = this.load().items[key]
        if (!checked) continue
        it = checked
        await flushDisk()
        if (!alive()) break
        if (!same(this.load().items[key], it)) continue
        await this.pushOne(token, Number(key), it, alive, seen)
        pushed++
        misses = 0
      } catch (e) {
        if (e instanceof BgmAuthError) throw e
        if (!alive()) break
        const b = this.load()
        const now = b.items[key]
        if (e instanceof Rejected) {
          tried.add(key)
          // 期间又改过的,按新内容重新来,不沿用这次的失败
          if (now && FIELDS.every((f) => now[f] === undefined || same(now[f], it[f]))) {
            b.items[key] = { ...now, error: e.message, errorAt: Date.now() }
            this.save(b)
          }
        } else {
          misses++ // 连着两条都送不出去,多半是断网或 bgm 整个不通,剩下的下次再说
          if (now) tried.add(key + JSON.stringify(now))
        }
      }
      await new Promise((r) => setTimeout(r, 250)) // 写接口逐条慢速,不冲 API
    }
    return pushed
  }
}
