import type { Show } from '../types'
import { isUnrestricted, matchesValue, type Selection } from './selection'
import { dayStart, jstDay, releaseMode } from './release'
import { epTime, evidence, occurrencesBetween, totalEps, type Occurrence } from './schedule'
import { seasonStartOf } from './seasons'
import { DAY_MS } from './time'

export type Continuity = 'new' | 'carry' | 'long'

const EDGE = 14 * DAY_MS
const JST = 9 * 3600_000
const seasonKey = (start: number) => jstDay(start).slice(0, 7).replace('-', '')

export function eventQuarter(at: number) {
  const date = new Date(at + JST)
  return Date.UTC(date.getUTCFullYear(), Math.floor(date.getUTCMonth() / 3) * 3, 1) - JST
}
function after(start: number) {
  const date = new Date(start + JST)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 3, 1) - JST
}

const premieres = new WeakMap<Show, number | undefined>()
const decisions = new WeakMap<Show, Map<number, Continuity | undefined>>()
interface RunHistory {
  sustainedAt: number // 足以按持续连载判断本季是否在播
  longAt: number // 足以将已入选的续播作品标为长期
}
const longHistory = new WeakMap<Show, RunHistory>()

/** 按首次公开的日本日历日归季。用户的时区与凌晨截止设置仅改变日历上的位置。 */
export function premiereTime(show: Show): number | undefined {
  const first = epTime(show, 1) ?? (show.firstAirDate ? dayStart(show.firstAirDate) : show.begin)
  return first != null && Number.isFinite(first) ? first : undefined
}

function original(show: Show, start: number, end: number) {
  return occurrencesBetween(show, start, end - 1).filter((o) => !o.broadcast && !show.airFix?.makeup?.includes(o.ep))
}

const days = (events: Occurrence[]) => new Set(events.map((o) => jstDay(o.t))).size

/** 用本季相邻两话和前后至少一话核对月更。首话先行或后续改档不影响已经记录的月份。 */
function observedMonthly(show: Show, run: Occurrence[]) {
  if (show.periodKnown || !show.dates || run.length < 2) return false
  const dates = show.dates
  const monthly = (ep: number) => {
    const a = dates[ep - 1], b = dates[ep]
    if (!a || !b || show.airFix?.makeup?.some((n) => n === ep || n === ep + 1)) return false
    const interval = (dayStart(b) - dayStart(a)) / DAY_MS
    return interval >= 28 && interval <= 31
  }
  return run.some(({ ep }, i) => i > 0 && run[i - 1].epEnd === ep - 1 &&
    monthly(ep - 1) && (monthly(ep - 2) || monthly(ep)))
}

function primary(show: Show): number | undefined {
  const hint = show.airFix?.lineupSeason ?? show.lineupSeason
  const announced = hint ? seasonStartOf(hint) : undefined
  const first = premiereTime(show)
  if (first === undefined) return show.scheduleConflict && !show.airFix?.lineupSeason ? undefined : announced
  const start = eventQuarter(first)
  const end = after(start)
  const mode = releaseMode(show)
  if (show.scheduleConflict && !show.airFix?.lineupSeason) return
  if (mode === 'once') return start
  if (show.airFix?.lineupSeason) return announced
  // 逐集校正可能是较早的先行场。首播表和正片表明确指向下季时，不受 14 天推断窗口限制。
  const regular = show.begin != null && eventQuarter(show.begin) === end
  const listed = show.dates?.[0] ?? show.firstAirDate
  const official = regular && (announced === end || listed && eventQuarter(dayStart(listed)) === end)
  if (first >= end - EDGE || official) {
    const preview = original(show, start, end)
    const body = original(show, end, after(end))
    const firstFew = preview.length > 0 && preview.every((o) => o.epEnd <= 2)
    const bodyDays = days(body)
    // 有新番表且仅一个先行日时允许整批先行。无此依据时，仅前一两话能跨过季末边界。
    if (announced === end && (firstFew || days(preview) === 1 && bodyDays >= 3)) return end
    if (firstFew && mode === 'multiple' && body.length > preview.length &&
        (bodyDays >= 3 || bodyDays >= 2 &&
          (show.periodDays >= 14 && show.periodDays <= 31 || observedMonthly(show, body)))) return end
  }
  if (announced === start) return start
  // 单独一条正片记录可能来自补录。只有明确周期、校正档或第二个放送日才能证明连载。
  if (mode === 'multiple' && (show.periodKnown || show.airFix?.anchorAt ||
      days(original(show, start, after(end))) >= 2)) return start
  return undefined
}

export function premiereSeason(show: Show): number | undefined {
  if (!premieres.has(show)) premieres.set(show, primary(show))
  return premieres.get(show)
}

/** 只把有效总话数或完结日当作有限篇幅的线索。最新抓取日和推算截止日都不算完结日。 */
function longThreshold(show: Show, first: number, overTwo: number, entries: { at: number }[]) {
  if (totalEps(show)) return overTwo
  const end = show.end
  if (!end || end < first) return first
  // 如果旧完结日之后仍有正片，从新的记录起才认定旧日期失效。给深夜记日留一天余量。
  const resumed = entries.find(({ at }) => at > end + DAY_MS)
  return resumed ? Math.min(overTwo, resumed.at) : overTwo
}

