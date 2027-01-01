/** 真实内存、持久化、合并和队列模块，只替换原生 IPC 和 Bangumi 网络。 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fresh, load } from './helper.mjs'
import { MockBgm } from './bgm-mock.mjs'

const account = (id, remember = false) => ({ id: String(id), username: 'user' + id, nickname: 'Test', token: 'sample-token-' + id, remember })

function device() {
  const profiles = new Map()
  const vault = new Map()
  const bgm = new MockBgm()
  for (const id of [1, 2]) bgm.addUser(account(id).token, account(id).username)
  bgm.addEpisodes(1, 12).put(account(1).token, 1, { type: 3, ep: 3, rate: 7 })
  const d = { profiles, vault, bgm, fail: false, writes: [], prefs: '{}', current: null }
  const snapshot = () => structuredClone({
    prefs: d.prefs, profile: d.current, parts: profiles.get(d.current?.id) ?? {},
    locked: false, token: vault.get(d.current?.id),
  })
  const invoke = async (cmd, args) => {
    if (cmd === 'request') {
      const url = (args.service === 'bgm' ? 'https://api.bgm.tv' : '/api/p1') + args.path
      const r = await bgm.fetch(url, { method: args.method, headers: { Authorization: args.authorization ?? '' }, body: args.body })
      return { status: r.status, body: await r.text() }
    }
    if (cmd === 'load_local') {
      if (d.current?.kind === 'local' && !d.current.remember) d.current = null
      return snapshot()
    }
    if (cmd === 'cover_policy') return
    if (cmd === 'select_profile') {
      d.current = args.profile
      if (args.token) vault.set(d.current.id, args.token)
      else vault.delete(d.current.id)
      if (!profiles.has(d.current.id)) profiles.set(d.current.id, {})
      return snapshot()
    }
    if (cmd === 'select_local_profile') {
      d.current = { id: 'local:default', username: 'local:default', nickname: '本机账号', kind: 'local', remember: args.remember, avatar: d.profiles.get('local:default')?.avatar }
      if (!profiles.has(d.current.id)) profiles.set(d.current.id, {})
      return snapshot()
    }
    if (cmd === 'local_profile_data') {
      if (!profiles.has('local:default')) return null
      return { profile: { id: 'local:default', username: 'local:default', nickname: '本机账号', kind: 'local', remember: d.current?.id === 'local:default' && d.current.remember, avatar: profiles.get('local:default').avatar }, parts: profiles.get('local:default') }
    }
    if (cmd === 'set_local_avatar') {
      assert.equal(d.current?.kind, 'local')
      profiles.get('local:default').avatar = args.avatar
      d.current.avatar = args.avatar
      return
    }
    if (cmd === 'set_local_remember') {
      assert.equal(d.current?.kind, 'local')
      d.current.remember = args.remember
      return
    }
    if (cmd === 'native_info') return { os: 'windows', arch: 'x86_64' }
    if (cmd === 'leave_profile') {
      assert.equal(d.current.id, args.owner)
      vault.delete(d.current.id)
      if (args.erase) profiles.delete(d.current.id)
      d.current = null
      return
    }
    assert.equal(cmd, 'save_local')
    assert.equal(args.owner, d.current?.id ?? null)
    assert.doesNotMatch(JSON.stringify(args), /sample-token|access_token|refreshToken|Bearer /)
    if (d.fail) throw Error('disk full')
    d.writes.push(args)
    if (args.prefs) d.prefs = args.prefs
    if (d.current) Object.assign(profiles.get(d.current.id), args.parts)
  }
  d.open = async () => {
    globalThis.isTauri = true
    globalThis.window = { __TAURI_INTERNALS__: { invoke } }
    globalThis.document = { documentElement: { setAttribute() {} } }
    const disk = await fresh('/src/lib/persistence.ts')
    await disk.initPersistence()
    const { LocalStore } = await load('/src/lib/store.ts')
    const { SyncEngine } = await load('/src/lib/sync.ts')
    const { prepareExit } = await load('/src/lib/exit.ts')
    const store = new LocalStore()
    const e = new SyncEngine(store, () => {}, 60000)
    return { disk, store, e, prepareExit, rec: () => store.get().tracking }
  }
  return d
}

test('未记住登录时重启仍可编辑；联网重新验证后上传，登录对象不落盘', async () => {
  const d = device()
  const a = await d.open()
  await a.e.switchProfile(account(1))
  await a.e.sync()
  a.store.update({ settings: { ...a.store.get().settings, theme: 'dark', friends: ['local-friend'] } })
  await a.disk.flushDisk()
  assert.equal(a.rec().watched[1], 3)
  assert.equal(d.vault.size, 0)
  assert.doesNotMatch(d.prefs, /local-friend|user1/)
  const b = await d.open()
  assert.equal(b.e.get().account.token, '')
  assert.equal(b.store.get().settings.theme, 'dark')
  assert.deepEqual(b.store.get().settings.friends, ['local-friend'])
  b.e.setWatched(1, 5)
  b.e.setMemo(1, { comment: 'offline memo', private: true })
  b.e.setRate(1, 9)
  const count = d.bgm.log.length
  await b.e.flush()
  await b.disk.flushDisk()
  assert.equal(d.bgm.log.length, count)
  const batch = d.writes.at(-1).parts
  assert.ok(batch.outbox && batch.episodes && batch.collections)
  assert.equal(await b.prepareExit(b.e, 'auto'), 'pending')
  assert.equal(await b.prepareExit(b.e, 'off'), 'ready')
  const c = await d.open()
  assert.equal(c.rec().watched[1], 5)
  assert.equal(c.e.get().waiting, 1)
  assert.equal(c.rec().memos[1].comment, 'offline memo')
  await c.e.switchProfile(account(1, true))
  await c.e.sync()
  await c.disk.flushDisk()
  assert.equal(c.e.get().waiting, 0)
  const row = d.bgm.row(account(1).token, 1)
  assert.deepEqual([row.ep, row.rate, row.private, row.comment], [5, 9, true, 'offline memo'])
  assert.equal(d.vault.size, 1)
  const next = await d.open()
  assert.ok(next.e.get().account.verifyOnUse)
  await next.e.sync()
  assert.equal(next.e.get().account.verifyOnUse, false)
})

test('冲突及三方值跨重启保留。确认保留本机后远端又改，必须再次确认', async () => {
  const d = device()
  const a = await d.open()
  await a.e.switchProfile(account(1, true))
  await a.e.sync()
  a.e.setRate(1, 8)
  d.bgm.put(account(1).token, 1, { rate: 10 })
  await a.e.flush()
  await a.disk.flushDisk()
  const b = await d.open()
  assert.deepEqual(b.e.get().conflicts, [{ id: 1, field: 'rate', base: 7, local: 8, remote: 10 }])
  b.e.resolveAll('local')
  d.bgm.put(account(1).token, 1, { rate: 9 })
  await b.e.flush()
  assert.deepEqual(b.e.get().conflicts, [{ id: 1, field: 'rate', base: 10, local: 8, remote: 9 }])
  assert.equal(d.bgm.log.some((r) => r.method !== 'GET'), false)
  b.e.resolveAll('remote')
  await b.disk.flushDisk()
  const c = await d.open()
  assert.equal(c.rec().rates[1], 9)
  assert.equal(c.e.get().conflicts.length, 0)
})

test('凭据与数据库账号不符时禁止拉取和写入，退出登录保留队列，换号不交叉', async () => {
  const d = device()
  const a = await d.open()
  await a.e.switchProfile(account(1, true))
  await a.e.sync()
  a.e.setRate(1, 9)
  await a.disk.flushDisk()
  d.vault.set('1', account(2).token)
  const b = await d.open()
  const n = d.bgm.log.length
  await b.e.sync()
  assert.ok(b.e.get().account.invalid)
  assert.deepEqual(d.bgm.log.slice(n).map((r) => r.path), ['/v0/me'])
  await b.e.switchProfile(null)
  assert.equal(d.vault.size, 0)
  assert.deepEqual(b.rec().rates, {})
  await b.e.switchProfile(account(2))
  await b.e.sync()
  assert.deepEqual(b.rec().rates, {})
  assert.equal(b.e.get().waiting, 0)
  await b.e.switchProfile(null, true)
  assert.ok(!d.profiles.has('2'))
  assert.equal(JSON.parse(d.profiles.get('1').outbox).items[1].rate, 9)
  await b.e.switchProfile(account(1))
  await b.e.sync()
  assert.equal(d.bgm.row(account(1).token, 1).rate, 9)
})

test('磁盘写失败暂停上传和关闭，恢复写权限后原队列可重试', async () => {
  const d = device()
  const a = await d.open()
  await a.e.switchProfile(account(1))
  await a.e.sync()
  await a.disk.flushDisk()
  d.fail = true
  a.e.setWatched(1, 6)
  await a.e.flush()
  assert.equal(await a.prepareExit(a.e, 'off'), 'disk')
  assert.equal(a.disk.getDisk().failed, true)
  assert.equal(d.bgm.row(account(1).token, 1).ep, 3)
  d.fail = false
  await a.disk.flushDisk()
  assert.ok(!a.disk.getDisk().failed)
  assert.equal(await a.prepareExit(a.e, 'required'), 'ready')
  assert.equal(d.bgm.row(account(1).token, 1).ep, 6)
})

test('退出自动模式空队列跳过联网，强制模式超时后仍可离线退出', async () => {
  const d = device()
  const a = await d.open()
  await a.e.switchProfile(account(1))
  await a.e.sync()
  const n = d.bgm.log.length
  assert.equal(await a.prepareExit(a.e, 'auto'), 'ready')
  assert.equal(n, d.bgm.log.length)
  let release
  d.bgm.gate = () => new Promise((done) => { release = done })
  assert.equal(await a.prepareExit(a.e, 'required', 25), 'timeout')
  assert.equal(await a.prepareExit(a.e, 'off'), 'ready')
  d.bgm.gate = null
  release()
  await a.e.sync()
})

test('离线搁置保留进度和评价，重启后重新验证只上传收藏类型 4', async () => {
  const d = device()
  const a = await d.open()
  d.bgm.put(account(1).token, 1, { comment: '先暂停', tags: ['待续'], private: true })
  await a.e.switchProfile(account(1))
  await a.e.sync()
  await a.disk.flushDisk()
  const b = await d.open()
  assert.equal(b.e.get().account.token, '')
  b.e.setStatus(1, 'hold')
  await b.disk.flushDisk()
  assert.equal(JSON.parse(d.profiles.get('1').outbox).items[1].type, 4)
  assert.doesNotMatch(d.prefs, /hold|先暂停|待续/)
  const c = await d.open()
  assert.deepEqual([c.rec().status[1], c.rec().watched[1], c.rec().rates[1]], ['hold', 3, 7])
  assert.deepEqual(c.rec().memos[1], { tags: ['待续'], comment: '先暂停', private: true })
  assert.equal(c.e.get().waiting, 1)
  assert.equal(d.bgm.log.filter((r) => r.method !== 'GET').length, 0)
  await c.e.switchProfile(account(1))
  await c.e.sync()
  await c.disk.flushDisk()
  assert.deepEqual(d.bgm.log.filter((r) => r.method !== 'GET').map((r) => [r.method, r.body]), [['PATCH', { type: 4 }]])
  const row = d.bgm.row(account(1).token, 1)
  assert.deepEqual([row.type, row.ep, row.rate, row.comment, row.private, row.tags], [4, 3, 7, '先暂停', true, ['待续']])
  assert.equal((await d.open()).e.get().waiting, 0)
})

test('2.0.0 离线升级只还原当前账号缺失的搁置，不覆盖隐藏、待同步状态或已删除记录', async () => {
  const d = device()
  const a = await d.open()
  for (const id of [1, 2, 3, 4]) d.bgm.put(account(1).token, id, { type: 4 })
  await a.e.switchProfile(account(1))
  await a.e.sync()
  a.e.setStatus(2, null)
  a.e.setStatus(3, 'watching')
  await a.disk.flushDisk()
  const saved = d.profiles.get('1')
  const old = JSON.parse(saved.collections)
  delete old.format
  delete old.status[1]
  delete old.status[4]
  saved.collections = JSON.stringify(old)
  // 旧的统计资料中仍有第 4 条，但最新同步快照已删除它。
  const pull = JSON.parse(saved.remote_pull)
  delete pull.v.rows[4]
  saved.remote_pull = JSON.stringify(pull)
  const before = d.bgm.log.length
  const b = await d.open()
  assert.deepEqual(b.rec().status, { 1: 'hold', 3: 'watching' })
  assert.ok(b.rec().cancelled[2])
  assert.equal(b.rec().watched[1], 3)
  assert.equal(b.rec().edited[1], undefined)
  assert.equal(b.e.get().waiting, 1)
  assert.equal(d.bgm.log.length, before)
  b.e.setRate(1, 9)
  await b.disk.flushDisk()
  assert.equal(JSON.parse(saved.collections).status[1], 'hold')
  assert.deepEqual((await d.open()).rec().status, b.rec().status)
})

test('本机账号独立保存追番记录，不建 Bangumi 队列，切换账号不会复制记录', async () => {
  const d = device()
  const a = await d.open()
  await a.e.switchProfile({ kind: 'local', id: 'local:default', username: 'local:default', nickname: '本机账号', token: '', remember: true })
  a.e.setStatus(2, 'watching')
  a.e.setWatched(2, 4)
  a.e.setRate(2, 8)
  await a.disk.flushDisk()
  assert.equal(a.e.get().account.kind, 'local')
  assert.equal(a.e.get().account.username, 'local:default')
  assert.equal(a.e.get().waiting, 0)
  assert.equal(JSON.parse(d.profiles.get('local:default').collections).status[2], 'watching')
  assert.equal(d.profiles.get('local:default').outbox, undefined)
  assert.equal(d.profiles.get('local:default').sync_base, undefined)
  assert.deepEqual(d.bgm.log.filter((row) => row.method !== 'GET'), [])

  await a.e.switchProfile(account(1))
  await a.e.sync()
  assert.deepEqual(a.rec().status, { 1: 'watching' })
  await a.e.switchProfile({ kind: 'local', id: 'local:default', username: 'local:default', nickname: '本机账号', token: '', remember: true })
  assert.deepEqual(a.rec().status, { 2: 'watching' })
  assert.equal(a.rec().watched[2], 4)
  assert.equal(a.rec().rates[2], 8)
})

test('从 Bangumi 切换到本机账号时，未同步更改仍留在原 Bangumi 账号', async () => {
  const d = device()
  const a = await d.open()
  await a.e.switchProfile(account(1))
  await a.e.sync()
  a.e.setRate(1, 9)
  await a.disk.flushDisk()
  const queued = JSON.parse(d.profiles.get('1').outbox)
  assert.equal(queued.items[1].rate, 9)

  await a.e.switchProfile({ kind: 'local', id: 'local:default', username: 'local:default', nickname: '本机账号', token: '', remember: true })
  assert.equal(a.e.get().account.kind, 'local')
  assert.equal(a.e.get().waiting, 0)
  assert.equal(d.profiles.get('local:default').outbox, undefined)
  assert.equal(JSON.parse(d.profiles.get('1').outbox).items[1].rate, 9)
  assert.deepEqual(d.bgm.log.filter((row) => row.method !== 'GET'), [])
})

test('本机账号未勾选记住登录时，下次启动要求重新选择，但保留档案', async () => {
  const d = device()
  const a = await d.open()
  await a.e.switchProfile({ kind: 'local', id: 'local:default', username: 'local:default', nickname: '本机账号', token: '', remember: false })
  a.e.setStatus(6, 'wish')
  await a.disk.flushDisk()
  const b = await d.open()
  assert.equal(b.e.get().account, null)
  assert.deepEqual(b.rec().status, {})
  await b.e.switchProfile({ kind: 'local', id: 'local:default', username: 'local:default', nickname: '本机账号', token: '', remember: true })
  assert.deepEqual(b.rec().status, { 6: 'wish' })
})

test('经用户确认的本机字段导入写到目标 Bangumi 账号，来源档案不变', async () => {
  const d = device()
  const a = await d.open()
  await a.e.switchProfile({ kind: 'local', id: 'local:default', username: 'local:default', nickname: '本机账号', token: '', remember: true })
  a.e.setStatus(1, 'watching')
  a.e.setWatched(1, 6)
  a.e.setRate(1, 9)
  await a.disk.flushDisk()
  await a.e.switchProfile({ ...account(1), kind: 'token' })
  await a.e.sync()
  await a.e.importSelected([{ id: 1, patch: { ep: 6, rate: 9 } }])
  const remote = d.bgm.row(account(1).token, 1)
  assert.deepEqual([remote.ep, remote.rate], [6, 9])
  await a.e.switchProfile({ kind: 'local', id: 'local:default', username: 'local:default', nickname: '本机账号', token: '', remember: true })
  assert.deepEqual([a.rec().status[1], a.rec().watched[1], a.rec().rates[1]], ['watching', 6, 9])
})

test('离线取消按 Bangumi 账号持久化，不阻塞退出，不向其他账号或本机账号泄露', async () => {
  const d = device()
  const a = await d.open()
  await a.e.switchProfile(account(1, true))
  await a.e.sync()
  d.bgm.offline = true
  a.e.cancelCollection(1, '原账号作品')
  assert.equal(await a.prepareExit(a.e, 'auto'), 'ready')
  const b = await d.open()
  assert.equal(b.rec().cancelled[1].title, '原账号作品')
  assert.equal(b.rec().status[1], undefined)
  await b.e.switchProfile({ kind: 'local', id: 'local:default', username: 'local:default', nickname: '本机账号', token: '', remember: true })
  assert.deepEqual(b.rec().cancelled, {})
  b.e.setStatus(1, 'watching')
  b.e.cancelCollection(1)
  assert.deepEqual(b.rec().cancelled, {})
  d.bgm.offline = false
  await b.e.switchProfile(account(2))
  await b.e.sync()
  assert.deepEqual(b.rec().cancelled, {})
  await b.e.switchProfile(account(1))
  await b.e.sync()
  assert.equal(b.rec().cancelled[1].title, '原账号作品')
  d.bgm.remove(account(1).token, 1)
  await b.e.sync()
  assert.deepEqual(b.rec().cancelled, {})
  await b.disk.flushDisk()
  assert.deepEqual((await d.open()).rec().cancelled, {})
})

test('核对途中切换账号，原账号的回复不会改动新账号', async () => {
  const d = device()
  const a = await d.open()
  await a.e.switchProfile(account(1))
  await a.e.sync()
  a.e.cancelCollection(1)
  let release, reached
  const pending = new Promise(resolve => { reached = resolve })
  d.bgm.gate = async r => {
    if (!r.path.endsWith('collections/1')) return
    d.bgm.gate = null
    reached()
    await new Promise(resolve => { release = resolve })
  }
  const checking = a.e.reviewCancellation(1, true)
  await pending
  await a.e.switchProfile(account(2))
  await a.e.sync()
  release()
  assert.equal(await checking, 'stale')
  assert.deepEqual([a.rec().owner, a.rec().status, a.rec().cancelled], ['user2', {}, {}])
})
