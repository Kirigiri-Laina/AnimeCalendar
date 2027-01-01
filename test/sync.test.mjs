/** 账号同步:写回、拉取、合并、会话、多标签页。接口规则见 bgm-mock.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { at, fresh, load } from './helper.mjs'
import { MockBgm, installBrowser } from './bgm-mock.mjs'

const HOUR = 3600_000
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const later = (t, ms) => {
  const now = Date.now() + ms
  t.mock.timers.reset()
  t.mock.timers.enable({ apis: ['Date'], now })
}
const account = (token, username, p) => ({ token, username, nickname: username, ...p })

/** 打开一个标签页。tab() 再开一个,共用同一份浏览器存储。 */
async function open({ signedIn = true, local, legacyQueue, debounce = 60_000 } = {}) {
  const ls = installBrowser()
  if (local) ls.setItem('btt:v1', JSON.stringify({ settings: {}, tracking: local }))
  if (signedIn) ls.setItem('btt:bgm', JSON.stringify(account('t', 'u', { mergedOnce: true })))
  if (legacyQueue) ls.setItem('btt:bgm:queue', JSON.stringify(legacyQueue))
  const bgm = new MockBgm().addUser('t', 'u').addUser('t2', 'v').addEpisodes(1, 12).addEpisodes(2, 12).install()
  const { SyncEngine } = await fresh('/src/lib/sync.ts')
  const { LocalStore } = await load('/src/lib/store.ts')
  const tab = () => {
    const store = new LocalStore()
    const e = new SyncEngine(store, () => {}, debounce)
    return { store, e, rec: () => store.get().tracking }
  }
  return { ls, bgm, tab, ...tab() }
}
/** 拦住下一个符合条件的应答;release() 放行 */
function hold(bgm, match) {
  let release
  let reached
  const arrived = new Promise((r) => (reached = r))
  bgm.gate = async (req) => {
    if (!match(req)) return
    bgm.gate = null
    reached()
    await new Promise((r) => (release = r))
  }
  return { arrived, release: () => release() }
}
const isList = (r) => /collections$/.test(r.path)
const isWrite = (r) => r.method !== 'GET'

// ── 写回 ────────────────────────────────────────────────────────

test('改一集:bgm 上的进度跟着变,同一次改的评分也写进去', async () => {
  const { bgm, e } = await open()
  bgm.put('t', 1, { type: 3, ep: 3 })
  await e.sync()
  e.setWatched(1, 4)
  e.setRate(1, 8)
  await e.flush()
  assert.deepEqual([bgm.row('t', 1).ep, bgm.row('t', 1).rate, e.get().waiting], [4, 8, 0])
  assert.deepEqual(bgm.timeline, [], '状态没变,不刷「在看」动态')
})

test('进度往回减:从最后标记的一集取消;跳着标过的不动', async () => {
  const { bgm, e } = await open()
  Object.assign(bgm.put('t', 1, { type: 3, ep: 3 }), { marks: new Map([1001, 1002, 1007].map((e) => [e, 1])) })
  await e.sync()
  e.setWatched(1, 4)
  await e.flush()
  assert.deepEqual([...bgm.row('t', 1).marks.keys()].sort(), [1001, 1002, 1003, 1007])
  e.setWatched(1, 2)
  await e.flush()
  assert.deepEqual([...bgm.row('t', 1).marks.keys()].sort(), [1001, 1002])
})

test('bgm 拒绝写回:记下原因、不反复重发、不被旧值盖掉;改好以后能送出去', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3 })
  await e.sync()
  e.setMemo(1, { tags: ['神'] })
  await e.flush()
  assert.deepEqual([e.get().waiting, e.get().failed], [0, [{ id: 1, reason: 'HTTP 400 tag 最短为两个字' }]])
  const posts = bgm.count('PATCH', /./)
  await e.sync()
  assert.deepEqual([rec().memos[1], bgm.count('PATCH', /./)], [{ tags: ['神'] }, posts], '自动同步不重发,本机内容还在')
  await e.sync(true)
  assert.equal(bgm.count('PATCH', /./), posts + 1, '手动同步再试一次')
  e.setMemo(1, { tags: ['神作'] })
  await e.flush()
  assert.deepEqual([bgm.row('t', 1).tags, e.get().failed], [['神作'], []])
})

test('bgm 登记的集数不够:不做部分写入，保留完整目标并说明原因', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, ep: 11 })
  await e.sync()
  e.setWatched(1, 14)
  await e.sync(true)
  assert.deepEqual([bgm.row('t', 1).ep, rec().watched[1], e.get().failed], [11, 14, [{ id: 1, reason: 'eps:12' }]])
})

test('v0 无法核对或不支持 PATCH 时，禁止未经核对的备用写入', async () => {
  const a = await open()
  a.bgm.v0Status = 502
  a.e.setStatus(1, 'watching')
  a.e.setWatched(1, 2)
  await a.e.flush()
  assert.equal(a.bgm.row('t', 1), undefined)
  assert.equal(a.e.get().waiting, 1)
  assert.equal(a.bgm.log.filter(isWrite).length, 0)
  a.bgm.v0Status = 0
  await a.e.flush()
  assert.deepEqual([a.bgm.row('t', 1).type, a.bgm.row('t', 1).ep], [3, 2])

  const b = await open()
  b.bgm.relayPatch = false
  const real = globalThis.fetch
  globalThis.fetch = (url, init) => (String(url).startsWith('https://') ? Promise.reject(new TypeError('CORS')) : real(url, init))
  b.e.setStatus(1, 'watching')
  b.e.setWatched(1, 2)
  await b.e.flush()
  assert.deepEqual([b.bgm.row('t', 1).ep, b.e.get().failed.length], [0, 1])
  assert.equal(b.bgm.log.some((r) => r.via === 'p1' && isWrite(r)), false)
})

test('没有备用通道的镜像站:断网恢复后立刻能用', async () => {
  const { bgm, e } = await open()
  bgm.relay = false
  bgm.put('t', 1, { type: 3, ep: 3 })
  bgm.offline = true
  await e.sync()
  assert.equal(e.get().error.kind, 'sync')
  bgm.offline = false
  await e.sync()
  assert.deepEqual([e.get().error, e.get().at > 0], [undefined, true])
})

