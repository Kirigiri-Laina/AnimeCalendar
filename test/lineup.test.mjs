import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { load } from './helper.mjs'

const { buildTimeline, watchingShows } = await load('/src/lib/timeline.ts')
const { airings } = await load('/src/lib/airings.ts')
const { buildIcs } = await load('/src/lib/ics.ts')
const { continuity, eventContinuity, eventMatches, premiereSeason } = await load('/src/lib/lineup.ts')
const { dateOnly, evidence, occurrencesBetween, totalEps, epTime } = await load('/src/lib/schedule.ts')
const { formatOf, jstDay, dayStart, readPlatform, releaseMode, inferredInterval } = await load('/src/lib/release.ts')
const { classifyCounts, periodStates, matchesBroadcast, toggleChoice, toggleStatus } = await load('/src/lib/filters.ts')
const { seasonStartOf } = await load('/src/lib/seasons.ts')
const { periodFor, quarterDay } = await load('/src/lib/period.ts')
const { quarterIndex, candidates, roster, seasonSlots } = await load('/src/lib/roster.ts')
const { DEFAULT_FILTERS, DEFAULT_SETTINGS, emptyTracking, sanitizePersisted } = await load('/src/lib/store.ts')
const { buildWeek } = await load('/src/lib/week.ts')
const { localLibrary } = await load('/src/lib/localStats.ts')
const { DAY_MS } = await load('/src/lib/time.ts')
const now = Date.parse('2026-12-26T07:51:07Z')
const settings = { ...DEFAULT_SETTINGS, tzMode: 'jst', lateNightCutoff: 0 }
const one = (extra = {}, id = 1) => ({ id, nameCn: '条目', nameJp: '作品', periodDays: 7, fromCalendar: false, sites: [], ...extra })
const build = (timeline) => buildTimeline({ seasons: [], timeline, packs: {} }, [], null,
  { byId: new Map(), subjects: {}, t: now }, { entries: {}, regions: {} }, now)
const all = build(JSON.parse(readFileSync(new URL('./fixtures/lineup.json', import.meta.url))))
const state = (s, key) => continuity(s, seasonStartOf(key))
const events = (s, from, after) => occurrencesBetween(s, dayStart(from), dayStart(after) - 1)
const weekly = (start, length, step = 7) => Array.from({ length }, (_, i) => jstDay(dayStart(start) + step * i * DAY_MS))

test('物语、茉莉花官吏传、魂环及跨年先行场只在下一季列为新番，12 月的放送仍可查', () => {
  for (const id of [567936, 590392, 699329, 718694]) {
    const s = all.get(id)
    assert.equal(state(s, '202610'), undefined, s.nameCn)
    assert.equal(state(s, '202701'), 'new', s.nameCn)
    assert.ok(events(s, '2026-12-01', '2027-01-01').length > 0, s.nameCn)
    assert.ok(events(s, '2027-01-01', '2027-04-01').length > 0, s.nameCn)
  }
  const track = { ...emptyTracking(), status: { 567936: 'watching' } }
  assert.equal(localLibrary(null, track, id => all.get(id)).items[0].date, '2026-12-31')
  const mine = watchingShows(all, track, [], {})
  const p = periodFor(quarterDay('202610'), 'season', settings)
  const personal = roster(mine, p, settings, now, true)
  assert.deepEqual(personal.main, [])
  assert.deepEqual(personal.groups.other.map(s => s.id), [567936])
  assert.deepEqual(roster(mine, p, settings, now, false).main, [])
})

