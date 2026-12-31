import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load } from './helper.mjs'

const { cycleChoice, choiceState, isUnrestricted, unrestricted, visibleChoices, sourceKey } = await load('/src/lib/selection.ts')
const { classifyCounts, filterCount, matchesBroadcast, periodStates } = await load('/src/lib/filters.ts')
const { DEFAULT_SETTINGS, DEFAULT_FILTERS, emptyTracking, sanitizePersisted, MODE_KEYS, FORMAT_KEYS } = await load('/src/lib/store.ts')
const { splitLocal } = await load('/src/lib/persistence.ts')
const { setLang, sourceName, t } = await load('/src/lib/i18n.ts')
const { parseScore, readScoreRange, SCORE_PRESETS, FULL_SCORE_RANGE } = await load('/src/lib/score.ts')
const { periodFor } = await load('/src/lib/period.ts')
const { airings } = await load('/src/lib/airings.ts')
const { buildWeek } = await load('/src/lib/week.ts')
const { eventMatches, eventContinuity } = await load('/src/lib/lineup.ts')

const select = (include, exclude = []) => ({ include, exclude })
const exclude = (...values) => select([], values)
const read = filters => sanitizePersisted({ filters }).filters
const tracking = emptyTracking()
const match = (s, f, states) => matchesBroadcast(s, { ...DEFAULT_FILTERS, ...f }, tracking, states)
const complete = { id: 1, nameJp: 'A', nameCn: 'A', platform: 'tv', periodDays: 7, periodKnown: true,
  sourceType: '小说改编动画', tags: ['恋爱', '喜剧', '后宫'] }
const unknown = { id: 2, periodDays: 7, region: 'unknown' }
const keys = { cont: ['new', 'carry', 'long'], formats: FORMAT_KEYS, modes: MODE_KEYS, reg: ['jp', 'cn', 'other'],
  src: ['漫画改编动画', '小说改编动画'], tag: ['恋爱', '喜剧'] }

test('六组逐项循环，手动选满和排除全部均是独立状态，最后一项清空才恢复全部', () => {
  for (const [name, values] of Object.entries(keys)) {
    let group = DEFAULT_FILTERS[name]
    for (const expected of ['include', 'exclude', 'neutral']) {
      for (const k of values) {
        group = cycleChoice(group, k)
        assert.equal(choiceState(group, k), expected)
        assert.ok(group.include.every(v => !group.exclude.includes(v)))
      }
      const prefs = { ...DEFAULT_FILTERS, [name]: group }
      assert.equal(isUnrestricted(group), expected === 'neutral')
      assert.equal(filterCount(prefs), expected === 'neutral' ? 0 : 1)
      assert.equal(match(unknown, prefs), expected !== 'include')
      assert.equal(match(complete, prefs, new Set(['new'])), expected !== 'exclude')
      assert.deepEqual(read(prefs), prefs)
    }
  }
  assert.equal(filterCount({ ...DEFAULT_FILTERS, reg: exclude('cn'), repMin: 7, tag: select(['恋爱'], ['后宫']) }), 3)
})

test('选中项同组取并集，题材命中排除项即隐藏，资料缺失时允许单纯排除', () => {
  const f = { tag: select(['恋爱', '奇幻'], ['后宫', '恐怖']), formats: select(['tv', 'web'], ['ova']) }
  assert.equal(match(complete, f), false)
  assert.equal(match({ ...complete, tags: ['恋爱', '冒险'] }, f), true)
  assert.equal(match({ ...complete, tags: ['奇幻', '恐怖'] }, f), false)
  assert.equal(match({ ...complete, platform: 'movie', tags: ['恋爱'] }, f), false)
  assert.equal(match(unknown, { src: exclude('原创动画'), tag: exclude('后宫'), cont: exclude('long') }), true)
  assert.equal(match(unknown, { reg: select(['jp']) }), false)
  assert.equal(match(unknown, { reg: exclude('jp', 'cn', 'other') }), true)
  assert.equal(match(complete, { reg: exclude('jp', 'cn', 'other') }), false)
})

test('旧版全选数组迁移为不限，部分正选维持原意，含未知产地的全部组合保持等价', () => {
  assert.deepEqual(read({ cont: keys.cont, formats: FORMAT_KEYS, modes: MODE_KEYS, reg: [...keys.reg, 'unknown'] }), DEFAULT_FILTERS)
  assert.deepEqual(read({ cont: ['new', 'carry'] }).cont, select(['new', 'carry']))
  assert.deepEqual(read({ reg: ['unknown'] }).reg, exclude(...keys.reg))
  const regions = [...keys.reg, 'unknown']
  for (let mask = 1; mask < 16; mask++) {
    const old = regions.filter((_, i) => mask & (1 << i))
    const f = read({ reg: old })
    assert.deepEqual(read(f), f)
    for (const v of regions) assert.equal(match({ region: v === 'jp' ? undefined : v }, f), old.includes(v))
  }
  assert.deepEqual(read({ modes: { include: ['once', 'bad'], exclude: ['once', 'once'] } }).modes, exclude('once'))
})