test('点了想看又取消:没送出去的撤回;bgm 上已有收藏的只撤状态,评分照发;没收藏的番改进度不往 bgm 写', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 2, { type: 1 })
  await e.sync()
  e.setStatus(1, 'wish')
  e.setStatus(1, null)
  e.setWatched(1, 3)
  e.setStatus(2, 'watching')
  e.setRate(2, 7)
  e.setStatus(2, null)
  await e.flush()
  assert.deepEqual([bgm.row('t', 1), rec().watched[1]], [undefined, 3])
  assert.deepEqual([bgm.row('t', 2).type, bgm.row('t', 2).rate], [1, 7])
})

// ── 拉取与合并 ──────────────────────────────────────────────────

test('写回成功后一小时内再同步:重新拉取且不退回旧值', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 1, ep: 3, rate: 5, comment: '旧' })
  await e.sync()
  e.setStatus(1, 'watching')
  e.setWatched(1, 4)
  e.setRate(1, 8)
  e.setMemo(1, { comment: '新' })
  await e.flush()
  const before = rec()
  const gets = bgm.count('GET', /collections$/)
  await e.sync()
  assert.deepEqual(rec(), before)
  assert.equal(bgm.count('GET', /collections$/), gets + 5, '五个状态均检查远端更新')
})

test('写回成功后隔一小时再同步:以 bgm 为准,两边一致', async (t) => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, ep: 3 })
  await e.sync()
  e.setWatched(1, 4)
  await e.flush()
  later(t, HOUR + 1000)
  await e.sync()
  assert.equal(rec().watched[1], 4)
  bgm.put('t', 1, { ep: 6 })
  later(t, HOUR + 1000)
  await e.sync()
  assert.equal(rec().watched[1], 6, 'bgm 上的新改动照常拉下来')
})

test('断网时改动不丢:试多少次都留着,恢复后送到', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, ep: 3 })
  await e.sync()
  bgm.offline = true
  e.setWatched(1, 4)
  for (let i = 0; i < 6; i++) await e.flush()
  assert.deepEqual([e.get().waiting, e.get().failed], [1, []])
  bgm.offline = false
  await e.sync()
  assert.deepEqual([rec().watched[1], bgm.row('t', 1).ep, e.get().waiting], [4, 4, 0])
})

test('首次连接:只有一边有的用那一边,两边都有又不同的字段单独选择', async () => {
  const { bgm, e, rec } = await open({ signedIn: false, local: { status: { 1: 'watching', 2: 'wish' }, rates: { 1: 7 }, memos: { 1: { tags: ['新标签'] } } } })
  bgm.put('t', 1, { type: 4, comment: '私密吐槽', private: true, tags: ['旧标签'] })
  await e.login(account('t', 'u'))
  const { comment, private: priv, tags, rate, type } = bgm.row('t', 1)
  assert.deepEqual([comment, priv, tags, rate, type], ['私密吐槽', true, ['旧标签'], 7, 4])
  assert.deepEqual(rec().memos[1], { tags: ['新标签'], comment: '私密吐槽', private: true })
  assert.equal(bgm.row('t', 2).type, 1, '本机独有的写过去')
  assert.deepEqual([e.get().conflicts.map(c => c.field), rec().status[1]], [['type', 'tags'], 'watching'], '本机在看、bgm 搁置:没选之前两边都不动')
  await e.sync(true)
  assert.deepEqual([rec().status[1], bgm.row('t', 1).type, e.get().conflicts.length], ['watching', 4, 2])
  e.resolveAll('local')
  await e.flush()
  assert.deepEqual([bgm.row('t', 1).type, bgm.row('t', 1).tags, e.get().conflicts], [3, ['新标签'], []])
})

test('看过、在看都读全;平时只读最近动过的看过', async (t) => {
  const { bgm, e, rec } = await open()
  const count = (s) => Object.values(rec().status).filter((x) => x === s).length
  const donePages = () => bgm.log.filter((r) => r.query.get('type') === '2').length
  const old = at('2019-01-01T00:00:00Z')
  for (let i = 0; i < 120; i++) bgm.put('t', 1000 + i, { type: 2, rate: 9, at: old - i })
  for (let i = 0; i < 510; i++) bgm.put('t', 5000 + i, { type: 3, at: old - i })
  await e.sync()
  assert.deepEqual([count('done'), count('watching')], [120, 510])

  later(t, 2 * HOUR)
  bgm.log.length = 0
  bgm.put('t', 1119, { rate: 3, at: Date.now() })
  await e.sync()
  assert.deepEqual([rec().rates[1119], donePages(), count('done')], [3, 2, 120], '第二页全是旧的,就此打住')

  later(t, 25 * HOUR)
  bgm.log.length = 0
  await e.sync()
  assert.equal(donePages(), 3, '隔天从头读一遍')
})

// ── 同步途中又改了 ──────────────────────────────────────────────

test('拉取途中改进度并且已经送到:晚到的旧值盖不回来,也不进缓存', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, ep: 1 })
  await e.sync()
  const page = hold(bgm, (r) => isList(r) && r.query.get('type') === '3') // 旧进度已经读到,还没返回
  const syncing = e.sync(true)
  await page.arrived
  e.setWatched(1, 2)
  await e.flush()
  assert.equal(bgm.row('t', 1).ep, 2)
  page.release()
  await syncing
  assert.equal(rec().watched[1], 2)
  await e.sync()
  assert.equal(rec().watched[1], 2, '缓存里也是新的')
})

test('首次合并途中改了一项:这一项留着,别的字段照常合并', async () => {
  const { bgm, e, rec } = await open({ signedIn: false, local: { status: { 1: 'watching' }, rates: { 1: 7 } } })
  bgm.put('t', 1, { type: 3, ep: 1, comment: '云端' })
  const page = hold(bgm, isList)
  const syncing = e.login(account('t', 'u'))
  await page.arrived
  e.setWatched(1, 5)
  page.release()
  await syncing
  assert.deepEqual([rec().watched[1], rec().rates[1], rec().memos[1]], [5, 7, { comment: '云端' }])
  assert.deepEqual([bgm.row('t', 1).ep, bgm.row('t', 1).rate], [1, 7])
  assert.equal(e.get().conflicts[0].field, 'ep')
})

test('连续改:前一次还在路上时又改,最后一次的值送到', async () => {
  const { bgm, e } = await open()
  bgm.put('t', 1, { type: 3, ep: 3 })
  await e.sync()
  e.setWatched(1, 4)
  const first = hold(bgm, isWrite)
  const a = e.flush()
  await first.arrived
  e.setWatched(1, 5)
  e.setStatus(2, 'wish') // 另一部也在同一轮送走
  const b = e.flush()
  first.release()
  await Promise.all([a, b])
  assert.deepEqual([bgm.row('t', 1).ep, bgm.row('t', 2).type, e.get().waiting], [5, 1, 0])
})