test('魂环的先行七话只在日、周、月进入主表，个人季表以正式新番季为准', () => {
  const s = all.get(718694)
  const track = { ...emptyTracking(), status: { 718694: 'watching', 567936: 'wish' } }
  const mine = watchingShows(all, track, [], {})
  const index = quarterIndex(all.values())
  const dec = { y: 2026, mo: 12, d: 27 }
  for (const view of ['day', 'week', 'month', 'season']) {
    const p = periodFor(dec, view, settings)
    const result = roster([...mine, ...mine], p, settings, now, true, candidates(index, p))
    assert.deepEqual(result.main, view === 'season' ? [] : [s])
    assert.deepEqual(result.groups.other, view === 'season' ? [s] : [])
    assert.deepEqual(Object.values(result.groups).flat(), result.groups.other)
    assert.deepEqual(airings(mine, p.first, p.days, settings, now).map(a => [a.occ.ep, a.occ.epEnd]), [[1, 7]])
  }
  const jan = periodFor(quarterDay('202701'), 'season', settings)
  const next = roster(mine, jan, settings, now, true, candidates(index, jan))
  assert.deepEqual(next.main, [s])
  assert.deepEqual(Object.values(next.groups).flat(), [])
})

test('魂环按官网分开周日先行场与周五常规档，公开排期变化时不再补录', () => {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/lineup.json', import.meta.url)))[718694]
  const s = all.get(718694)
  for (let ep = 1; ep <= 7; ep++) assert.equal(epTime(s, ep), Date.parse('2026-12-27T09:00:00Z'))
  for (let ep = 8; ep <= 18; ep++) assert.equal(epTime(s, ep), Date.parse(raw.dates[ep - 1] + 'T14:30:00Z'))
  const grid = seasonSlots([s], settings, seasonStartOf('202701'))
  assert.deepEqual([...grid.keys()], [5])
  assert.equal(grid.get(5)[0].minutes, 23 * 60 + 30)
  const updated = (edits) => build({ 718694: { ...raw, ...edits } }).get(718694)
  const dates = [...raw.dates]
  dates[7] = '2027-01-10'
  assert.equal(updated({ dates }).airFix.anchorAt, undefined)
  const anchorAt = '2027-01-08T13:00:00Z'
  assert.equal(updated({ airFix: { anchorEp: 8, anchorAt } }).airFix.anchorAt, anchorAt)
  assert.equal(updated({ broadcastAt: Date.parse(anchorAt) }).broadcastAt, Date.parse(anchorAt))
  assert.equal(epTime(updated({ airFix: { epDates: { 8: anchorAt } } }), 8), Date.parse(anchorAt))
})

test('季初收尾和独立电视档归入其他在看，日期未知的新番仍能进入两张季表', () => {
  for (const [id, key] of [[517106, '202610'], [607929, '202701']]) {
    const s = all.get(id)
    const p = periodFor(quarterDay(key), 'season', settings)
    const mine = roster([s], p, settings, now, true)
    assert.deepEqual(mine.main, [])
    assert.deepEqual(mine.groups.other, [s])
    assert.deepEqual(mine.groups.off, [])
  }
  const pending = one({ lineupSeason: '202701' })
  const extra = one({ dates: ['2027-01-03'], epsTotal: 1, libraryOnly: true }, 2)
  const p = periodFor(quarterDay('202701'), 'season', settings)
  const result = roster([pending, extra], p, settings, now, true, [pending])
  assert.deepEqual(result.main, [pending])
  assert.deepEqual(result.groups.other, [extra])
  assert.deepEqual(roster([pending, extra], p, settings, now, true, []).main, [])
})

test('季表把所有未入选的在看合并为一组，日周月仍按时间区分四类', () => {
  const ended = one({ begin: dayStart('2025-03-01'), epsTotal: 1, periodDays: 0 }, 1)
  const future = one({ lineupSeason: '202704' }, 2)
  const unknown = one({ libraryOnly: true }, 3)
  const paused = one({ airFix: { interruptions: [{ kind: 'paused', from: '2026-08-01T00:00:00Z' }] } }, 4)
  const shows = [ended, future, unknown, paused]
  for (const view of ['season', 'month', 'week', 'day']) {
    const p = periodFor({ y: 2026, mo: 12, d: 15 }, view, settings)
    const mine = roster([...shows, unknown], p, settings, now, true, shows)
    assert.deepEqual(mine.main, [])
    assert.deepEqual(mine.groups, view === 'season'
      ? { other: shows, off: [], ended: [], future: [], unknown: [] }
      : { other: [], off: [paused], ended: [ended], future: [future], unknown: [unknown] })
    assert.deepEqual(Object.values(roster(shows, p, settings, now, false).groups).flat(), [])
  }
})

