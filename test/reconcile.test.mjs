/** 「谁的记录新」的判断表:状态、进度、评分、标签、吐槽、私密六项逐行核对 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fresh } from './helper.mjs'
import { installBrowser } from './bgm-mock.mjs'

const MIN = 60_000
const NOW = Date.now()
const BASE = { type: 3, ep: 3, rate: 6, tags: ['旧'], comment: '旧', private: false }
/** 每项的 [基准, 本机改成, bgm 改成] */
const VALUES = { type: [3, 2, 5], ep: [3, 5, 4], rate: [6, 8, 9], tags: [['旧'], ['甲'], ['乙']], comment: ['旧', '甲', '乙'], private: [false, true, true] }
const STATUS = { 1: 'wish', 2: 'done', 3: 'watching', 4: 'hold', 5: 'dropped' }

async function setup() {
  installBrowser()
  const m = await fresh('/src/lib/reconcile.ts')
  const tracking = (row, edited) => {
    const memo = Object.fromEntries(Object.entries({ tags: row.tags, comment: row.comment, private: row.private }).filter(([, v]) => v && v.length !== 0))
    return {
      status: row.type ? { 1: STATUS[row.type] } : {}, watched: row.ep ? { 1: row.ep } : {}, rates: row.rate ? { 1: row.rate } : {},
      memos: Object.keys(memo).length ? { 1: memo } : {}, edited: edited ? { 1: edited } : {}, cancelled: {},
    }
  }
  /** 比一次。base = 上次一致的内容(null = 没有基准);at / epAt = bgm 上收藏、单集的时间 */
  const run = ({ base = BASE, local, remote, edited, at = 0, epAt = 0 }) => {
    const ledger = new m.Ledger('u')
    if (base) for (const f of m.FIELDS) ledger.agree(1, f, base[f])
    const out = m.reconcile(tracking(local, edited), { rows: { 1: { ...remote, at } }, partial: false }, ledger, { epAt: { 1: epAt }, gone: new Set() }, NOW)
    return { local: m.localRow(out.tracking, 1), push: out.pushes.get(1)?.patch ?? {}, asks: out.conflicts.map((c) => c.field), edited: out.tracking.edited[1], agreed: (f, v) => ledger.matches(1, f, v) }
  }
  return { ...m, run }
}
const fields = Object.keys(VALUES)

for (const f of fields) {
  const [, mine, theirs] = VALUES[f]
  test(`${f}:只有 bgm 改了 → 用 bgm 的,更新基准`, async () => {
    const { run } = await setup()
    const r = run({ local: BASE, remote: { ...BASE, [f]: theirs } })
    assert.deepEqual([r.local[f], r.push, r.asks, r.agreed(f, theirs)], [theirs, {}, [], true])
  })

  test(`${f}:只有本机改了 → 写回 bgm,确认之前不动基准`, async () => {
    const { run } = await setup()
    const r = run({ local: { ...BASE, [f]: mine }, remote: BASE, edited: { [f]: NOW } })
    assert.deepEqual([r.local[f], r.push, r.asks, r.agreed(f, BASE[f])], [mine, { [f]: mine }, [], true])
  })

  test(`${f}:两边改成一样 → 已一致,更新基准`, async () => {
    const { run } = await setup()
    const r = run({ local: { ...BASE, [f]: mine }, remote: { ...BASE, [f]: mine }, edited: { [f]: NOW } })
    assert.deepEqual([r.push, r.asks, r.agreed(f, mine), r.edited], [{}, [], true, undefined])
  })

  test(`${f}:没有基准,只有一边有内容 → 用那一边`, async () => {
    const { run } = await setup()
    const none = { type: 3, ep: 0, rate: 0, tags: [], comment: '', private: false }
    if (f === 'type') return // 状态缺一边 = 没收藏 / 新收藏,见同步测试
    const a = run({ base: null, local: none, remote: { ...none, [f]: theirs } })
    assert.deepEqual([a.local[f], a.push], [theirs, {}])
    const b = run({ base: null, local: { ...none, [f]: mine }, remote: none })
    assert.deepEqual([b.local[f], b.push], [mine, { [f]: mine }])
  })

  if (f === 'private') continue // 只有两个值,两边都改过必然相同;没有基准时的分歧见下
  test(`${f}:两边都改过且不同,bgm 时间更晚也需用户选择`, async () => {
    const { run } = await setup()
    const r = run({ local: { ...BASE, [f]: mine }, remote: { ...BASE, [f]: theirs }, edited: { [f]: NOW - 60 * MIN }, at: NOW, epAt: NOW })
    assert.deepEqual([r.local[f], r.push, r.asks], [mine, {}, [f]])
  })

  test(`${f}:两边都改过且不同,时间不确定也需用户选择`, async () => {
    const { run } = await setup()
    const want = [mine, {}, [f]]
    const both = { local: { ...BASE, [f]: mine }, remote: { ...BASE, [f]: theirs } }
    for (const when of [
      { edited: { [f]: NOW }, at: NOW - 60 * MIN, epAt: NOW - 60 * MIN }, // bgm 更早
      { edited: { [f]: NOW - 3 * MIN }, at: NOW, epAt: NOW }, // 差得太近,可能是时钟误差
      { at: NOW, epAt: NOW }, // 旧版数据,不知道本机什么时候改的
      { base: null, edited: { [f]: NOW }, at: NOW - 60 * MIN }, // 没有基准
    ]) {
      const r = run({ ...both, ...when })
      assert.deepEqual([r.local[f], r.push, r.asks], want)
    }
  })
}