test('来源按原有类别显示简称，轻小说与小说共享按钮和计数，衍生与改编仍能分别选择', () => {
  const raw = ['原创动画', '轻小说改编动画', '小说改编动画', '漫画改编动画', '游戏改编动画', '游戏衍生动画']
  for (const alias of ['小说', '小说改', '轻小说', '轻小说改编动画', '輕小說改編動畫', '轻小说 改编动画']) {
    assert.equal(sourceKey(alias), '小说改编动画')
  }
  assert.deepEqual(read({ src: ['小说改编动画', '轻小说改编动画'] }).src, select(['小说改编动画']))
  assert.deepEqual(read({ src: select(['小说改编动画'], ['轻小说改编动画']) }).src, exclude('小说改编动画'))
  assert.equal(sourceKey('吉祥物形象 衍生动画'), sourceKey('吉祥物形象衍生动画'))
  const shows = raw.map((sourceType, id) => ({ id, sourceType }))
  const counts = classifyCounts(shows, new Map()).src
  assert.equal(counts.size, 5)
  assert.equal(counts.get('小说改编动画'), 2)
  setLang('zh-Hans')
  assert.deepEqual([...counts.keys()].map(sourceName), ['原创', '小说改', '漫画改', '游戏改', '游戏衍生'])
  for (const src of ['小说改编动画', '轻小说改编动画']) {
    const prefs = read({src})
    assert.deepEqual(shows.filter(s => match(s, prefs)).map(s => s.id), [1,2])
    assert.deepEqual(shows.filter(s => match(s, { src: exclude(sourceKey(src)) })).map(s => s.id), [0,3,4,5])
  }
  for (const lang of ['zh-Hans', 'zh-Hant', 'en', 'ja']) {
    setLang(lang)
    assert.notEqual(t('使用说明筛选'), '使用说明筛选')
    assert.equal(sourceName(sourceKey(raw[1])), sourceName(sourceKey(raw[2])))
  }
  setLang('zh-Hans')
})

test('评分预设按 0.5 递减，手填接受其他小数、全角数字和小数逗号，拒绝越界与非数值', () => {
  assert.deepEqual(SCORE_PRESETS.map(n => n.toFixed(1)), ['9.0','8.5','8.0','7.5','7.0','6.5','6.0','5.5','5.0'])
  for (const [text, n] of [['0', 0], ['10.0', 10], [' 7.25 ', 7.25], ['６．８', 6.8], ['9,4', 9.4], ['.8', 0.8]]) {
    assert.equal(parseScore(text), n)
  }
  for (const text of ['-1', '-0.5', '10.1', '11', '3..5', '', ' ', '1e1', 'Infinity', 'NaN', '0xa', '七']) {
    assert.equal(parseScore(text), undefined)
  }
})

test('评分区间包含两端，允许单点，只有不限保留未评分项目，评分人数参与加权', () => {
  const f = { repMin: 6.25, repMax: 7.75 }
  for (const score of [6.25, 7, 7.75]) assert.ok(match({ score }, f))
  for (const score of [6.24, 7.76, undefined]) assert.ok(!match({ score }, f))
  assert.ok(match(unknown, FULL_SCORE_RANGE))
  assert.ok(!match(unknown, { repMax: 8 }))
  assert.ok(!match(unknown, { repMin: 5 }))
  assert.ok(match({ score: 8.5, ratingTotal: 50 }, { repMin: 7.5, repMax: 7.5 }))
  assert.ok(!match({ score: 8.5 }, { repMin: 7.5, repMax: 7.5 }))
  assert.ok(match({ score: 10 }, { repMin: 10 }))
  assert.ok(match({ score: 0 }, { repMax: 0 }))
  assert.ok(!match({ ...complete, score: 7 }, { ...f, tag: exclude('喜剧') }))
})