test('旧新番表和同日首播放送相符时，MyGO 与芙莉莲按主体排期归季，保留三话及四话连播', () => {
  for (const [id, prev, next, count] of [[428735, '202304', '202307', 3], [400602, '202307', '202310', 4]]) {
    const s = all.get(id)
    assert.equal(state(s, prev), undefined)
    assert.equal(state(s, next), 'new')
    assert.equal(releaseMode(s), 'multiple')
    const preview = occurrencesBetween(s, seasonStartOf(prev), seasonStartOf(next) - 1)
    assert.deepEqual(preview.map(o => [o.ep, o.epEnd]), [[1, count]])
    assert.equal(state({ ...s, lineupSeason: undefined }, prev), 'new')
  }
  assert.equal(state(all.get(400602), '202401'), 'carry')
})

test('月更参考本季及相邻正片，不受较早的先行档干扰，也不推算缺失的月更日期', () => {
  const s = all.get(234349)
  assert.equal(state(s, '201710'), undefined)
  assert.equal(state(s, '201801'), 'new')
  for (const key of ['201804', '201807', '201810']) assert.equal(state(s, key), 'carry')
  assert.equal(state(s, '201901'), undefined)
  assert.deepEqual(events(s, '2017-12-01', '2018-04-01').map(o => jstDay(o.t)),
    ['2017-12-31', '2018-02-01', '2018-03-01'])
  const isolated = one({ dates: ['2017-08-05', '2017-09-05', '2017-10-05', '2018-01-03', '2018-02-03'] })
  assert.equal(state(isolated, '201801'), undefined)
})

test('季初仅剩一两话不重复入季，按日期仍能看到收尾', () => {
  for (const id of [517106, 541285, 638497, 662006]) {
    const s = all.get(id)
    assert.equal(state(s, '202607'), 'new', s.nameCn)
    assert.equal(state(s, '202610'), undefined, s.nameCn)
    const tail = events(s, '2026-10-01', '2027-01-01')
    assert.ok(tail.length === 1 || tail.length === 2, s.nameCn)
    assert.equal(eventContinuity(s, tail[0]), undefined)
    assert.ok(eventMatches(s, tail[0], DEFAULT_FILTERS.cont))
    assert.equal(eventMatches(s, tail[0], ['carry']), false)
  }
})

test('一次性按实际公开日归属，同日 12 话合并，分阶段的 JOJO 按条目分别判定', () => {
  const batch = all.get(661692), first = all.get(551918), next = all.get(639938)
  assert.equal(formatOf(batch), 'web')
  assert.equal(releaseMode(batch), 'once')
  assert.deepEqual(events(batch, '2026-10-01', '2027-04-01').map(o => [o.ep, o.epEnd, jstDay(o.t)]), [[1, 12, '2026-11-26']])
  assert.equal(state(batch, '202701'), undefined)
  assert.equal(releaseMode(first), 'once')
  assert.equal(formatOf(first), 'web')
  assert.equal(state(first, '202601'), 'new')
  assert.equal(state(first, '202604'), undefined)
  assert.equal(jstDay(epTime(first, 1)), '2026-03-19')
  assert.equal(state(next, '202607'), undefined)
  assert.equal(state(next, '202610'), 'new')
  assert.equal(releaseMode(next), 'multiple')
  assert.equal(jstDay(epTime(next, 1)), '2026-09-25')
  assert.equal(events(next, '2026-09-01', '2027-01-01').length, 11)
})