// ── 换账号、断开 ────────────────────────────────────────────────

test('换账号:上一个人的记录和待写回的改动都不进新账号,换回来还在', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, ep: 3, comment: '私密', private: true })
  await e.sync()
  bgm.offline = true
  e.setRate(1, 9)
  await e.flush()
  bgm.offline = false
  bgm.put('t2', 2, { type: 1 })
  await e.login(account('t2', 'v')) // 令牌失效后不断开、直接换号
  await e.sync(true)
  assert.deepEqual([[...bgm.users.get('t2').items.keys()], rec().status, rec().memos], [[2], { 2: 'wish' }, {}])
  assert.equal(bgm.log.filter((r) => r.token === 't2' && isWrite(r)).length, 0)

  await e.login(account('t', 'u'))
  assert.deepEqual([rec().status, rec().rates[1], bgm.row('t', 1).rate], [{ 1: 'watching' }, 9, 9])
})

test('断开后再连另一个账号:同样不混', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, ep: 3 })
  await e.sync()
  e.logout()
  assert.equal(rec().status[1], 'watching', '断开后本机记录还在')
  await e.login(account('t2', 'v'))
  assert.deepEqual([rec().status, bgm.users.get('t2').items.size], [{}, 0])
})

test('断开账号:收藏、时间线缓存一并清掉;旧同步晚到的结果作废,不再发请求', async () => {
  const { ls, bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, ep: 3 })
  await e.sync()
  for (const k of ['bgm:lib2:u', 'bgm:tl:u']) ls.setItem(`btt:cache:${k}`, '{}')
  bgm.put('t', 2, { type: 3 })
  const page = hold(bgm, isList)
  const syncing = e.sync(true)
  await page.arrived
  e.logout()
  const sent = bgm.log.length
  page.release()
  await syncing
  await sleep(20)
  assert.deepEqual([rec().status[2], e.get().account, e.get().busy], [undefined, null, false])
  assert.ok(bgm.log.length <= sent + 1, '最多是已经在翻的那一页')
  assert.deepEqual([...ls.data.keys()].filter((k) => /bgm/.test(k)), ['btt:bgm:base:u'], '只剩看不出内容的基准')
})

test('批量写回途中换号:旧账号停下,不会拿旧身份发新账号的改动', async () => {
  const { bgm, e } = await open()
  e.setStatus(1, 'wish')
  e.setStatus(2, 'wish')
  const first = hold(bgm, isWrite)
  const flushing = e.flush()
  await first.arrived
  const next = e.login(account('t2', 'v'))
  first.release()
  await Promise.all([flushing, next])
  e.setStatus(2, 'watching')
  await e.flush()
  assert.deepEqual([...bgm.users.get('t').items.keys()], [1])
  assert.deepEqual([[...bgm.users.get('t2').items.keys()], bgm.row('t2', 2).type], [[2], 3])
})

test('续期途中断开:账号不会自己回来', async () => {
  const { ls, bgm, e } = await open({ signedIn: false })
  globalThis.location = { origin: 'https://x.test' }
  let reply
  const real = bgm.fetch.bind(bgm)
  globalThis.fetch = (url, init) =>
    String(url) === 'oauth.json'
      ? Promise.resolve(Response.json({ clientId: 'c', tokenProxy: 'https://x.test', redirectUri: 'https://x.test/' }))
      : String(url).includes('/oauth/')
        ? new Promise((r) => (reply = () => r(Response.json({ access_token: 't', refresh_token: 'r2' }))))
        : real(String(url), init)
  const syncing = e.login(account('old', 'u', { kind: 'oauth', refreshToken: 'r', expiresAt: Date.now() - 1000 }))
  while (!reply) await sleep(5)
  e.logout()
  reply()
  await syncing
  assert.deepEqual([e.get().account, ls.getItem('btt:bgm')], [null, null])
})

// ── 谁的记录新 ─────────────────────────────────────────────────

test('重新登录同一账号:退出期间两边各改各的,较新的一方留下,不拿旧的盖新的', async (t) => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, ep: 3, rate: 6 })
  bgm.put('t', 2, { type: 3, ep: 3 })
  await e.sync()
  e.logout()
  later(t, HOUR)
  e.setWatched(2, 5) // 退出期间在本机看了两集
  later(t, HOUR)
  bgm.put('t', 1, { type: 2, ep: 12, rate: 9 }) // 又在 bgm 上把另一部看完、改了分
  await e.login(account('t', 'u'))
  assert.deepEqual([rec().status[1], rec().watched[1], rec().rates[1]], ['done', 12, 9])
  assert.deepEqual([bgm.row('t', 1).type, bgm.row('t', 1).rate], [2, 9])
  assert.deepEqual([bgm.row('t', 2).ep, rec().watched[2], rec().edited, e.get().conflicts], [5, 5, {}, []])
})

test('同一项两边都改过:只对单方改过的字段自动合并，时间不参与裁决', async (t) => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, ep: 6, rate: 6 })
  bgm.put('t', 2, { type: 3, ep: 6, rate: 6 })
  await e.sync()
  e.logout()
  for (const id of [1, 2]) {
    e.setWatched(id, 8)
    e.setRate(id, 7)
  }
  later(t, HOUR)
  bgm.put('t', 1, { ep: 7, rate: 9 })
  Object.assign(bgm.put('t', 2, { ep: 7 }), { marks: new Map([1, 2, 3, 4, 5, 6, 7].map((n) => [2000 + n, 1000])) }) // 整条刚更新过,但单集是很早以前标的
  await e.login(account('t', 'u'))
  assert.deepEqual([rec().watched[1], rec().rates[1], bgm.row('t', 1).ep], [8, 7, 7], '保留各自的值')
  assert.deepEqual([rec().watched[2], bgm.row('t', 2).ep, bgm.row('t', 2).rate], [8, 7, 7], '仅评分单方修改')
  assert.equal(e.get().conflicts.length, 3)
})

