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
    if (cmd === 'load_local') return snapshot()
    if (cmd === 'cover_policy') return
    if (cmd === 'select_profile') {
      d.current = args.profile
      if (args.token) vault.set(d.current.id, args.token)
      else vault.delete(d.current.id)
      if (!profiles.has(d.current.id)) profiles.set(d.current.id, {})
      return snapshot()
    }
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