test('巧虎缺季可以按两端集序补齐，标为预计，不能用旧排期无限外推', () => {
  const s = all.get(212153)
  assert.equal(state(s, '202604'), 'long')
  assert.equal(state(s, '202610'), 'long')
  assert.equal(state(s, '202701'), undefined)
  const spring = events(s, '2026-04-01', '2026-07-01')
  assert.equal(spring.length, 13)
  assert.ok(spring.every(o => evidence(s, o.ep) === 'estimated'))
  assert.deepEqual(events(s, '2027-01-01', '2027-04-01'), [])
})

test('相距数年的复播放送不能把无脑魔女的 15 话串成 177 话，独立电视档保留在日历中', () => {
  for (const id of [358769, 448623]) {
    const s = all.get(id)
    assert.equal(totalEps(s), 15)
    assert.equal(events(s, '2023-01-01', '2027-01-01').reduce((n, o) => n + o.epEnd - o.ep + 1, 0), 15)
    assert.equal(state(s, '202610'), undefined)
  }
  const tv = all.get(607929)
  assert.equal(state(tv, '202701'), undefined)
  assert.ok(events(tv, '2027-01-01', '2027-02-01').every(o => o.broadcast))
  assert.equal(eventContinuity(tv, events(tv, '2027-01-01', '2027-02-01')[0]), undefined)
})

test('首话单独错年需要多份证据，保留原数组，不让年末先行提早满足一年门槛', () => {
  const s = all.get(616378)
  assert.equal(jstDay(epTime(s, 1)), '2026-04-12')
  assert.equal(state(s, '202604'), 'new')
  assert.equal(state(s, '202610'), 'carry')
  const raw = { ...s, dates: ['2025-04-12', '2026-04-19', '2026-05-03'] }
  assert.equal(build({ 1: raw }).get(1).dates[0], raw.dates[0])
  const late = one({ dates: weekly('2025-12-22', 54), periodKnown: true })
  assert.equal(state(late, '202601'), 'new')
  assert.equal(state(late, '202610'), 'carry')
})

test('长期按当时活跃月份或已排正片判断，不能用未来总话数或一年前的零星记录倒推', () => {
  const months = ['2025-01-03', '2025-02-03', '2025-03-03', '2025-04-03', '2025-05-03', '2025-06-03',
    '2025-07-03', '2025-08-03', '2025-09-03', '2026-02-03']
  assert.equal(state(one({ dates: months }), '202601'), 'long')
  const sparse = one({ dates: [months[0], months[1], ...weekly('2026-02-03', 5), ...weekly('2027-01-01', 63)], epsTotal: 70 })
  assert.equal(state(sparse, '202601'), 'carry')
  const notYet = one({ dates: weekly('2025-03-31', 52), epsTotal: 52 })
  assert.equal(state(notYet, '202601'), 'carry')
  const missing = one({ dates: [months[0], months[1], ...Array(50).fill(null), '2026-02-07'] })
  assert.equal(state(missing, '202601'), undefined)
  assert.equal(state(one({ dates: months, airFix: { makeup: [10] } }), '202601'), undefined)
  assert.equal(state(one({ dates: months.slice(0, 2), airFix: { longSince: '202601', continuing: ['202601'] } }), '202601'), 'long')
})

test('明确长期依据优先于篇幅和时长，不覆盖首播季，也不生成额外季度', () => {
  const s = one({ dates: weekly('2026-02-01', 35), epsTotal: 35,
    airFix: { longSince: '202607', source: 'https://example.org/announcement' } })
  assert.equal(state(s, '202601'), 'new')
  assert.equal(state(s, '202604'), 'carry')
  assert.equal(state(s, '202607'), 'long')
  assert.equal(state(s, '202610'), undefined)
  assert.equal(state({ ...s, airFix: { longSince: '202601' } }, '202601'), 'new')
})

