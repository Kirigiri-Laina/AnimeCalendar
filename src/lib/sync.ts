/**
 * 读取最新收藏后逐字段合并。发送队列依次核对每条远端记录，避免离线修改覆盖其他设备。
 * 会话结束时，仍在途的响应不能写入另一个账号的本机记录。
 */
import { saveItem } from './storage'
import { memory } from './memory'
import { android, nativeApp } from './native'
import { flushDisk, leaveProfile, selectProfile } from './persistence'
import type { BgmAccount, CollectMemo, Tracking, WatchStatus } from '../types'
import { clearAccountCaches, invalidateRequests, verifyToken, fetchRow, lastPull, legacyPull, loadAccount, patchMemo, pullCollections, rememberRow, saveAccount, type RemotePull } from './bgm'
import { refreshIfNeeded } from './oauth'
import { Outbox, adoptLegacyQueue, type PushPatch, type PushSummary } from './outbox'
import { BgmAuthError } from './p1'
import { STATUS_TO_TYPE, TYPE_TO_STATUS } from './collection'
import { FIELDS, Ledger, NO_PROBE, choose, localRow, reconcile, type Conflict, type Field, type Probe } from './reconcile'
import { swapTracking, type LocalStore } from './store'

export interface SyncState extends PushSummary {
  account: BgmAccount | null
  busy: boolean
  reviewing?: number // 网页返回后的单条核对不参与退出前同步
  switching?: boolean
  pending?: number[]
  at?: number // 上次同步完成的时刻
  pushed?: number // 上次同步写回了几条
  partial?: boolean // 收藏太多,没读全
  conflicts: Conflict[] // 无法判断新旧,等待用户选择
  error?: { kind: 'login' | 'room' | 'expired' | 'invalid' | 'sync'; detail?: string } // room:原账号的记录收不起来
}

/** 原来的记录收不起来(浏览器存储满),不能换账号 */
export class NoRoom extends Error {}

/** 一次同步最多单独查询的条目数,避免短时间内向 bgm 发送过多请求 */
const MAX_PROBES = 30
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

export type CancellationResult = 'restored' | 'gone' | 'pending' | 'changed' | 'failed' | 'stale'

interface Session {
  webVisits: Map<number, number>
  syncVersion: number
  lastProbe?: number
  review?: Promise<CancellationResult>
  box: Outbox
  syncing: Promise<void> | null
  refreshing: Promise<BgmAccount | null> | null
  probe: Probe
  writing: number
  full: boolean
}

export class SyncEngine {
  private state: SyncState
  private session: Session | null = null
  private subs = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private triedAt = 0

  constructor(
    private local: LocalStore,
    /** 用户在本页改了记录(同步拉下来的、别的标签页改的不算) */
    private onEdit: (prev: Tracking, next: Tracking) => void = () => {},
    private debounce = 1500,
  ) {
    const account = loadAccount()
    this.state = { account, busy: false, waiting: 0, failed: [], conflicts: [] }
    if (!account) return
    adoptLegacyQueue(account.username)
    // 旧版没有记归属:已经合并过的,就是当前账号的
    if (account.mergedOnce && !local.get().tracking.owner) local.update({ tracking: { ...local.get().tracking, owner: account.username } })
    this.open(account)
  }

  get = () => this.state
  subscribe = (fn: () => void) => {
    this.subs.add(fn)
    return () => void this.subs.delete(fn)
  }
  private set(patch: Partial<SyncState>) {
    this.state = { ...this.state, ...patch }
    const { account, at, conflicts, partial } = this.state
    if (this.session && account) {
      if (patch.waiting !== undefined) this.state.pending = this.session.box.pending()
      if (patch.conflicts) saveItem('btt:bgm:conflicts:' + account.username, JSON.stringify(conflicts))
      if (patch.at) saveItem('btt:bgm:meta:' + account.username, JSON.stringify({ at, partial }))
    }
    for (const fn of this.subs) fn()
  }

  // ── 会话 ──────────────────────────────────────────────────────