test('断网放了一阵子的改动:先看 bgm 上有没有更新的,再决定写不写', async (t) => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, rate: 6 })
  await e.sync()
  bgm.offline = true
  e.setRate(1, 7)
  await e.flush()
  later(t, 20 * 60_000)
  bgm.offline = false
  bgm.put('t', 1, { rate: 10 })
  e.setStatus(2, 'wish') // 联网后随手改了另一部
  await e.flush()
  assert.deepEqual([rec().rates[1], bgm.row('t', 1).rate, bgm.row('t', 2).type], [7, 10, 1])
  assert.deepEqual(e.get().conflicts, [{ id: 1, field: 'rate', base: 6, local: 7, remote: 10 }])
})

test('分不出新旧的由用户选:选 bgm 的,本机跟着改;选之前重试多少次都不动', async () => {
  const { bgm, e, rec } = await open({ signedIn: false, local: { status: { 1: 'watching' }, memos: { 1: { comment: '本机写的' } } } })
  bgm.put('t', 1, { type: 3, comment: '网站写的' })
  await e.login(account('t', 'u'))
  await e.sync(true)
  assert.deepEqual([rec().memos[1].comment, bgm.row('t', 1).comment], ['本机写的', '网站写的'])
  assert.equal(bgm.log.filter(isWrite).length, 0)
  e.resolve(e.get().conflicts[0], 'remote')
  await e.sync(true)
  assert.deepEqual([rec().memos[1].comment, e.get().conflicts, bgm.log.filter(isWrite).length], ['网站写的', [], 0])
})

test('加一集时 bgm 上已经看到更后面:保留双方进度和上次基准', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, ep: 5 })
  await e.sync()
  bgm.put('t', 1, { ep: 8 })
  e.setWatched(1, 6)
  await e.flush()
  assert.deepEqual([bgm.row('t', 1).ep, rec().watched[1], e.get().waiting], [8, 6, 0])
  assert.deepEqual(e.get().conflicts, [{ id: 1, field: 'ep', base: 5, local: 6, remote: 8 }])
  e.resolveAll('local')
  await e.flush()
  assert.equal(bgm.row('t', 1).ep, 6)
})

// ── 取消追番、在 bgm 上删除 ─────────────────────────────────────

test('本地取消后不自动恢复，网站有变更时等待用户选择', async (t) => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, ep: 3, rate: 8 })
  await e.sync()
  e.setStatus(1, null)
  for (const how of [false, true]) await e.sync(how)
  later(t, 25 * HOUR)
  await e.sync()
  assert.deepEqual([rec().status[1], bgm.row('t', 1).type, bgm.log.filter(isWrite).length], [undefined, 3, 0])
  bgm.put('t', 1, { type: 1 })
  await e.sync(true)
  assert.equal(rec().status[1], undefined)
  assert.equal(rec().cancelled[1].changed, true)
  assert.equal(await e.reviewCancellation(1, true), 'restored')
  assert.deepEqual([rec().status[1], rec().cancelled], ['wish', {}])
  assert.equal(bgm.log.filter(isWrite).length, 0)
})

test('取消追番:内容没变但在 bgm 上又点了一次,也算重新标记;退出再登录仍记得取消过', async (t) => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3 })
  await e.sync()
  e.setStatus(1, null)
  e.logout()
  await e.login(account('t', 'u'))
  assert.equal(rec().status[1], undefined)
  later(t, HOUR)
  bgm.put('t', 1, { type: 3 })
  await e.sync(true)
  assert.equal(rec().status[1], undefined)
  assert.equal(rec().cancelled[1].changed, true)
})

test('取消前刚改的评分照发,不会因此被当成 bgm 上有新改动', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3 })
  await e.sync()
  e.setRate(1, 7)
  e.setStatus(1, null)
  await e.flush()
  assert.equal(bgm.row('t', 1).rate, 7)
  await e.sync(true)
  assert.equal(rec().status[1], undefined)
})

test('在 bgm 上删掉的:单独确认过才跟着取消;本机也改过的问用户', async (t) => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, ep: 3 })
  bgm.put('t', 2, { type: 3, ep: 3 })
  await e.sync()
  bgm.remove('t', 1)
  bgm.remove('t', 2)
  bgm.offline = true
  e.setWatched(2, 4)
  await e.flush()
  bgm.offline = false
  later(t, HOUR)
  await e.sync()
  assert.deepEqual([rec().status, rec().watched[1]], [{ 2: 'watching' }, 3])
  assert.deepEqual(e.get().conflicts, [{ id: 2, field: 'type', base: 3, local: 3, remote: 0 }])
  e.resolve(e.get().conflicts[0], 'local')
  await e.flush()
  assert.deepEqual([bgm.row('t', 2).type, bgm.row('t', 2).ep], [3, 4])
})

test('翻页时漏看的一条不当成删除;超过上限没读全的也不当成删除', async (t) => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, ep: 3 })
  await e.sync()
  const real = globalThis.fetch
  globalThis.fetch = async (url, init) => (/collections\?.*type=3/.test(String(url)) ? Response.json({ total: 0, data: [] }) : real(url, init))
  await e.sync(true)
  assert.equal(rec().status[1], 'watching')
})

// ── 多标签页 ────────────────────────────────────────────────────

test('两个标签页同时改:各改各的都留下,后写的不抹掉先写的', async () => {
  const { ls, store, e, rec, tab } = await open({ signedIn: false })
  const b = tab()
  e.setStatus(1, 'watching')
  e.setWatched(1, 3)
  b.store.update({ settings: { ...b.store.get().settings, tzMode: 'jst' } }) // 还没收到通知就写
  b.e.setStatus(2, 'wish')
  store.pull()
  const disk = JSON.parse(ls.getItem('btt:v1'))
  assert.deepEqual(disk.tracking.status, { 1: 'watching', 2: 'wish' })
  assert.deepEqual([rec().status, rec().watched[1], store.get().settings.tzMode], [{ 1: 'watching', 2: 'wish' }, 3, 'jst'])
  e.setStatus(2, null)
  b.store.pull()
  assert.deepEqual(b.rec().status, { 1: 'watching' }, '取消也跟着走')
})

test('两个标签页:一页送到的改动,另一页晚到的拉取盖不掉;同一条不会发两次', async () => {
  const { bgm, e, rec, tab } = await open()
  bgm.put('t', 1, { type: 3, ep: 1 })
  await e.sync()
  const b = tab()
  const page = hold(bgm, (r) => isList(r) && r.query.get('type') === '3')
  const syncing = b.e.sync(true)
  await page.arrived
  e.setWatched(1, 2)
  await Promise.all([e.flush(), b.e.flush()])
  page.release()
  await syncing
  b.store.pull()
  assert.deepEqual([b.rec().watched[1], rec().watched[1], bgm.row('t', 1).ep], [2, 2, 2])
  assert.equal(bgm.count('PATCH', /episodes$/), 1)
})