test('旧评分下限保留，越界和倒置偏好安全回退，两端合计一个筛选条件', () => {
  assert.deepEqual(read({ repMin: 6.5 }), { ...DEFAULT_FILTERS, repMin: 6.5, repMax: 10 })
  assert.deepEqual(readScoreRange(8, 7), FULL_SCORE_RANGE)
  assert.deepEqual(readScoreRange(-1, 11), FULL_SCORE_RANGE)
  assert.deepEqual(readScoreRange(NaN, Infinity), FULL_SCORE_RANGE)
  for (const repMin of [0, 1.2, ...SCORE_PRESETS, 10]) {
    for (const repMax of [0, 1.2, ...SCORE_PRESETS, 10]) {
      const f = read({ repMin, repMax })
      if (repMin > repMax) assert.deepEqual(f, DEFAULT_FILTERS)
      else {
        assert.deepEqual([f.repMin, f.repMax], [repMin, repMax])
        assert.equal(filterCount(f), repMin === 0 && repMax === 10 ? 0 : 1)
        assert.deepEqual(read(f), f)
      }
    }
  }
})

test('翻到没有匹配的日期仍保留动态选择，关闭记忆后两种状态都不落盘', () => {
  const tag = select(['恋爱'], ['奇幻', '后宫'])
  assert.deepEqual(visibleChoices(new Map([['冒险', 9], ['奇幻', 1]]), tag, 1), [['冒险', 9], ['恋爱', 0], ['奇幻', 1], ['后宫', 0]])
  const src = exclude('漫画改编动画')
  assert.deepEqual(visibleChoices(new Map(), src), [['漫画改编动画', 0]])
  for (const rememberFilters of [true, false]) {
    const filters = { ...DEFAULT_FILTERS, repMin: 5.6, repMax: 8.1, tag, src, reg: select(keys.reg), cont: exclude('long') }
    const stored = JSON.parse(splitLocal(JSON.stringify({ settings: {rememberFilters}, filters })).shared)
    assert.deepEqual(stored.filters, rememberFilters ? filters : DEFAULT_FILTERS)
    assert.deepEqual(sanitizePersisted(stored).filters, stored.filters)
  }
})

const now = Date.parse('2026-12-31T08:00:00Z')
const settings = { ...DEFAULT_SETTINGS, tzMode: 'jst', lateNightCutoff: 2 }
const day = { y: 2026, mo: 12, d: 31 }
const premieres = [
  { ...complete, id: 567936, nameCn: '业物语 火怜逢我', begin: Date.parse('2026-12-31T12:00:00Z'), epsTotal: 12 },
  { ...complete, id: 663525, nameCn: '离巢的魔王城', begin: Date.parse('2027-01-04T14:30:00Z'),
    lineupSeason: '202701', dates: ['2027-01-04', '2027-01-11', '2027-01-18'], epsTotal: 12,
    airFix: { epDates: { 1: '2026-12-31T14:30:00Z', 2: '2027-01-07T14:30:00Z', 3: '2027-01-14T14:30:00Z' } } },
]
test('12 月 31 日排除长期放送保留物语和离巢的魔王城，手动全选已知分类不含先行场', () => {
  for (const view of ['day', 'week', 'month']) {
    const p = periodFor(day, view, settings)
    const states = periodStates(premieres, p, settings, now)
    const list = airings(premieres, p.first, p.days, settings, now)
    assert.deepEqual(list.map(a => a.show.id), [567936, 663525])
    for (const { show, occ } of list) {
      assert.equal(eventContinuity(show, occ), undefined)
      for (const [cont, expected] of [[unrestricted(), true], [exclude('long'), true], [select(['new', 'carry']), false],
        [select(keys.cont), false], [exclude(...keys.cont), true]]) {
        assert.equal(match(show, { cont, reg: select(['jp']), formats: select(['tv','web']) }, states.get(show.id)), expected)
        assert.equal(eventMatches(show, occ, cont), expected)
      }
    }
  }
})

test('同一作品跨年周含先行与常规场，排除新番仍保留未分类场，正选新番只留常规场', () => {
  const show = { ...premieres[1], airFix: { epDates: { 1: '2026-12-31T14:30:00Z', 2: '2027-01-02T14:30:00Z' } } }
  const states = periodStates([show], periodFor(day, 'week', settings), settings, now)
  assert.deepEqual([...states.get(show.id)], [undefined, 'new'])
  assert.deepEqual(classifyCounts([show], states).cont, { new: 1, carry: 0, long: 0 })
  for (const [cont, expected] of [[exclude('new'), [1]], [select(['new']), [2]], [exclude('long'), [1,2]], [select(['carry']), []]]) {
    assert.equal(match(show, {cont}, states.get(show.id)), expected.length > 0)
    const week = buildWeek({ shows: [show], tracking, settings, now, weekOffset: 0, continuityFilter: cont })
    assert.deepEqual(week.rows.flatMap(r => [...r.cells.values()].flat().map(c => c.occ.ep)), expected)
  }
})