  private open(account: BgmAccount) {
    const { username } = account
    if (account.kind === 'local') {
      clearTimeout(this.timer)
      this.session = null
      this.state = { account, busy: false, waiting: 0, failed: [], conflicts: [] }
      return
    }
    const s: Session = {
      webVisits: new Map(), syncVersion: 0,
      box: new Outbox(username,
        (id, state, sent) => this.session === s && this.confirmed(username, id, state, sent),
        (id) => this.checkOne(s, id)),
      writing: 0, full: false,
      syncing: null,
      refreshing: null,
      probe: NO_PROBE,
    }
    this.session = s
    const conflicts = JSON.parse(memory.getItem('btt:bgm:conflicts:' + username) ?? '[]')
    const meta = JSON.parse(memory.getItem('btt:bgm:meta:' + username) ?? '{}')
    this.state = { account, busy: false, at: meta.at, partial: meta.partial, conflicts, pending: s.box.pending(), ...s.box.summary() }
    // 旧版本没有保存基准,以它最后一次拉取的内容代替
    const old = legacyPull(username)
    if (old) {
      const ledger = new Ledger(username)
      for (const [id, row] of Object.entries(old)) if (!ledger.has(Number(id))) for (const f of FIELDS) ledger.agree(Number(id), f, row[f])
      ledger.save()
    }
  }

  /** 身份已经核实过的账号。原主人的记录收不起来时抛 NoRoom,什么都不变。 */
  login(account: BgmAccount) {
    this.claim(account.username)
    const old = this.state.account
    if (old && old.username !== account.username) clearAccountCaches(old.username) // 失效后直接换号,没点断开
    clearTimeout(this.timer)
    this.open(account)
    saveAccount(account)
    this.set({})
    return this.sync()
  }

  /** 断开:本机追番记录保留(连同改动时间,再连接时逐项比较),写回队列和这个账号的缓存清掉 */
  logout() {
    const { account } = this.state
    if (account) clearAccountCaches(account.username)
    if (account) {
      new Ledger(account.username).stripValues()
      memory.removeItem('btt:bgm:conflicts:' + account.username)
      memory.removeItem('btt:bgm:meta:' + account.username)
    }
    this.session?.box.clear()
    this.end()
    saveAccount(null)
  }
  private end() {
    clearTimeout(this.timer)
    this.session = null
    this.set({ account: null, busy: false, reviewing: undefined, switching: false, pending: [], waiting: 0, failed: [], conflicts: [], at: undefined, pushed: undefined, partial: undefined, error: undefined })
  }

  /** 先停旧会话，落盘后才切换。切换失败仍使用原账号。 */
  async switchProfile(account: BgmAccount | null, erase = false) {
    if (this.state.switching) return
    if (erase && (this.state.busy || this.state.conflicts.length || this.session?.box.pending().length)) throw Error('Pending changes')
    if (!nativeApp) {
      if (account) void this.login(account)
      else {
        this.logout()
        const prefs = this.local.get()
        memory.clear()
        this.local.reset()
        this.local.update({ settings: { ...prefs.settings, friends: [] }, filters: prefs.filters, overrides: prefs.overrides })
      }
      return
    }
    const old = this.state.account
    clearTimeout(this.timer)
    this.session = null
    if (old) invalidateRequests(old.username)
    this.set({ switching: true })
    try {
      if (account) await selectProfile(account)
      else await leaveProfile(erase)
      this.local.reset()
      if (!account) return this.end()
      this.open(account)
      this.set({})
      void this.sync()
    } catch (e) {
      if (old) this.open(old)
      this.set({ switching: false })
      throw e
    }
  }

  loginFailed(e: unknown) {
    this.set({ error: e instanceof NoRoom ? { kind: 'room' } : { kind: 'login', detail: message(e) } })
  }

  /** 本机记录如果属于别人,收起来,换上这个账号自己的 */
  private claim(username: string) {
    const { tracking } = this.local.get()
    if (!tracking.owner || tracking.owner === username) return
    const mine = swapTracking(tracking, username)
    if (!mine) throw new NoRoom()
    this.local.update({ tracking: mine })
  }