test('一页断开账号,另一页跟着断开,续期也不会把账号写回来', async () => {
  const { ls, bgm, e, tab } = await open()
  bgm.put('t', 1, { type: 3, ep: 1 })
  const b = tab()
  await b.e.sync()
  e.logout()
  b.e.follow()
  await b.e.sync()
  assert.deepEqual([b.e.get().account, ls.getItem('btt:bgm')], [null, null])
})

// ── 存储、升级、备份 ────────────────────────────────────────────

test('存储满了:如实返回,改动退到内存仍能送出去;换号时收不下旧记录就不换', async () => {
  const { ls, bgm, store, e, rec } = await open({ local: { status: { 2: 'wish' }, owner: 'u' } })
  ls.quota = 0
  e.setStatus(1, 'watching')
  assert.equal(store.saved, false)
  await e.flush()
  assert.equal(bgm.row('t', 1).type, 3)
  assert.throws(() => e.login(account('t2', 'v')))
  assert.deepEqual([rec().status, e.get().account.username], [{ 1: 'watching', 2: 'wish' }, 'u'])
  ls.quota = Infinity
  e.setWatched(1, 1)
  assert.deepEqual([store.saved, JSON.parse(ls.getItem('btt:v1')).tracking.status[1]], [true, 'watching'], '腾出空间后把没存下的一起补上')
})

test('旧版升级:共用队列归当前账号,记录补上归属', async () => {
  const { ls, bgm, e, rec } = await open({ local: { status: { 1: 'watching' }, watched: { 1: 4 } }, legacyQueue: { 1: { type: 3, ep: 4, tries: 2 } } })
  assert.equal(rec().owner, 'u')
  await e.sync()
  assert.deepEqual([bgm.row('t', 1).ep, ls.getItem('btt:bgm:queue')], [4, null])
})

test('备份:带上操作日志和讨论会标记,不带令牌;坏文件和坏字段拦下来', async () => {
  const { ls, store, e } = await open()
  const { makeBackup, readBackup, restoreBackup } = await load('/src/lib/backup.ts')
  e.setStatus(1, 'watching')
  ls.setItem('btt:log', '[{"id":1}]')
  ls.setItem('btt:discuss:202701', '{"5":"wish"}')
  ls.setItem('btt:room:host:202701', '{"hostKey":"secret"}')
  const text = makeBackup(store.get())
  assert.doesNotMatch(text, /"token"|hostKey/)

  ls.clear()
  assert.equal(restoreBackup(readBackup(text)), true)
  assert.deepEqual([JSON.parse(ls.getItem('btt:v1')).tracking.status, ls.getItem('btt:log'), ls.getItem('btt:discuss:202701')], [{ 1: 'watching' }, '[{"id":1}]', '{"5":"wish"}'])

  for (const bad of ['不是 JSON', '[]', '{"settings":1,"tracking":2}', '{"settings":{}}']) assert.throws(() => readBackup(bad), /有效的备份/)
  const { data } = readBackup(JSON.stringify({ settings: { lang: 'xx', theme: 'light', friends: 'a' }, tracking: { status: { 1: 'wish', 2: 'nope', x: 'wish' }, rates: { 1: 99 } } }))
  assert.deepEqual([data.settings.lang === 'xx', data.settings.theme, data.settings.friends, data.tracking.status, data.tracking.rates], [false, 'light', [], { 1: 'wish' }, {}])
})

test('连接着账号导入旧备份:逐项比较,无共同基准的分歧等待选择，备份独有的写过去', async (t) => {
  const { ls, bgm, store, e, tab } = await open()
  const { makeBackup, readBackup, restoreBackup } = await load('/src/lib/backup.ts')
  bgm.put('t', 1, { type: 3, ep: 3, rate: 6 })
  await e.sync()
  e.setStatus(2, 'wish')
  await e.flush()
  const text = makeBackup(store.get())
  later(t, HOUR)
  bgm.put('t', 1, { type: 2, ep: 12, rate: 9 })
  bgm.remove('t', 2)
  await e.sync(true)
  assert.equal(restoreBackup(readBackup(text), 'u'), true)
  ls.removeItem('btt:cache:bgm:pull:u')
  const after = tab() // 刷新页面
  await after.e.sync()
  assert.equal(after.e.get().conflicts.length, 3)
  after.e.resolveAll('remote')
  assert.deepEqual([after.rec().status, after.rec().watched[1], after.rec().rates[1]], [{ 1: 'done', 2: 'wish' }, 12, 9])
  assert.deepEqual([bgm.row('t', 1).type, bgm.row('t', 1).rate, bgm.row('t', 2).type], [2, 9, 1])
})

test('断开账号后,留下的基准看不出私密内容', async () => {
  const { ls, bgm, e } = await open()
  bgm.put('t', 1, { type: 3, comment: '不想让人看到', private: true, tags: ['秘密标签'] })
  await e.sync()
  e.logout()
  const left = [...ls.data].filter(([k]) => k !== 'btt:v1').map(([k, v]) => k + v).join()
  assert.match(left, /btt:bgm:base:u/)
  assert.doesNotMatch(left, /不想让人看到|秘密标签|private|true/)
})

test('续期:先读站点配置再判断过期;断网不判失效,bgm 拒绝才判', async () => {
  installBrowser()
  globalThis.location = { origin: 'https://x.test' }
  const oauth = await fresh('/src/lib/oauth.ts')
  const acc = { token: 'old', refreshToken: 'r', kind: 'oauth', username: 'u', nickname: 'u', expiresAt: Date.now() - 1000 }
  const conf = { clientId: 'c', tokenProxy: 'https://x.test', redirectUri: 'https://x.test/' }
  globalThis.fetch = () => Promise.reject(new TypeError('offline'))
  await assert.rejects(oauth.refreshIfNeeded(acc), /offline/)

  let reply = () => Response.json({ access_token: 'new', refresh_token: 'r2', expires_in: 604800 })
  globalThis.fetch = async (url) => (String(url) === 'oauth.json' ? Response.json(conf) : reply())
  const next = await oauth.refreshIfNeeded(acc)
  assert.deepEqual([next.token, next.refreshToken], ['new', 'r2'])

  reply = () => Response.json({ error: 'server' }, { status: 502 })
  await assert.rejects(oauth.refreshIfNeeded(acc), /server/)
  reply = () => Response.json({ error: 'invalid_grant' }, { status: 400 })
  assert.equal(await oauth.refreshIfNeeded(acc), null)
})