test('持续连载满一年后区分开放式与有限篇幅，推算截止日不充当完结日', () => {
  const s = one({ dates: weekly('2025-01-20', 65), projectionEnd: dayStart('2026-03-31') })
  assert.equal(state(s, '202510'), 'carry')
  assert.equal(state(s, '202601'), 'long')
  for (const plan of [{ epsTotal: 65 }, { airFix: { eps: 65 } }, { end: dayStart('2026-04-13') }]) {
    const bounded = { ...s, ...plan }
    assert.equal(state(bounded, '202601'), 'carry')
    const last = events(bounded, '2026-01-01', '2026-04-01').at(-1)
    assert.equal(eventContinuity(bounded, last), 'carry')
  }
  // 新的正片记录推翻过时的完结日或过小的总话数。
  assert.equal(state({ ...s, end: dayStart('2025-08-01') }, '202601'), 'long')
  assert.equal(state({ ...s, epsTotal: 26 }, '202601'), 'long')
})

test('已知篇幅须超过两周年，不能用季度结束日或后续集数提前达标', () => {
  const dates = [...weekly('2024-03-12', 104), '2026-03-12']
  const bounded = one({ dates, epsTotal: dates.length })
  assert.equal(state(bounded, '202601'), 'carry')
  const later = one({ dates: [...dates, '2026-03-13'], epsTotal: dates.length + 1 })
  assert.equal(state(later, '202601'), 'long')
  assert.equal(state(later, '202504'), 'carry')
  assert.equal(state(later, '202604'), undefined)
  const sparse = one({ dates: ['2024-03-12', '2024-03-19', ...weekly('2026-03-01', 5)], epsTotal: 7 })
  assert.equal(state(sparse, '202601'), 'carry')
})

test('14 天的推断边界、低频放送、日历孤立记录和明确续播各用自己的证据', () => {
  assert.equal(state(one({ dates: weekly('2026-12-18', 12) }), '202701'), 'new')
  assert.equal(state(one({ dates: weekly('2026-12-17', 12) }), '202610'), 'new')
  assert.equal(state(one({ dates: weekly('2026-12-27', 12, 1) }), '202610'), 'new')
  assert.equal(state(one({ dates: ['2026-12-30'], epsTotal: 1 }), '202610'), 'new')
  assert.equal(state(one({ dates: ['2026-12-30'] }), '202610'), undefined)
  assert.equal(state(one({ dates: ['2026-10-05', '2026-11-05', '2027-01-05'] }), '202701'), undefined)
  for (const days of [14, 28, 31]) {
    const s = one({ periodDays: days, periodKnown: true, dates: ['2026-10-05', '2026-11-05', ...weekly('2027-01-05', 2, days)] })
    assert.equal(state(s, '202701'), 'carry')
  }
  assert.equal(state(all.get(547832), '202601'), 'carry')
  const slow = one({ periodDays: 45, periodKnown: true, dates: ['2026-10-01', '2027-01-01', '2027-02-15'] })
  assert.equal(state(slow, '202701'), undefined)
  assert.equal(state({ ...slow, airFix: { continuing: ['202701'] } }, '202701'), 'carry')
  assert.equal(state({ ...slow, airFix: { lineupSeason: '202701' } }, '202701'), 'new')
})

test('跨年周逐场判断，同一条目总数只计一次，筛选后的周表不显示另一季的放送', () => {
  const show = one({ dates: [...weekly('2026-11-02', 9), ...weekly('2027-01-02', 6)] })
  const p = periodFor(quarterDay('202701'), 'week', settings)
  const states = periodStates([show], p, settings, now)
  assert.deepEqual([...states.get(show.id)], ['new', 'carry'])
  assert.deepEqual(classifyCounts([show, show], states).cont, { new: 1, carry: 1, long: 0 })
  for (const [k, target] of [['new', '2026-12-28'], ['carry', '2027-01-02']]) {
    const rows = buildWeek({ shows: [show], tracking: emptyTracking(), settings, now, weekOffset: 1, continuityFilter: [k] }).rows
    assert.deepEqual(rows.flatMap(row => [...row.cells.values()].flat().map(c => jstDay(c.occ.t))), [target])
  }
})