  /** 账号信息有变(续期、标记失效):写存储。别的标签页已经断开或换号的,不把旧账号写回去。 */
  private keep(account: BgmAccount) {
    const disk = loadAccount()
    if (disk?.username === account.username) saveAccount(account)
    this.set({ account })
  }

  private lost(kind: 'expired' | 'invalid') {
    const { account } = this.state
    if (account) this.keep({ ...account, token: '', invalid: true, refreshToken: undefined }) // 续期令牌也被拒了,不用再拿它试
    this.set({ error: { kind } })
  }

  /** 能用的账号;OAuth 令牌到期前静默续期。已失效返回 null,续期服务不通时抛错。 */
  private async usable(s: Session): Promise<BgmAccount | null> {
    // 续期令牌可能只能用一次:本页合成一次,别的标签页正在续的等它续完、直接用新的
    s.refreshing ??= (async () => {
      const go = async () => {
        const mine = this.state.account
        const disk = loadAccount()
        const acc = disk && mine && disk.username === mine.username && (disk.expiresAt ?? 0) > (mine.expiresAt ?? 0) ? disk : mine
        if (!acc || !acc.token || (acc.invalid && !acc.refreshToken)) return null
        if (acc.verifyOnUse) {
          const who = await verifyToken(acc.token)
          if (this.session !== s) return null
          if (!who.id || who.id !== acc.id || who.username !== acc.username) throw new BgmAuthError('Account changed')
          this.keep({ ...acc, verifyOnUse: false })
          return this.state.account
        }
        const fresh = await refreshIfNeeded(acc)
        if (this.session !== s) return null
        if (!fresh) this.lost('expired')
        else if (fresh !== mine) this.keep({ ...fresh, invalid: fresh === acc ? acc.invalid : undefined })
        return this.state.account?.invalid ? null : this.state.account
      }
      const needs = this.state.account?.kind === 'oauth'
      return needs && navigator.locks ? navigator.locks.request('btt:refresh', go) : go()
    })().finally(() => {
      s.refreshing = null
    })
    const acc = await s.refreshing
    return this.session === s ? acc : null
  }

  // ── 同步 ──────────────────────────────────────────────────────

  /** 拉取、比较、写回。force = 用户点的:重试被拒的、不用缓存。 */
  sync(force = false): Promise<void> {
    const s = this.session
    if (!s || !this.state.account?.token || this.state.switching) return Promise.resolve()
    if (s.syncing) {
      if (!force || s.full) return s.syncing
      return s.syncing.then(() => this.session === s ? this.sync(true) : undefined)
    }
    s.syncVersion++
    s.full = force
    s.syncing = this.run(s, force).finally(() => {
      s.syncing = null
    })
    return s.syncing
  }

  private async run(s: Session, force: boolean) {
    const alive = () => this.session === s
    this.triedAt = Date.now()
    this.set({ busy: true })
    try {
      const acc = await this.usable(s)
      if (!acc) return
      this.claim(acc.username) // 登录期间导入了别人的备份
      const cancelled = new Set(Object.keys(this.local.get().tracking.cancelled).map(Number))
      const remote = await pullCollections(acc, force ? 'full' : 'fresh', alive, (r) => s.box.overlayAcks(r), cancelled)
      await this.probe(s, acc, remote, alive)
      if (!alive()) return
      s.box.overlayAcks(remote)
      this.apply(s, acc.username, remote)
      await flushDisk()
      if (!alive()) return
      const pushed = await s.box.drain(acc.token, alive, force)
      if (alive()) this.set({ at: Date.now(), pushed, partial: remote.partial, error: undefined })
    } catch (e) {
      if (alive()) this.failed(e)
    } finally {
      if (alive()) this.set({ busy: s.writing > 0, ...s.box.summary() })
    }
  }