test('写回失败的说明:认得的原因换成句子,其余收进详细信息', async () => {
  const { syncLines } = await load('/src/lib/syncText.ts')
  const lines = syncLines({ waiting: 0, failed: [{ id: 1, reason: 'HTTP 400 tag 最短为两个字' }, { id: 2, reason: 'HTTP 400 subject is locked' }], conflicts: [] }, (id) => `n${id}`)
  assert.deepEqual(lines, [
    { err: true, text: '《n1》上传失败：标签至少需要两个字', detail: undefined },
    { err: true, text: '《n2》上传失败：Bangumi 未接受此更改', detail: 'HTTP 400 subject is locked' },
  ])
})

for (const side of ['local', 'remote']) {
  test(`一次处理全部需要选择的记录:${side === 'local' ? '全部保留本机' : '全部保留 Bangumi'}`, async () => {
    const ids = [1, 2, 3, 4, 5]
    const { bgm, e, rec } = await open({ local: { status: Object.fromEntries(ids.map((i) => [i, 'watching'])), watched: {}, rates: { 1: 9 }, memos: {} } })
    for (const id of ids) bgm.put('t', id, { type: 2, rate: id === 1 ? 8 : 0 })
    await e.sync()
    assert.equal(e.get().conflicts.length, 6, '五项状态,一项评分')
    e.resolveAll(side)
    await e.flush()
    assert.deepEqual(e.get().conflicts, [])
    assert.deepEqual(ids.map((i) => rec().status[i]), ids.map(() => (side === 'local' ? 'watching' : 'done')))
    assert.deepEqual(ids.map((i) => bgm.row('t', i).type), ids.map(() => (side === 'local' ? 3 : 2)))
    assert.deepEqual([rec().rates[1], bgm.row('t', 1).rate], side === 'local' ? [9, 9] : [8, 8])
  })
}

test('评价表单:bgm 上已有的标签可以超过 10 个,只改吐槽时不受上限限制', async () => {
  const { memoEdits } = await load('/src/lib/bgm.ts')
  const tags = Array.from({ length: 12 }, (_, i) => `标签${i}`)
  const form = { tags, comment: '', private: false }
  assert.deepEqual(memoEdits({ tags }, { ...form, comment: '好看' }), { patch: { comment: '好看' }, overTags: false })
  assert.equal(memoEdits({ tags }, { ...form, tags: tags.slice(1) }).overTags, true, '改过标签的仍按上限检查')
  assert.deepEqual(memoEdits({ tags }, form).patch, {})
})

test('已有收藏只用 PATCH；写前核对后远端删除也不会自动重建', async () => {
  const { bgm, e } = await open()
  bgm.put('t', 1, { rate: 6 })
  await e.sync()
  e.setRate(1, 8)
  const gate = hold(bgm, (r) => r.method === 'GET' && r.path.endsWith('/collections/1'))
  const writing = e.flush()
  await gate.arrived
  bgm.remove('t', 1)
  gate.release()
  await writing
  assert.equal(bgm.row('t', 1), undefined)
  assert.equal(bgm.count('POST', /./), 0)
  assert.equal(e.get().failed.length, 1)
  await e.sync(true)
  assert.equal(e.get().conflicts[0].remote, 0)
  e.resolveAll('remote')
  assert.equal(e.get().conflicts.length, 0)
})

test('新增收藏只有核对 Bangumi 动画类型和编号后才允许写回', async () => {
  for (const wrong of [{ id: 1, type: 1 }, { id: 2, type: 2 }]) {
    const { bgm, e } = await open()
    const original = bgm.v0.bind(bgm)
    bgm.v0 = (r, tag) => r.path === '/v0/subjects/1' ? Response.json(wrong) : original(r, tag)
    e.setStatus(1, 'wish')
    await e.flush()
    assert.equal(bgm.log.filter(isWrite).length, 0)
    assert.deepEqual(e.get().failed, [{ id: 1, reason: 'invalid-subject' }])
  }
})

test('章节重复、属于另一部或总进度变化时拒绝整次进度写入', async () => {
  for (const bad of ['duplicate', 'subject', 'progress']) {
    const { bgm, e } = await open()
    const eps = bgm.episodes.get(1)
    bgm.put('t', 1, { ep: 2 })
    await e.sync()
    if (bad === 'duplicate') eps[2].id = eps[1].id
    if (bad === 'subject') eps[3].subject_id = 2
    if (bad === 'progress') bgm.row('t', 1).marks.delete(1001)
    e.setWatched(1, 4)
    await e.flush()
    assert.equal(bgm.count('PATCH', /episodes/), 0)
    assert.equal(e.get().failed[0].reason, 'invalid-episodes')
  }
})

test('回退进度只取消正片，保留已标记的特别篇', async () => {
  const { bgm, e } = await open()
  const list = bgm.episodes.get(1)
  list[1].type = 1
  bgm.put('t', 1, { ep: 3 })
  await e.sync()
  e.setWatched(1, 1)
  await e.flush()
  assert.deepEqual([...bgm.row('t', 1).marks.keys()], [1002])
  e.setWatched(1, 0)
  await e.flush()
  assert.deepEqual([...bgm.row('t', 1).marks.keys()], [1002])
  assert.equal(e.get().failed[0].reason, 'invalid-episodes')
})

test('新建收藏后尚未再次拉取，远端删除与本机继续评分必须触发冲突', async () => {
  const { bgm, e, rec } = await open()
  e.setStatus(1, 'watching')
  await e.flush()
  assert.equal(bgm.row('t', 1).type, 3)
  bgm.remove('t', 1)
  e.setRate(1, 8)
  await e.flush()
  assert.equal(rec().rates[1], 8)
  assert.equal(e.get().conflicts[0]?.remote, 0)
  assert.equal(bgm.row('t', 1), undefined)
  e.resolveAll('local')
  await e.flush()
  assert.equal(bgm.row('t', 1).rate, 8)
})