test('private:没有基准，已有私密标记不能被静默公开', async () => {
  const { run } = await setup()
  const r = run({ base: null, local: { ...BASE, private: true }, remote: BASE })
  assert.deepEqual([r.local.private, r.push], [true, { private: true }])
  const q = run({ base: null, local: BASE, remote: { ...BASE, private: true }, edited: { private: NOW } })
  assert.deepEqual([q.local.private, q.push, q.asks], [false, {}, ['private']])
})

test('清除评分、清空吐槽也是一次修改', async () => {
  const { run } = await setup()
  const cleared = { ...BASE, rate: 0, comment: '' }
  assert.deepEqual(run({ local: cleared, remote: BASE, edited: { rate: NOW, comment: NOW } }).push, { rate: 0, comment: '' })
  const r = run({ local: BASE, remote: cleared })
  assert.deepEqual([r.local.rate, r.local.comment], [0, ''])
  assert.deepEqual(run({ local: cleared, remote: { ...BASE, rate: 9 }, edited: { rate: NOW, comment: NOW }, at: NOW - 60 * MIN }).asks, ['rate'])
})

test('bgm 的时间是本站自己写回刷新的,不算那边有新改动', async () => {
  const { Ledger, FIELDS, reconcile } = await setup()
  const ledger = new Ledger('u')
  for (const f of FIELDS) ledger.agree(1, f, BASE[f])
  ledger.wrote(1, NOW) // 刚写回过进度
  const t = { status: { 1: 'watching' }, watched: { 1: 3 }, rates: { 1: 8 }, memos: { 1: { tags: ['旧'], comment: '旧' } }, edited: { 1: { rate: NOW - 60 * MIN } }, cancelled: {} }
  const out = reconcile(t, { rows: { 1: { ...BASE, rate: 9, at: NOW + MIN } }, partial: false }, ledger, { epAt: {}, gone: new Set() }, NOW)
  assert.deepEqual(out.conflicts.map((c) => c.field), ['rate'])
})

test('标签合并后超过 10 个:交给用户,不悄悄丢掉', async () => {
  const { run } = await setup()
  const many = (p) => Array.from({ length: 7 }, (_, i) => `${p}${i}`)
  assert.deepEqual(run({ base: null, local: { ...BASE, tags: many('a') }, remote: { ...BASE, tags: many('b') } }).asks, ['tags'])
})

test('标签顺序不同不算不一致', async () => {
  const { run } = await setup()
  const r = run({ base: null, local: { ...BASE, tags: ['a', 'b'] }, remote: { ...BASE, tags: ['b', 'a'] } })
  assert.deepEqual([r.push, r.asks], [{}, []])
})

test('旧版只记有搁置基准，未标取消的条目恢复显示，不产生上传', async () => {
  const { run } = await setup()
  const row = { ...BASE, type: 4 }
  const r = run({ base: row, local: { ...row, type: 0 }, remote: row })
  assert.deepEqual([r.local, r.push, r.asks], [row, {}, []])
})

test('五种状态的任意单边切换都可合并，其他字段保持不变', async () => {
  const { run } = await setup()
  for (const from of Object.keys(STATUS).map(Number)) {
    for (const to of Object.keys(STATUS).map(Number)) {
      const base = { ...BASE, type: from }
      const next = { ...base, type: to }
      const a = run({ base, local: base, remote: next })
      assert.deepEqual([a.local, a.push, a.asks], [next, {}, []])
      const b = run({ base, local: next, remote: base, edited: { type: NOW } })
      assert.deepEqual([b.local, b.push, b.asks], [next, from === to ? {} : { type: to }, []])
    }
  }
})
