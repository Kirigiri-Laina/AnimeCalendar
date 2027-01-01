import { test } from 'node:test'
import assert from 'node:assert/strict'
import { at, load } from './helper.mjs'

const { seasonMenu } = await load('/src/lib/seasonMenu.ts')
const { quarter, moveDay, periodFor } = await load('/src/lib/period.ts')
const { airDay, displayTz, zonedInstant } = await load('/src/lib/time.ts')
const { DEFAULT_SETTINGS } = await load('/src/lib/store.ts')
const { setLang } = await load('/src/lib/i18n.ts')

const values = (group) => group.options.map((option) => option.value)
const rows = (menu) => menu.groups.filter((group) => group.label)
const jan = (selected = '202701', index = [], archives = []) =>
  seasonMenu('202701', '202704', selected, index, archives)

test('换年时上一季立即列入历史，归档延迟、缺失或完成均不影响入口', () => {
  const menu = jan()
  assert.deepEqual(values(menu.groups[0]), ['202701', '202704'])
  assert.equal(menu.groups[1].label, '2026')
  assert.deepEqual(values(menu.groups[1]), ['202601', '202604', '202607', '202610'])
  assert.deepEqual(rows(menu).map((g) => g.label), Array.from({ length: 13 }, (_, i) => String(2026 - i)))
  assert.equal(menu.keys.length, 13 * 4 + 2)
  assert.equal(new Set(menu.keys).size, menu.keys.length)
  assert.equal(menu.keys.at(-1), '201401')
  for (const packs of [['202607'], ['202610', '202607'], ['202701', '202704', '202707']]) {
    assert.deepEqual(jan('202701', ['202610', '202801'], packs), menu)
  }
  for (const key of menu.keys) assert.deepEqual(jan(key), menu)
})

test('普通换季仅列入当年已结束的季度，不重复列出当季和下季', () => {
  const apr = seasonMenu('202704', '202707', '202701')
  assert.deepEqual(values(apr.groups[1]), ['202701'])
  assert.equal(apr.groups[2].label, '2026')
  const oct = seasonMenu('202710', '202801', '202710')
  assert.deepEqual(values(oct.groups[0]), ['202710', '202801'])
  assert.deepEqual(values(oct.groups[1]), ['202701', '202704', '202707'])
})

test('保留早期已有季度，空缺或远期季度只在浏览期间单列一行', () => {
  const open = (key) => jan(key, ['201310', '201301', '194304', '202710'], ['201310', '201204'])
  const baseline = open('202701')
  assert.deepEqual(rows(baseline).slice(-3).map(values), [['201301', '201310'], ['201204'], ['194304']])
  assert.deepEqual(open('201310'), baseline)
  for (const key of ['201304', '194301', '202710', '202801']) {
    const menu = open(key)
    assert.deepEqual(menu.keys, baseline.keys)
    assert.deepEqual(values(menu.groups[1]), [key])
    assert.equal(menu.groups[1].label, undefined)
    assert.match(menu.groups[1].options[0].label, /（浏览中）$/)
    assert.deepEqual(menu.groups.slice(2), rows(baseline))
    assert.equal(menu.groups.flatMap(values).filter((x) => x === key).length, 1)
  }
  assert.deepEqual(open('202610'), baseline)
})

test('当季和下季随所选时区的放送日切换，浏览其他日期不改变分界', () => {
  for (const tzMode of ['local', 'jst']) for (const lateNightCutoff of [0, 2, 4, 6]) {
    const settings = { ...DEFAULT_SETTINGS, tzMode, lateNightCutoff }
    const boundary = zonedInstant(2027, 1, 1, lateNightCutoff, displayTz(settings))
    if (tzMode === 'jst' && lateNightCutoff === 2) assert.equal(boundary, at('2026-12-31T17:00:00Z'))
    for (const view of ['day', 'week', 'month', 'season']) {
      const read = (now) => {
        const today = airDay(now, settings)
        return seasonMenu(periodFor(today, view, settings).season, quarter(moveDay(today, 'season', 1)), '202610')
      }
      const before = read(boundary - 1)
      assert.deepEqual(values(before.groups[0]), ['202610', '202701'])
      assert.deepEqual(values(before.groups[1]), ['202601', '202604', '202607'])
      assert.deepEqual(read(boundary), jan('202610'))
    }
  }
})

test('季度菜单的临时行和历史月份随语言切换', () => {
  try {
    for (const [lang, label] of [['zh-Hans', '浏览中'], ['zh-Hant', '瀏覽中'], ['ja', '表示中'], ['en', 'browsing']]) {
      setLang(lang)
      const { groups } = jan('202707')
      assert.ok(groups[1].options[0].label.includes(label))
      assert.equal(groups[2].options[3].label, lang === 'en' ? 'Oct' : '10月')
    }
  } finally {
    setLang('zh-Hans')
  }
})