  /** 分页可能漏掉条目。只有单独查询确认不存在，才视为删除。 */
  private async probe(s: Session, acc: BgmAccount, remote: RemotePull, alive: () => boolean) {
    s.probe = { gone: new Set() }
    const { needGone } = reconcile(this.local.get().tracking, remote, new Ledger(acc.username), s.probe, Date.now())
    // 未读全或连续失败的条目可能反复出现，轮换起点，避免后面的作品一直无法核对。
    const offset = needGone.length > MAX_PROBES && s.lastProbe !== undefined ? needGone.indexOf(s.lastProbe) + 1 : 0
    const candidates = offset ? [...needGone.slice(offset), ...needGone.slice(0, offset)] : needGone
    for (const id of candidates.slice(0, MAX_PROBES)) {
      s.lastProbe = id
      if (!alive()) return
      try {
        const row = await fetchRow(acc, id)
        if (!alive()) return
        rememberRow(acc.username, id, row)
        if (row) remote.rows[id] = row
        else s.probe.gone.add(id)
      } catch (e) {
        if (e instanceof BgmAuthError) throw e
      }
      await pause(120)
    }
  }

  private async checkOne(s: Session, id: number) {
    const acc = this.state.account
    if (!acc || this.session !== s || !Number.isSafeInteger(id) || id <= 0) throw Error('Invalid write target')
    const row = await fetchRow(acc, id)
    if (this.session !== s) throw Error('Inactive account')
    if (!s.box.pending().includes(id)) return null
    rememberRow(acc.username, id, row)
    const remote = { rows: row ? { [id]: row } : {}, partial: false }
    this.apply(s, acc.username, remote, id, { gone: new Set(row ? [] : [id]) })
    return row?.ep ?? null
  }

  /** 只核对用户实际打开过的作品。网页与应用的登录相互独立，打开页面不代表已移除。 */
  noteCancellationVisit(id: number) {
    const entry = this.local.get().tracking.cancelled[id]
    if (entry) this.session?.webVisits.set(id, entry.at)
  }

  async reviewCancellation(id: number, restore = false): Promise<CancellationResult> {
    const s = this.session
    const pending = this.local.get().tracking.cancelled[id]
    if (!s || !pending || !Number.isSafeInteger(id) || id <= 0) return 'stale'
    const current = () => {
      const t = this.local.get().tracking
      return this.session === s && !this.state.switching && t.owner === this.state.account?.username &&
        t.cancelled[id]?.at === pending.at && !t.status[id]
    }
    // 避免全量同步的旧快照覆盖从网页返回后读到的结果。
    while (s.syncing || s.review) await (s.syncing ?? s.review)
    if (!current()) return 'stale'
    const read = async (): Promise<CancellationResult> => {
      try {
        const version = s.syncVersion
        const acc = await this.usable(s)
        if (!current()) return 'stale'
        if (!acc) return 'failed'
        const row = await fetchRow(acc, id)
        if (this.session !== s) return 'stale'
        this.local.pull()
        if (!current()) return 'stale'
        // 常规同步优先。若读取期间有新一轮同步，等它完成再核对，避免应用旧结果。
        if (version !== s.syncVersion) {
          while (s.syncing) await s.syncing
          return current() ? read() : 'stale'
        }
        rememberRow(acc.username, id, row)
        this.apply(s, acc.username, { rows: row ? { [id]: row } : {}, partial: false }, id,
          { gone: new Set(row ? [] : [id]), restore: restore ? id : undefined })
        if (!row) return 'gone'
        if (restore) return 'restored'
        return this.local.get().tracking.cancelled[id]?.changed ? 'changed' : 'pending'
      } catch (e) {
        if (!current()) return 'stale'
        if (e instanceof BgmAuthError) this.lost('invalid')
        return 'failed'
      }
    }
    s.review = read().finally(() => {
      s.review = undefined
      if (this.session === s) this.set({ reviewing: undefined })
    })
    this.set({ reviewing: id })
    return s.review
  }

  /** 未查到且未确认删除的条目，保留其原有队列和冲突。 */
  private apply(s: Session, username: string, remote: Pick<RemotePull, 'rows' | 'partial'>, only?: number, probe = s.probe) {
    this.local.pull()
    const ledger = new Ledger(username)
    const { tracking, pushes, conflicts } = reconcile(this.local.get().tracking, remote, ledger, probe, Date.now(), only)
    const keep = (id: number) => only !== undefined ? id !== only : !remote.rows[id] && !probe.gone.has(id) && (remote.partial || ledger.has(id))
    ledger.save()
    this.local.update({ tracking: { ...tracking, owner: username } })
    s.box.settle(pushes, keep)
    const retained = this.state.conflicts.filter((c) => keep(c.id))
    this.set({ conflicts: [...retained, ...conflicts], ...s.box.summary() })
  }

