/** 统计页的口径和取数 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { at, fresh, load } from './helper.mjs'
import { MockBgm, installBrowser } from './bgm-mock.mjs'

const item = (p) => ({ id: 1, type: 2, rate: 0, ep: 0, at: '', name: '', nameCn: '', date: null, eps: 0, score: 0, total: 0, image: '', tags: [], ...p })
const DAY = 86400_000

test('中位数、平均滞后、冷门指数', async () => {
  installBrowser()
  const { computeStats, median } = await fresh('/src/lib/stats.ts')
  assert.deepEqual([median([]), median([3]), median([110, 10])], [null, 3, 60])
  const s = computeStats([
    item({ id: 1, date: '2026-10-01', at: '2026-10-01', total: 10 }),
    item({ id: 2, date: '2026-10-01', at: '2026-10-11', total: 110 }),
    item({ id: 3, type: 3, ep: 0, total: 1 }),
  ])
  assert.equal(s.catchup.avgLagDays, 5, '开播当天看完的也算')
  assert.deepEqual([s.obscure.medianTotal, s.obscure.list.map((x) => x.id)], [60, [1, 2]], '一集没看的不算看过')
})

test('观看节奏:数字只算图上这一年;只有相邻两话才算间隔', async () => {
  installBrowser()
  const { computeRhythm } = await fresh('/src/lib/rhythm.ts')
  const now = at('2026-12-24T12:00:00Z')
  const ev = (daysAgo, ep, id = 1) => ({ id: daysAgo, at: now - daysAgo * DAY, kind: 'progress', ep, subject: { id, name: 'a', nameCn: 'a' } })
  const r = computeRhythm([ev(395, 1), ev(10, 1), ev(8, 2), ev(4, 3), ev(3, 12)], now)
  assert.deepEqual([r.total, r.activeDays, r.days.reduce((a, d) => a + d.n, 0)], [4, 4, 4])
  assert.equal(r.medianGapH, 72, '2 天和 4 天;从第 3 集补到第 12 集不算')
})

test('时间胶囊:整页都不是动画时接着往前翻,游标到头才算完', async () => {
  installBrowser()
  const { fetchCapsule } = await fresh('/src/lib/bgm.ts')
  const book = (id) => ({ id, cat: 3, type: 6, createdAt: 1, memo: { subject: [{ subject: { id, type: 1, name: 'book' } }] } })
  const anime = (id) => ({ id, cat: 3, type: 6, createdAt: 1, memo: { subject: [{ subject: { id, type: 2, name: 'anime' } }] } })
  const pages = { '': [book(50), book(41)], 41: [anime(40), book(30)], 30: [] }
  globalThis.fetch = async (url) => Response.json(pages[new URL(url, 'http://x').searchParams.get('until') ?? ''])
  const first = await fetchCapsule('u')
  assert.deepEqual([first.events.map((e) => e.subject.id), first.lastId], [[40], 30])
  assert.equal((await fetchCapsule('u', 30)).lastId, null)
})

test('统计收藏:手动刷新以后,先前那次晚到的结果不写缓存;写回成功的改动补进缓存', async () => {
  const ls = installBrowser()
  const bgm = new MockBgm().addUser('t', 'u').install()
  const m = await fresh('/src/lib/bgm.ts')
  const acc = { token: 't', username: 'u', nickname: 'u' }
  bgm.put('t', 1, { type: 2, rate: 5 })
  let open
  bgm.gate = () => ((bgm.gate = null), new Promise((r) => (open = r)))
  const old = m.pullLibrary(acc)
  while (!open) await new Promise((r) => setTimeout(r, 2))
  bgm.put('t', 1, { rate: 9 })
  assert.equal((await m.pullLibrary(acc, true)).items[0].rate, 9)
  open()
  await assert.rejects(old)
  const cached = () => JSON.parse(ls.getItem('btt:cache:bgm:lib2:u')).v.items[0]
  assert.equal(cached().rate, 9)
  m.confirmPushed('u', 1, { rate: 7, ep: 3 })
  assert.deepEqual([cached().rate, cached().ep], [7, 3])
})

test('观看习惯:读完一年多的时间线;接口一次最多给 20 条,多要会被拒绝', async () => {
  installBrowser()
  const { fetchAllTimeline } = await fresh('/src/lib/bgm.ts')
  const rows = Array.from({ length: 45 }, (_, i) => ({ id: 1000 - i, cat: 4, type: 2, createdAt: Date.now() / 1000 - i * 3600, memo: { progress: { single: { subject: { id: 1, type: 2, name: 'a' }, episode: { sort: 45 - i } } } } }))
  globalThis.fetch = async (url) => {
    const q = new URL(url, 'http://x').searchParams
    if (+q.get('limit') > 20) return Response.json({ code: 'REQUEST_VALIDATION_ERROR' }, { status: 400 })
    return Response.json(rows.filter((r) => r.id < (+q.get('until') || Infinity)).slice(0, +q.get('limit')))
  }
  assert.equal((await fetchAllTimeline('u')).length, 45)
})

test('未激活账号不显示私人数据；已激活账号离线时仍可统计，忽略旧日志', async () => {
  const ls = installBrowser()
  const { default: StatsPage } = await fresh('/src/components/StatsPage.tsx')
  const { emptyTracking } = await load('/src/lib/store.ts')
  const { writeCache } = await load('/src/lib/api.ts')
  ls.setItem('btt:log', JSON.stringify([{ subject: { id: 2, nameCn: '历史番' } }]))
  writeCache('bgm:lib2:test', { items: [item({ type: 3, rate: 6 })], fetchedAt: 123, partial: false })
  const tracking = { ...emptyTracking(), owner: 'test', status: { 1: 'watching', 2: 'done' }, rates: { 1: 9 } }
  const render = (account) => renderToStaticMarkup(h(StatsPage, {
    account, tracking, seasonList: [], friends: [], lookup: () => undefined, onClose() {},
  }))
  assert.match(render(null), /登录 Bangumi/)
  assert.doesNotMatch(render(null), /历史番|演示数据|共 2 部/)
  for (const account of [{ username: 'test', invalid: true }, { username: 'test', token: '' }]) {
    const html = render(account)
    assert.match(html, /登录后同步/)
    assert.match(html, /共 2 部/)
    assert.doesNotMatch(html, /历史番|演示数据/)
  }
})

test('离线统计优先反映待提交状态、清空评分和新收藏，保留搁置的资料', async () => {
  const { localLibrary } = await load('/src/lib/localStats.ts')
  const { emptyTracking } = await load('/src/lib/store.ts')
  const lib = { items: [item({ id: 1, type: 1, rate: 6 }), item({ id: 2, type: 4 })], fetchedAt: 123, partial: false }
  const tracking = { ...emptyTracking(), status: { 1: 'watching', 2: 'hold', 3: 'done' }, watched: { 1: 5, 2: 3 }, rates: { 3: 10 } }
  const out = localLibrary(lib, tracking, () => ({ nameCn: '离线新增' }))
  assert.deepEqual(out.items.map(({ type, rate, ep }) => [type, rate, ep]), [[3, 0, 5], [4, 0, 3], [2, 10, 0]])
  assert.equal(out.items[2].nameCn, '离线新增')
  assert.equal(lib.items[0].rate, 6)
})

test('收藏汇总、两季对比及图例均按 Bangumi 顺序，搁置单独统计且不影响完成率', async () => {
  installBrowser()
  const { default: StatsPage } = await fresh('/src/components/StatsPage.tsx')
  const { emptyTracking, sanitizePersisted } = await load('/src/lib/store.ts')
  const { computeStats, TYPE_LABEL, TYPE_ORDER } = await load('/src/lib/stats.ts')
  const { STATUS_TO_TYPE, TYPE_TO_STATUS } = await load('/src/lib/collection.ts')
  const { writeCache } = await load('/src/lib/api.ts')
  const expected = ['想看', '看过', '在看', '搁置', '抛弃']
  assert.deepEqual(TYPE_ORDER, [1, 2, 3, 4, 5])
  assert.deepEqual(TYPE_ORDER.map((n) => TYPE_LABEL[n]), expected)
  const status = { 1: 'wish', 2: 'done', 3: 'watching', 4: 'hold', 5: 'dropped' }
  assert.deepEqual(TYPE_TO_STATUS, status)
  assert.deepEqual(Object.values(status).map((s) => STATUS_TO_TYPE[s]), TYPE_ORDER)
  assert.deepEqual(sanitizePersisted({ tracking: { status: { ...status, 6: 'invalid', 7: 'constructor' } } }).tracking.status, status)
  const items = TYPE_ORDER.map((n) => item({ id: n, type: n, date: '2026-10-03', ep: n === 4 ? 4 : 0 }))
  const st = computeStats(items)
  assert.deepEqual([st.total, st.counts[4], st.bySeason['202610'].counts[4], st.epsWatched, st.drops.n, st.finishRate], [5, 1, 1, 4, 1, 0.5])
  writeCache('bgm:lib2:test', { items, fetchedAt: 123, partial: false })
  const render = (statuses) => renderToStaticMarkup(h(StatsPage, {
    account: { username: 'test', token: '' }, tracking: { ...emptyTracking(), owner: 'test', status: statuses },
    seasonList: [], friends: [], lookup: () => undefined, onClose() {},
  }))
  const html = render(status)
  assert.deepEqual([...html.matchAll(/class="st-chip"[^>]*>(.*?)<b>/g)].map((m) => m[1]), expected)
  assert.deepEqual([...html.matchAll(/class="kv"><span>(.*?)<\/span>/g)].map((m) => m[1]).slice(0, 12), [...expected, '完成率', ...expected, '完成率'])
  const legend = html.split('class="st-legend">')[1].split('</div>')[0]
  assert.deepEqual([...legend.matchAll(/<\/i>(.+?)<\/span>/g)].map((m) => m[1]), expected)
  assert.match(render({ 3: 'watching' }), /搁置<b>0<\/b>/)
})

test('离线新收藏只有时刻也能按日本放送日归季。已有 Bangumi 日期时优先用原值', async () => {
  const { localLibrary } = await load('/src/lib/localStats.ts')
  const { emptyTracking } = await load('/src/lib/store.ts')
  const { computeStats } = await load('/src/lib/stats.ts')
  const tracking = { ...emptyTracking(), status: { 1: 'hold', 2: 'hold', 3: 'hold', 4: 'hold' } }
  const items = [item({ id: 1, date: '2026-12-31' }), item({ id: 2, date: null })]
  const lib = { items, partial: false, fetchedAt: 1 }
  const lookup = (id) => id === 4 ? undefined : {
    id, nameCn: '离线作品', begin: at(id === 3 ? '2027-01-01T01:00:00+09:00' : '2027-01-09T01:23:00+09:00'), periodDays: 7,
  }
  const out = localLibrary(lib, tracking, lookup)
  assert.deepEqual(out.items.map((it) => it.date), ['2026-12-31', '2027-01-08', '2026-12-31', null])
  assert.equal(lib.items[1].date, null)
  const stats = computeStats(out.items)
  assert.deepEqual([stats.counts[4], stats.bySeason['202610'].counts[4], stats.bySeason['202701'].counts[4]], [4, 2, 1])
})