test('季表不受时区和深夜截止影响，多来源重叠不重复，孤立日期只排入日历', () => {
  const a = all.get(567936)
  const b = one({ dates: ['2027-01-03'] }, 2)
  const index = quarterIndex([a, a, b])
  for (const tzMode of ['jst', 'local']) for (const lateNightCutoff of [0, 2, 6]) {
    const prefs = { ...settings, tzMode, lateNightCutoff }
    const p = periodFor(quarterDay('202701'), 'season', prefs)
    assert.deepEqual(roster(candidates(index, p), p, prefs, now, false).main.map(s => s.id), [a.id])
    assert.equal(airings([b], p.first, p.days, prefs, now).length, 1)
  }
})

test('发布日期未知、周期缺失、已知整批和多日分批不得互相替代', () => {
  assert.equal(releaseMode(one({ dates: ['2026-12-01'], epsTotal: 12 })), undefined)
  assert.equal(releaseMode(one({ dates: ['2026-12-01'] })), undefined)
  assert.equal(releaseMode(one({ platform: 'movie' })), undefined)
  assert.equal(releaseMode(one({ periodDays: 0, dates: ['2026-12-01', '2026-12-03'] })), 'multiple')
  assert.equal(releaseMode(one({ periodKnown: true, epsTotal: 3, dates: Array(3).fill('2026-12-01') })), 'once')
  assert.equal(releaseMode(one({ singleDay: true, airFix: { anchorAt: '2026-12-03T02:00:00Z', anchorEp: 3 } })), 'multiple')
  assert.equal(inferredInterval(['2026-12-01', '2026-12-08', null, '2026-12-22']), 7)
  assert.equal(inferredInterval(['2026-12-01', '2026-12-08', '2026-12-19']), undefined)
  const map = build({ 1: one({ begin: dayStart('2026-12-12'), epsTotal: 12 }), 2: one({ begin: dayStart('2026-01-06'), firstAirDate: '2027-01-06', periodKnown: true }) })
  assert.equal(events(map.get(1), '2026-12-01', '2027-04-01').length, 1)
  assert.equal(premiereSeason(map.get(2)), undefined)
  assert.equal(events(map.get(2), '2026-01-01', '2027-04-01').length, 1)
})

test('仅有日期的正片以全天事件导出，只有两端周期和集序相符的缺集才能补上', () => {
  const a = one({ dates: ['2026-12-01', null, '2026-12-15'], periodKnown: true })
  const b = one({ dates: ['2026-12-01', null, '2026-12-16'], periodKnown: true })
  assert.equal(evidence(a, 2), 'estimated')
  assert.equal(dateOnly(a, 2), '2026-12-08')
  assert.equal(epTime(b, 2), null)
  const ics = buildIcs([a], { ...emptyTracking(), status: { 1: 'watching' } }, dayStart('2026-11-01'))
  assert.match(ics, /DTSTART;VALUE=DATE:20261208/)
  assert.doesNotMatch(ics, /DURATION:/)
})

test('作品类型使用平台、发行类型、结构化标签的优先级，未知不等于其他', () => {
  for (const [raw, kind] of [[0, 'other'], [1, 'tv'], [2, 'ova'], [3, 'movie'], [5, 'web'], [2006, 'comic'],
    ['动态漫画', 'comic'], ['WEB', 'web'], ['TV', 'tv'], ['剧场版', 'movie'], ['OVA', 'ova'], ['其他', 'other']])
    assert.equal(readPlatform(raw), kind)
  for (const raw of ['网络电影', 4, -1, null]) assert.equal(readPlatform(raw), undefined)
  assert.equal(formatOf(one({ platform: 'web', bdType: 'tv', taggedFormat: 'ova' })), 'web')
  assert.equal(formatOf(one({ bdType: 'ova', taggedFormat: 'movie' })), 'ova')
  assert.equal(formatOf(one({ taggedFormat: 'comic' })), 'comic')
  assert.equal(formatOf(one()), undefined)
  const fallback = build({ 66: { nameJp: '原名', platform: 'movie', firstAirDate: '2027-01-09' } }).get(66)
  assert.equal(fallback.nameCn, '原名')
  assert.equal(state(fallback, '202701'), 'new')
  assert.equal(dateOnly(fallback, 1), '2027-01-09')
})