  /** 一条写回成功后更新基准;期间本机没有再次修改的项,清除修改时间 */
  private confirmed(username: string, id: number, state: PushPatch, sent: PushPatch) {
    const ledger = new Ledger(username)
    for (const f of FIELDS) if (state[f] !== undefined) ledger.agree(id, f, state[f]!)
    ledger.wrote(id, Date.now())
    ledger.save()
    this.local.pull()
    const t = this.local.get().tracking
    const mine = localRow(t, id)
    const same = (f: Field, v: unknown) => JSON.stringify(mine[f]) === JSON.stringify(v)
    const edited = { ...t.edited[id] }
    for (const f of FIELDS) if (sent[f] !== undefined && (same(f, sent[f]) || same(f, state[f]))) delete edited[f]
    const was = t.cancelled[id] && ledger.whole(id)
    this.local.update({
      tracking: {
        ...t,
        edited: put(t.edited, id, Object.keys(edited).length ? edited : undefined),
        cancelled: was ? put(t.cancelled, id, { ...t.cancelled[id], was }) : t.cancelled, // 本站写回造成的变化不视为在 bgm 上重新标记
      },
    })
  }

  /** 应用用户对一项冲突的选择 */
  resolve(c: Conflict, side: 'local' | 'remote') {
    this.settle([c], side)
  }
  /** 全部待选择的项按同一边处理 */
  resolveAll(side: 'local' | 'remote') {
    this.settle(this.state.conflicts, side)
  }

  /** 用户逐字段确认后导入本机账号记录，只修改目标 Bangumi 账号并复用常规同步队列。 */
  async importSelected(changes: { id: number; patch: PushPatch }[]) {
    const account = this.state.account
    if (!account || account.kind === 'local' || !account.token || !this.session || this.state.switching) throw Error('Bangumi account required')
    for (const { id, patch } of changes) {
      if (!Number.isSafeInteger(id) || id <= 0) throw Error('Invalid subject ID')
      const fields = FIELDS.filter((field) => patch[field] !== undefined)
      if (!fields.length) continue
      if (patch.type !== undefined && !TYPE_TO_STATUS[patch.type]) throw Error('Invalid collection status')
      if (!this.local.get().tracking.status[id] && patch.type === undefined) throw Error('A collection status is required to create a Bangumi collection')
      this.edit(id, [...fields], (tracking) => {
        const next = { ...tracking }
        if (patch.type !== undefined) {
          next.status = put(next.status, id, TYPE_TO_STATUS[patch.type])
          next.cancelled = put(next.cancelled, id, undefined)
        }
        if (patch.ep !== undefined) next.watched = put(next.watched, id, patch.ep)
        if (patch.rate !== undefined) next.rates = put(next.rates, id, patch.rate || undefined)
        if (patch.tags !== undefined || patch.comment !== undefined || patch.private !== undefined) {
          const memo = { ...next.memos[id] }
          if (patch.tags !== undefined) memo.tags = patch.tags
          if (patch.comment !== undefined) memo.comment = patch.comment
          if (patch.private !== undefined) memo.private = patch.private
          next.memos = put(next.memos, id, Object.keys(memo).length ? memo : undefined)
        }
        return next
      })
      this.push(id, patch)
    }
    await this.sync(true)
  }

  private settle(list: Conflict[], side: 'local' | 'remote') {
    const s = this.session
    const username = this.state.account?.username
    if (!s || !username) return
    const ledger = new Ledger(username)
    const now = Date.now()
    const valid = list.filter((c) => this.state.conflicts.includes(c))
    this.local.update({ tracking: valid.reduce((t, c) => choose(t, c, side, ledger, now), this.local.get().tracking) })
    ledger.save()
    for (const c of valid) {
      if (side === 'remote') continue
      const r = localRow(this.local.get().tracking, c.id)
      const cur = r.type || lastPull(username)?.rows[c.id]?.type
      if (cur) s.box.enqueue(c.id, { [c.field]: r[c.field] }, cur)
    }
    this.set({ conflicts: this.state.conflicts.filter((c) => !valid.includes(c)), ...s.box.summary() })
    this.schedule()
  }