/** 逐季累计实际记录。总话数可以提示作品篇幅，不能用来证明历史季度已播了多少话。 */
function runHistory(show: Show, first: number): RunHistory {
  const cached = longHistory.get(show)
  if (cached) return cached
  const date = new Date(first + JST)
  const anniversary = (years: number) =>
    Date.UTC(date.getUTCFullYear() + years, date.getUTCMonth(), date.getUTCDate()) - JST
  const year = anniversary(1)
  let sustainedAt = Infinity
  const months = new Set<string>(), quarters = new Set<number>()
  const dated = show.dates ?? []
  const entries: { at: number; ep: number }[] = []
  const makeup = new Set(show.airFix?.makeup)
  for (let i = 0; i < dated.length; i++) {
    if (dated[i] && !show.airFix?.epDates?.[i + 1] && !makeup.has(i + 1))
      entries.push({ at: dayStart(dated[i]!), ep: i + 1 })
  }
  for (const [ep, d] of Object.entries(show.airFix?.epDates ?? {}))
    if (!makeup.has(+ep)) entries.push({ at: Date.parse(d), ep: +ep })
  entries.sort((a, b) => a.at - b.at)
  let count = 0
  for (const { at } of entries) {
    if (!Number.isFinite(at) || at < first - 2 * DAY_MS) continue
    months.add(jstDay(at).slice(0, 7))
    quarters.add(eventQuarter(at))
    count++
    if (months.size >= 9 || count >= 50 && quarters.size >= 2) {
      sustainedAt = Math.max(year, at)
      break
    }
  }
  // 明确的常规档有首尾或在播依据时，认可经周期验证的历史跨度。
  if (!Number.isFinite(sustainedAt) && show.periodKnown && show.periodDays > 0 && show.periodDays <= 31) {
    const run = original(show, first, year + DAY_MS)
    const active = new Set(run.map((o) => jstDay(o.t).slice(0, 7)))
    const supported = show.fromCalendar || show.end && show.end >= year || entries.some(({ at, ep }) =>
      at >= year && Math.abs(at - first - (ep - 1) * show.periodDays * DAY_MS) <= DAY_MS * 2)
    if (active.size >= 9 && supported) sustainedAt = year
  }
  // 按日本日期计算，有限篇幅作品在两周年次日起才可能转为长期。归类变化不影响原有入季条件。
  const longAt = Math.max(sustainedAt, longThreshold(show, first, anniversary(2) + DAY_MS, entries))
  const history = { sustainedAt, longAt }
  longHistory.set(show, history)
  return history
}

function decide(show: Show, start: number): Continuity | undefined {
  const owner = premiereSeason(show)
  if (owner === undefined || start < owner) return
  if (start === owner) return 'new'
  if (releaseMode(show) === 'once') return
  const end = after(start)
  const run = original(show, start, end)
  // 季前先行不使周年提前。另有明确首播资料时，以较晚的常规开播日为准。
  const first = Math.max(premiereTime(show) ?? owner, owner)
  const declared = show.airFix?.continuing?.includes(seasonKey(start))
  if (!run.length && !declared) return
  const last = run.at(-1)
  const total = totalEps(show)
  const finished = last && (total && last.epEnd === total || show.end && show.end < start + EDGE)
  if (!declared && finished && last!.t < start + EDGE &&
      run.reduce((sum, o) => sum + o.epEnd - o.ep + 1, 0) <= 2) return
  // 明确的长期依据从指定季度生效，仍须满足本季在播条件，且不覆盖首播季和季初收尾规则。
  const longSince = show.airFix?.longSince
  if (longSince && start >= seasonStartOf(longSince)) return 'long'
  // 用本季最后场次核对周年，避免把季中完结的作品提前算满一年或两年。
  const through = last?.t ?? end - 1
  const { sustainedAt, longAt } = runHistory(show, first)
  const category = longAt <= through ? 'long' : 'carry'
  if (declared) return category
  if (!last) return
  const distinct = days(run)
  if (sustainedAt <= through) {
    const positive = run.some((o) => evidence(show, o.ep) !== 'estimated')
    // 跨越缺口的有效记录和有效期内的连续推算均可作为在播依据。
    if (positive || distinct >= 2 && show.periodKnown && (show.fromCalendar || show.end ||
        show.dates?.some((date) => date && dayStart(date) >= start - 35 * DAY_MS))) return category
    return
  }
  if (distinct >= 2 && observedMonthly(show, run)) return 'carry'
  if (show.periodDays >= 14) {
    if (show.periodDays > 31) return
    const consistent = run.some((o, i) => i > 0 && Math.abs(o.t - run[i - 1].t - show.periodDays * DAY_MS) < 2 * DAY_MS)
    return consistent ? 'carry' : undefined
  }
  if (distinct >= 4 || distinct >= 2 && last.t >= start + 21 * DAY_MS &&
      (show.periodKnown || run.some((o, i) => i && Math.abs(o.t - run[i - 1].t - show.periodDays * DAY_MS) <= DAY_MS))) return 'carry'
  return undefined
}

/** 返回空值表示不属于该季阵容。日期视图保留这些场次，季视图只收三类有依据的作品。 */
export function continuity(show: Show, start: number): Continuity | undefined {
  let cache = decisions.get(show)
  if (!cache) decisions.set(show, cache = new Map())
  if (!cache.has(start)) cache.set(start, decide(show, start))
  return cache.get(start)
}

export function eventContinuity(show: Show, event: Occurrence) {
  return event.broadcast ? undefined : continuity(show, eventQuarter(event.t))
}

export type ContinuityFilter = Selection<Continuity>

export function eventMatches(show: Show, event: Occurrence, selected?: ContinuityFilter) {
  return !selected || isUnrestricted(selected) || matchesValue(selected, eventContinuity(show, event))
}