test('收藏、连载、作品类型、放送方式、产地、来源、题材按组求交，同组多选求并', () => {
  const s = one({ platform: 'web', epsTotal: 1, sourceType: '游戏', tags: ['历史', '奇幻'] })
  const t = { ...emptyTracking(), status: { 1: 'hold' } }
  const match = (filters, show = s) => matchesBroadcast(show, { ...DEFAULT_FILTERS, ...filters }, t, new Set(['new']), true)
  assert.ok(match({ status: ['hold', 'wish'], formats: ['tv', 'web'], modes: ['once'], cont: ['new', 'long'],
    reg: ['jp'], src: ['漫画', '游戏'], tag: ['科幻', '历史'] }))
  for (const filters of [{ status: 'none' }, { status: ['wish', 'watching'] }, { formats: ['other'] }, { modes: ['multiple'] },
    { cont: ['carry'] }, { reg: ['cn'] }, { src: ['漫画'] }, { tag: ['推理'] }]) assert.equal(match(filters), false)
  assert.ok(match({ status: 'none' }, one({}, 2)))
  assert.equal(match({ formats: ['other'] }, one()), false)
  assert.equal(match({ modes: ['multiple'] }, one()), false)
  assert.deepEqual(toggleChoice(DEFAULT_FILTERS.formats, 'tv', DEFAULT_FILTERS.formats), ['tv'])
  assert.deepEqual(toggleChoice(['tv'], 'web', DEFAULT_FILTERS.formats), ['tv', 'web'])
  assert.deepEqual(toggleChoice(['tv'], 'tv', DEFAULT_FILTERS.formats), DEFAULT_FILTERS.formats)
  assert.equal(toggleStatus('all', 'none'), 'none')
  assert.deepEqual(toggleStatus('hold', 'none'), ['hold', 'none'])
  assert.equal(toggleStatus(['hold', 'none'], 'hold'), 'none')
  assert.equal(toggleStatus('none', 'none'), 'all')
})

test('兼容旧版单选，去掉无效值，关闭记忆后恢复所有筛选', () => {
  const old = { status: 'hold', src: '漫画', tag: '历史' }
  assert.deepEqual(sanitizePersisted({ filters: old }).filters, { ...DEFAULT_FILTERS, status: 'hold', src: ['漫画'], tag: ['历史'] })
  const next = { formats: ['comic', 'unsupported', 'comic'], modes: ['once'], cont: ['new', 'long'], status: ['hold', 'bad', 'none'] }
  assert.deepEqual(sanitizePersisted({ filters: next }).filters, { ...DEFAULT_FILTERS, ...next, formats: ['comic'], status: ['hold', 'none'] })
  assert.deepEqual(sanitizePersisted({ settings: { rememberFilters: false }, filters: next }).filters, DEFAULT_FILTERS)
})

test('旧快照只标记抓取季和星期时，实时补来的题材和来源不能把孤立日期变成季度新番', () => {
  const entry = { nameJp: '原名', airWeekdayJst: 1, lineupSeason: '202610', firstAirDate: '2026-10-05' }
  const calendar = one({ ...entry, tags: ['历史'], sourceType: '原创动画', fromCalendar: true })
  const data = buildTimeline({ seasons: [], timeline: {}, packs: {} }, [calendar], null,
    { byId: new Map(), subjects: {}, supplement: { 1: entry }, t: now }, { entries: {}, regions: {} }, now)
  assert.equal(premiereSeason(data.get(1)), undefined)
  assert.equal(events(data.get(1), '2026-10-01', '2027-01-01').length, 1)
})