test('远端删除未解决的评分冲突时，不清除本机的评分', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { rate: 6 })
  await e.sync()
  e.setRate(1, 8)
  bgm.put('t', 1, { rate: 9 })
  await e.flush()
  assert.equal(e.get().conflicts[0]?.field, 'rate')
  bgm.remove('t', 1)
  await e.sync(true)
  assert.equal(rec().rates[1], 8)
  assert.equal(e.get().conflicts.length, 1)
  assert.equal(e.get().conflicts[0].remote, 0)
})

test('同一部作品同时调整不同字段，上传前保留网站改动', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { rate: 6, ep: 3, comment: '初始' })
  await e.sync()
  bgm.put('t', 1, { ep: 1, comment: '网站已更新' })
  e.setRate(1, 8)
  await e.flush()
  assert.deepEqual([rec().watched[1], rec().memos[1].comment, bgm.row('t', 1).rate], [1, '网站已更新', 8])
  assert.equal(e.get().conflicts.length, 0)
  assert.deepEqual(bgm.log.filter(isWrite).map((r) => r.body), [{ rate: 8 }])
})

test('关闭启动同步后等待配置间隔，返回窗口受 5 分钟限制，断网重连和停止监听分别生效', async (t) => {
  const { e, store } = await open()
  const win = new EventTarget()
  const doc = new EventTarget()
  const old = [globalThis.window, globalThis.document]
  globalThis.window = win
  globalThis.document = doc
  doc.hidden = false
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() })
  let calls = 0
  const sync = e.sync.bind(e)
  let ongoing
  e.sync = (...args) => { calls++; return ongoing = sync(...args) }
  const settings = (patch) => store.update({ settings: { ...store.get().settings, ...patch } })
  settings({ syncStartup: false, syncInterval: 15, syncOnline: true, syncFocus: true })
  const stop = e.start()
  try {
    t.mock.timers.tick(4 * 60000)
    win.dispatchEvent(new Event('focus'))
    assert.equal(calls, 0)
    t.mock.timers.tick(60000)
    win.dispatchEvent(new Event('focus'))
    await ongoing
    assert.equal(calls, 1)
    t.mock.timers.tick(14 * 60000)
    assert.equal(calls, 1)
    t.mock.timers.tick(60000)
    await ongoing
    assert.equal(calls, 2)
    doc.hidden = true
    t.mock.timers.tick(16 * 60000)
    assert.equal(calls, 2)
    doc.hidden = false
    doc.dispatchEvent(new Event('visibilitychange'))
    await ongoing
    assert.equal(calls, 3)
    win.dispatchEvent(new Event('online'))
    await ongoing
    assert.equal(calls, 4)
    settings({ syncInterval: 0, syncOnline: false, syncFocus: false })
    t.mock.timers.tick(60 * 60000)
    win.dispatchEvent(new Event('online'))
    win.dispatchEvent(new Event('focus'))
    assert.equal(calls, 4)
    stop()
    settings({ syncInterval: 15, syncOnline: true, syncFocus: true })
    t.mock.timers.tick(60 * 60000)
    win.dispatchEvent(new Event('online'))
    assert.equal(calls, 4)
  } finally {
    stop()
    ;[globalThis.window, globalThis.document] = old
  }
})

test('从 Bangumi 读取搁置，编辑评分不重复发状态，恢复在看保留进度', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 4, ep: 4, rate: 8, tags: ['待续'], comment: '慢慢看' })
  await e.sync()
  assert.deepEqual(bgm.log.filter(isList).map(r => Number(r.query.get('type'))), [1, 2, 3, 4, 5])
  assert.deepEqual([rec().status[1], rec().watched[1], rec().rates[1]], ['hold', 4, 8])
  assert.equal(bgm.log.filter(isWrite).length, 0)
  e.setRate(1, 9)
  await e.flush()
  assert.deepEqual(bgm.log.filter(isWrite).map(r => r.body), [{ rate: 9 }])
  assert.equal(bgm.row('t', 1).type, 4)
  bgm.put('t', 1, { type: 3 })
  await e.sync()
  assert.deepEqual([rec().status[1], rec().watched[1], rec().rates[1], rec().memos[1].comment], ['watching', 4, 9, '慢慢看'])
  assert.deepEqual(bgm.timeline, [])
})

test('直接新建搁置用 POST，取消本机显示不删除远端，远端改成看过后可恢复', async () => {
  const { bgm, e, rec } = await open()
  await e.sync()
  e.setStatus(1, 'hold')
  await e.flush()
  assert.deepEqual(bgm.log.filter(isWrite).map(({ method, body }) => [method, body]), [['POST', { type: 4 }]])
  assert.equal(bgm.row('t', 1).type, 4)
  e.setStatus(1, null)
  await e.sync()
  assert.equal(rec().status[1], undefined)
  assert.ok(rec().cancelled[1])
  assert.equal(bgm.row('t', 1).type, 4)
  bgm.put('t', 1, { type: 2 })
  await e.sync()
  assert.equal(rec().cancelled[1].changed, true)
  assert.equal(await e.reviewCancellation(1, true), 'restored')
  assert.equal(rec().status[1], 'done')
  assert.equal(rec().cancelled[1], undefined)
  assert.equal(bgm.log.filter(isWrite).length, 1)
})

test('同一条目在本机搁置、远端抛弃时，等待选择后只提交选定状态', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, ep: 2 })
  await e.sync()
  e.setStatus(1, 'hold')
  bgm.put('t', 1, { type: 5, ep: 3 })
  await e.flush()
  assert.deepEqual(e.get().conflicts, [{ id: 1, field: 'type', base: 3, local: 4, remote: 5 }])
  assert.deepEqual([rec().status[1], rec().watched[1]], ['hold', 3])
  assert.deepEqual(bgm.timeline, [])
  e.resolveAll('local')
  await e.flush()
  assert.deepEqual(bgm.timeline, [{ id: 1, type: 4 }])
  assert.equal(bgm.row('t', 1).ep, 3)
  assert.equal(e.get().waiting, 0)
})

test('本机新增且尚未上传的收藏直接撤回，不产生待取消或退出提醒', async () => {
  const { bgm, e, rec } = await open()
  await e.sync()
  e.setStatus(1, 'wish')
  assert.equal(e.cancellationTarget(1), 'unsent')
  e.cancelCollection(1, '新作')
  await e.flush()
  assert.deepEqual([rec().status, rec().cancelled, e.get().waiting], [{}, {}, 0])
  assert.equal(bgm.log.filter(isWrite).length, 0)
})