  private failed(e: unknown) {
    if (e instanceof BgmAuthError) this.lost('invalid')
    else this.set({ error: e instanceof NoRoom ? { kind: 'room' } : { kind: 'sync', detail: message(e) } })
  }

  /** 改动后攒 1.5 秒再写回 */
  private schedule() {
    clearTimeout(this.timer)
    if (!this.local.get().settings.syncEdits || !this.state.account?.token) return
    this.timer = setTimeout(() => {
      if (this.local.get().settings.syncEdits) void this.flush()
    }, this.debounce)
  }
  async flush(): Promise<void> {
    const s = this.session
    if (!s || !this.state.account?.token || !s.box.waiting().length) return
    s.writing++
    this.set({ busy: true })
    try {
      const acc = await this.usable(s)
      if (acc) {
        const pushed = await s.box.drain(acc.token, () => this.session === s)
        if (this.session === s && pushed) this.set({ pushed, error: undefined })
      }
    } catch (e) {
      if (this.session === s) this.failed(e)
    } finally {
      s.writing--
      if (this.session === s) this.set({ busy: !!s.syncing || s.writing > 0, ...s.box.summary() })
    }
  }

  start(): () => void {
    const settings = () => this.local.get().settings
    const active = () => !document.hidden && navigator.onLine !== false
    if (settings().syncStartup && navigator.onLine !== false) void this.sync()
    else if (!this.triedAt) this.triedAt = Date.now()
    const poll = () => {
      const minutes = settings().syncInterval
      if (active() && minutes && Date.now() - this.triedAt >= minutes * 60_000) void this.sync()
    }
    const checkVisits = () => {
      const s = this.session
      if (!s || !active() || !this.state.account?.token) return
      for (const [id, at] of s.webVisits) {
        s.webVisits.delete(id)
        if (this.local.get().tracking.cancelled[id]?.at === at) void this.reviewCancellation(id)
      }
    }
    const focus = () => {
      checkVisits()
      if (settings().syncFocus && active() && Date.now() - this.triedAt >= 5 * 60_000) void this.sync()
    }
    const online = () => {
      checkVisits()
      if (settings().syncOnline) void this.sync()
    }
    const visibility = () => {
      if (!android) return focus()
      if (!document.hidden) {
        checkVisits()
        if (settings().syncFocus && active() && this.state.waiting) void this.sync()
        else focus()
        return
      }
      // Android 随时可能回收后台进程。保存成功后才尝试发送，失败时保留队列。
      clearTimeout(this.timer)
      void flushDisk().then(() => {
        if (settings().syncEdits && this.state.waiting && !this.state.busy && navigator.onLine !== false) void this.flush()
      }).catch(() => {})
    }
    const id = setInterval(poll, 60_000)
    document.addEventListener('visibilitychange', visibility)
    if (android) window.addEventListener('pagehide', visibility)
    window.addEventListener('focus', focus)
    window.addEventListener('online', online)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', visibility)
      window.removeEventListener('focus', focus)
      window.removeEventListener('online', online)
    }
  }

  /** 别的标签页动了账号。拉取由那一页做,这里不重复请求。 */
  follow() {
    const disk = loadAccount()
    if (!disk) {
      if (this.session) this.end()
    } else if (disk.username === this.state.account?.username && this.session) this.set({ account: disk, error: disk.invalid ? this.state.error : undefined })
    else {
      clearTimeout(this.timer)
      this.open(disk)
      this.set({})
    }
  }

  // ── 改动入口 ──────────────────────────────────────────────────

  /** 标记改过的字段。清空评分等操作也须保留修改记录。 */
  private edit(id: number, fields: Field[], fn: (t: Tracking) => Partial<Tracking>) {
    if (this.state.switching) return
    const prev = this.local.get().tracking
    const now = Date.now()
    const edited = put(prev.edited, id, { ...prev.edited[id], ...Object.fromEntries(fields.map((f) => [f, now])) })
    this.local.update({ tracking: { ...prev, edited, ...fn({ ...prev, edited }) } })
    this.onEdit(prev, this.local.get().tracking)
  }
  /** 进度、评分、标签都挂在收藏上:没收藏的只存本机,不替用户在 bgm 上新建一条。令牌失效时排队等待重新登录。 */
  private push(id: number, patch: PushPatch) {
    const cur = this.local.get().tracking.status[id]
    if (!this.session || !cur) return
    const conflicts = this.state.conflicts.map((c) => c.id === id && patch[c.field] !== undefined
      ? { ...c, local: patch[c.field]! } : c)
    if (conflicts.length) this.set({ conflicts })
    this.session.box.enqueue(id, patch, STATUS_TO_TYPE[cur])
    this.set(this.session.box.summary())
    this.schedule()
  }

  setStatus = (id: number, s: WatchStatus | null) => {
    if (!s) return this.cancelCollection(id)
    this.edit(id, ['type'], (t) => ({ status: put(t.status, id, s), cancelled: put(t.cancelled, id, undefined) }))
    this.push(id, { type: STATUS_TO_TYPE[s] })
  }

  /** 完整快照和同步基准都没有记录的本机新增条目，可直接撤回尚未发出的收藏。 */
  cancellationTarget(id: number) {
    const { account, busy } = this.state
    if (!this.session || !account) return 'local'
    if (this.state.conflicts.some(c => c.id === id && c.field === 'type' && c.remote === 0)) return 'gone'
    const tracking = this.local.get().tracking
    if (!busy && tracking.edited[id]?.type !== undefined) {
      const pull = lastPull(account.username)
      if (pull && !pull.partial && !pull.rows[id] && !new Ledger(account.username).has(id)) return 'unsent'
    }
    return 'bangumi'
  }

  cancelCollection(id: number, title?: string) {
    const { account, switching } = this.state
    const tracking = this.local.get().tracking
    if (!tracking.status[id] || switching || (account && tracking.owner && tracking.owner !== account.username)) return
    const target = this.cancellationTarget(id)
    const owner = target === 'bangumi' ? account?.username : undefined
    if (target === 'gone' && account) {
      // 网站删除与本地编辑发生冲突时，用户取消本地状态即接受删除，保留已保存的其他字段。
      const ledger = new Ledger(account.username)
      ledger.drop(id)
      ledger.save()
    }
    const row = owner ? lastPull(owner)?.rows[id] : undefined
    const was = row ? Ledger.whole(id, row) : owner ? new Ledger(owner).whole(id) : undefined
    this.edit(id, [], (t) => {
      const { type: _, ...rest } = t.edited[id] ?? {}
      return {
        owner: t.owner ?? account?.username,
        status: put(t.status, id, undefined),
        edited: put(t.edited, id, Object.keys(rest).length ? rest : undefined),
        cancelled: put(t.cancelled, id, owner ? { at: Date.now(), was, title } : undefined),
      }
    })
    if (!this.session) return
    this.session.box.cancelStatus(id)
    this.set({ ...this.session.box.summary(), conflicts: this.state.conflicts.filter(c => c.id !== id || c.field !== 'type') })
  }

  setWatched = (id: number, ep: number) => {
    this.edit(id, ['ep'], (t) => ({ watched: put(t.watched, id, ep) }))
    this.push(id, { ep })
  }
  /** 0 = 清除评分 */
  setRate = (id: number, rate: number) => {
    this.edit(id, ['rate'], (t) => ({ rates: put(t.rates, id, rate || undefined) }))
    this.push(id, { rate })
  }
  /** patch 只含改过的字段,空值 = 清空 */
  setMemo = (id: number, patch: CollectMemo) => {
    this.edit(id, Object.keys(patch) as Field[], (t) => ({ memos: put(t.memos, id, patchMemo(t.memos[id], patch)) }))
    this.push(id, patch)
  }
}

function put<V>(m: Record<number, V>, id: number, v: V | undefined): Record<number, V> {
  const out = { ...m }
  if (v === undefined) delete out[id]
  else out[id] = v
  return out
}
