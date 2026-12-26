import type { Settings, Show, Tracking, View, WatchStatus } from '../types'
import { airings, firstAirDay } from './airings'
import { continuity } from './lineup'
import { moveDay, quarter, quarterDay, type Period } from './period'
import { interruption } from './recorded'
import { hasEnded, hasTime, nextEpisode, totalEps } from './schedule'
import { seasonStartOf } from './seasons'
import { DAY_MS, currentSeason, dayNumber, slotFor } from './time'

type QuarterIndex = Map<string, Show[]>

/** 按可能覆盖的季度建立粗索引。季表再核对季度归属，日、周、月再核对放送事件。 */
export function quarterIndex(shows: Iterable<Show>): QuarterIndex {
  const index: QuarterIndex = new Map()
  for (const show of shows) {
    const dates = show.dates ?? []
    const fixed = show.airFix
    // 集序与放送顺序可以不同，例如两段同时更新。区间须覆盖中间所有有效记录。
    let earliest: string | undefined
    let latestDate: string | undefined
    for (const d of dates) {
      if (!d) continue
      if (!earliest || d < earliest) earliest = d
      if (!latestDate || d > latestDate) latestDate = d
    }
    const points = [show.begin, show.end, show.broadcastAt, show.projectionEnd, show.lineupSeason && seasonStartOf(show.lineupSeason),
      fixed?.lineupSeason && seasonStartOf(fixed.lineupSeason), ...(fixed?.continuing ?? []).map(seasonStartOf),
      ...[earliest, latestDate, show.firstAirDate, fixed?.advanceAt,
        fixed?.anchorAt, ...(fixed?.interruptions ?? []).map((p) => p.resume), fixed?.broadcast?.start, fixed?.broadcast?.through, ...Object.values(fixed?.epDates ?? {})].map((date) => date ? Date.parse(date) : NaN)]
      .filter((x): x is number => typeof x === 'number' && Number.isFinite(x))
    if (!points.length) continue
    const start = Math.min(...points)
    const total = fixed?.eps ?? show.epsTotal
    // 末段可能因休播或换档延至下一季。宁可扩大候选范围，也不能在分季时丢掉末段。
    const latest = Math.max(...points)
    const shifted = fixed?.interruptions?.some((p) => p.resume) || fixed?.anchorAt
    const left = shifted ? total ?? 13 : Math.max(0, (total ?? 0) - dates.length)
    const end = Math.max(latest + left * show.periodDays * DAY_MS,
      (show.begin ?? start) + (total ?? 0) * show.periodDays * DAY_MS,
      fixed?.broadcast ? Date.parse(fixed.broadcast.start) + 90 * DAY_MS : start)
    let key = currentSeason(start - 3 * DAY_MS).yyyymm
    const last = currentSeason(end + 3 * DAY_MS).yyyymm
    for (let i = 0; key <= last && i < 1000; i++) {
      const list = index.get(key) ?? []
      list.push(show)
      index.set(key, list)
      key = quarter(moveDay(quarterDay(key), 'season', 1))
    }
  }
  return index
}

export function candidates(index: QuarterIndex, period: Period): Show[] {
  const a = quarter(period.first)
  const b = quarter(moveDay(period.after, 'day', -1))
  const first = index.get(a) ?? []
  return a === b ? first : [...new Set([...first, ...(index.get(b) ?? [])])]
}

export type Group = 'other' | 'off' | 'ended' | 'future' | 'unknown'
export type Groups = Record<Group, Show[]>
export type Counts = Record<WatchStatus | 'all', number>

export function statusCounts(shows: Show[], tracking: Tracking): Counts {
  const counts = { all: 0, wish: 0, done: 0, watching: 0, hold: 0, dropped: 0 }
  for (const id of new Set(shows.map((s) => s.id))) {
    const state = tracking.status[id]
    counts.all++
    if (state) counts[state]++
  }
  return counts
}

export function offGroup(s: Show, period: Period, settings: Settings): Exclude<Group, 'other'> {
  const first = firstAirDay(s, settings)
  if (first && dayNumber(first) >= dayNumber(period.after)) return 'future'
  if (!first && s.lineupSeason && s.lineupSeason > quarter(moveDay(period.after, 'day', -1))) return 'future'
  if (interruption(s, period.lo, period.hi)) return 'off'
  if (hasEnded(s, period.lo)) return 'ended'
  if (s.libraryOnly || !hasTime(s)) return 'unknown'
  if (nextEpisode(s, period.hi) || s.end && s.end >= period.lo) return 'off'
  return 'unknown'
}

/** 在看总数等于主表与各补充清单之和。连播、同周多次放送按条目只计一次。 */
export function roster(shows: Show[], period: Period, settings: Settings, now: number, personal: boolean,
                       seasonPool?: Show[]) {
  const unique = [...new Map(shows.map((s) => [s.id, s])).values()]
  const main: Show[] = []
  const groups: Groups = { other: [], off: [], ended: [], future: [], unknown: [] }
  if (period.view === 'season') {
    const start = seasonStartOf(period.season)
    // 两张季表共用未筛选的公开阵容。个人库补充的首播日期和集数不改变归季。
    const lineup = new Set((seasonPool ?? unique)
      .filter((s) => !s.libraryOnly && continuity(s, start) !== undefined).map((s) => s.id))
    for (const s of unique) {
      if (lineup.has(s.id)) main.push(s)
      else if (personal) groups.other.push(s)
    }
    return { main, groups }
  }
  const scheduled = new Set(airings(unique, period.first, period.days, settings, now).map((a) => a.show.id))
  for (const s of unique) {
    if (scheduled.has(s.id)) main.push(s)
    else if (personal) groups[offGroup(s, period, settings)].push(s)
  }
  return { main, groups }
}

export function seasonSlots(shows: Show[], settings: Settings, seasonStart: number) {
  const columns = new Map<number, { show: Show; minutes: number }[]>()
  for (const show of shows) {
    const slot = slotFor(show, settings, seasonStart + 45 * DAY_MS)
    const first = firstAirDay(show, settings)
    const day = slot.day || first?.wd || 0
    const entries = columns.get(day) ?? []
    entries.push({ show, minutes: slot.known ? slot.minutes : show.begin && first ? first.minutes : -1 })
    columns.set(day, entries)
  }
  for (const list of columns.values()) list.sort((a, b) =>
    (a.minutes < 0 ? Infinity : a.minutes) - (b.minutes < 0 ? Infinity : b.minutes) || a.show.id - b.show.id)
  return columns
}

export const finishedWatching = (show: Show, tracking: Tracking) => {
  const n = totalEps(show)
  return !!n && tracking.status[show.id] === 'watching' && tracking.watched[show.id] >= n
}

export const offTitle: Record<Exclude<View, 'season'>, string> = {
  day: '本日无更新', week: '本周无更新', month: '本月无更新',
}