test('网页返回仅核对指定作品，失败或仍有收藏时保留，确认已移除后再清理', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 2, ep: 4, rate: 7 })
  bgm.put('t', 2, { type: 1 })
  await e.sync()
  e.cancelCollection(1, '旧作')
  e.cancelCollection(2, '新作')
  const before = bgm.log.length
  assert.equal(await e.reviewCancellation(1), 'pending')
  assert.equal(bgm.log.length, before + 1)
  assert.equal(rec().cancelled[1].title, '旧作')
  bgm.offline = true
  assert.equal(await e.reviewCancellation(1, true), 'failed')
  assert.ok(rec().cancelled[1])
  bgm.offline = false
  bgm.remove('t', 1)
  assert.equal(await e.reviewCancellation(1, true), 'gone')
  assert.deepEqual([rec().status, Object.keys(rec().cancelled), rec().watched[1], rec().rates[1]], [{}, ['2'], 4, 7])
  await e.sync()
  assert.equal(bgm.row('t', 1), undefined)
  assert.equal(bgm.log.filter(isWrite).length, 0)
})

test('恢复网站最新状态时，进度随网站更新，两端都有修改的评分仍交给用户选择', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, rate: 7, ep: 2 })
  await e.sync()
  e.setRate(1, 8)
  e.cancelCollection(1)
  bgm.put('t', 1, { type: 4, rate: 9, ep: 4 })
  await e.sync()
  assert.deepEqual([rec().status[1], rec().cancelled[1].changed, rec().rates[1]], [undefined, true, 8])
  assert.equal(bgm.log.filter(isWrite).length, 0)
  assert.equal(await e.reviewCancellation(1, true), 'restored')
  assert.deepEqual([rec().status[1], rec().watched[1], rec().rates[1], rec().cancelled], ['hold', 4, 8, {}])
  assert.equal(e.get().conflicts[0].field, 'rate')
  assert.equal(bgm.row('t', 1).rate, 9)
})

test('单条核对期间重新收藏，过期响应不能覆盖新状态', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3 })
  await e.sync()
  e.cancelCollection(1)
  const gate = hold(bgm, req => req.path.endsWith('collections/1'))
  const checking = e.reviewCancellation(1, true)
  await gate.arrived
  e.setStatus(1, 'wish')
  gate.release()
  assert.equal(await checking, 'stale')
  assert.deepEqual([rec().status[1], rec().cancelled], ['wish', {}])
  await e.flush()
  assert.equal(bgm.row('t', 1).type, 1)
})

test('旧的看过记录不会因增量缓存而一直留在待取消列表', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 2, at: Date.now() - 10 * 24 * HOUR })
  await e.sync()
  e.setStatus(1, null)
  bgm.remove('t', 1)
  await e.sync()
  assert.deepEqual(rec().cancelled, {})
  assert.equal(bgm.count('GET', /collections\/1$/), 1)
})

test('网页返回核对独立于常规同步间隔，同一次返回只查一次，不打开未访问的条目', async () => {
  const { bgm, e, store, rec } = await open()
  for (const id of [1, 2]) bgm.put('t', id, { type: 3 })
  await e.sync()
  for (const id of [1, 2]) e.cancelCollection(id)
  store.update({ settings: { ...store.get().settings, syncStartup: false, syncFocus: false } })
  const old = [globalThis.window, globalThis.document]
  globalThis.window = new EventTarget()
  globalThis.document = new EventTarget()
  const stop = e.start()
  try {
    e.noteCancellationVisit(1)
    bgm.remove('t', 1)
    const gate = hold(bgm, r => r.path.endsWith('collections/1'))
    const done = new Promise(resolve => {
      const off = e.subscribe(() => {
        if (e.get().reviewing === undefined) { off(); resolve() }
      })
    })
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
    await gate.arrived
    gate.release()
    await done
    assert.deepEqual(Object.keys(rec().cancelled), ['2'])
    assert.equal(bgm.count('GET', /collections\/1$/), 1)
    assert.equal(bgm.count('GET', /collections\/2$/), 0)
    assert.equal(bgm.log.filter(isWrite).length, 0)
  } finally {
    stop()
    ;[globalThis.window, globalThis.document] = old
  }
})

test('网页核对未返回时，其他作品能上传，自动退出不等待这条只读查询', async () => {
  const { bgm, e } = await open()
  const { prepareExit } = await load('/src/lib/exit.ts')
  bgm.put('t', 1, { type: 1 })
  bgm.put('t', 2, { type: 3 })
  await e.sync()
  e.cancelCollection(1)
  const gate = hold(bgm, r => r.path.endsWith('collections/1'))
  const checking = e.reviewCancellation(1)
  await gate.arrived
  try {
    assert.equal(e.get().reviewing, 1)
    assert.equal(e.get().busy, false)
    e.setRate(2, 6)
    await e.flush()
    assert.equal(bgm.row('t', 2).rate, 6)
    assert.equal(await prepareExit(e, 'auto', 200), 'ready')
    assert.equal(e.get().reviewing, 1)
  } finally { gate.release() }
  assert.equal(await checking, 'pending')
})

test('慢速单条核对与手动同步重叠时，已确认的网页删除不会被旧响应恢复', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 2 })
  await e.sync()
  e.cancelCollection(1)
  const gate = hold(bgm, req => req.path.endsWith('collections/1'))
  const checking = e.reviewCancellation(1, true)
  await gate.arrived
  bgm.remove('t', 1)
  await e.sync(true)
  gate.release()
  assert.equal(await checking, 'stale')
  assert.deepEqual([rec().status, rec().cancelled], [{}, {}])
  assert.equal(bgm.log.filter(isWrite).length, 0)
})

test('网站已确认删除且本地还有修改，再取消本地状态无需加入待处理列表', async () => {
  const { bgm, e, rec } = await open()
  bgm.put('t', 1, { type: 3, rate: 4 })
  await e.sync()
  e.setRate(1, 7)
  bgm.remove('t', 1)
  await e.sync(true)
  assert.equal(e.get().conflicts[0].remote, 0)
  assert.equal(e.cancellationTarget(1), 'gone')
  e.cancelCollection(1)
  await e.sync(true)
  assert.deepEqual([rec().status, rec().cancelled, e.get().conflicts, rec().rates[1]], [{}, {}, [], 7])
  assert.equal(bgm.log.filter(isWrite).length, 0)
})
