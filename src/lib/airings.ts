/** 按放送日取放送:周 / 日 / 月视图、今天更新、迷你月历、撞档共用,同一次放出在哪里都落在同一天、同一时刻 */
import type { Settings, Show } from '../types'
import { dateOnly, epTime, occurrencesBetween, type Occurrence } from './schedule'
import { DAY_MS, addDays, airDay, airDayStart, dayNumber, type AirDay } from './time'

type Day = { y: number; mo: number; d: number }

export interface Airing {
  show: Show
  occ: Occurrence
  day: AirDay
  aired: boolean
}

/** 从 first 起连续 n 个放送日里的每一次放出,按时刻排序 */
export function airings(shows: Show[], first: Day, n: number, settings: Settings, now: number): Airing[] {
  const lo = airDayStart(first, settings)
  const hi = airDayStart(addDays(first, n), settings) - 1
  const out: Airing[] = []
  const start = dayNumber(first)
  for (const show of shows) {
    const pad = show.dates && !show.begin ? 2 * DAY_MS : 0
    for (const occ of occurrencesBetween(show, lo - pad, hi + pad)) {
      const date = dateOnly(show, occ.ep, occ.broadcast)
      if (date) {
        const [y, mo, d] = date.split('-').map(Number)
        const day = addDays({ y, mo, d }, 0)
        if (dayNumber(day) >= start && dayNumber(day) < start + n)
          out.push({ show, occ, day: { ...day, minutes: -1 }, aired: occ.t <= now })
      } else if (occ.t >= lo && occ.t <= hi) {
        out.push({ show, occ, day: airDay(occ.t, settings), aired: occ.t <= now })
      }
    }
  }
  return out.sort((a, b) => a.occ.t - b.occ.t || a.show.id - b.show.id)
}

/** 首播日:第一集落在哪个放送日;只知道日期、不知道时刻的,用来源写的日期。都没有返回 null */
export function firstAirDay(show: Show, settings: Settings): AirDay | null {
  const t = epTime(show, 1)
  const date = dateOnly(show, 1)
  if (t !== null && !date) return airDay(t, settings)
  const first = date ?? show.firstAirDate
  if (!first) return null
  const [y, mo, d] = first.split('-').map(Number)
  return addDays({ y, mo, d }, 0)
}

/** 离这批番里最早的首播还有几天;都播过了或都没有日期返回 null */
export function daysToPremiere(shows: Show[], settings: Settings, now: number): number | null {
  const today = dayNumber(airDay(now, settings))
  const left = shows.map((s) => firstAirDay(s, settings)).flatMap((d) => (d ? [dayNumber(d) - today] : []))
  const ahead = left.filter((n) => n > 0)
  return ahead.length ? Math.min(...ahead) : null
}

/** 撞档按具体放送时刻判断。个人速览默认查未来两周，放送课表查所选时段。 */
export function clashes(shows: Show[], settings: Settings, now: number, through = now + 14 * DAY_MS): { day: number; minutes: number; shows: Show[] }[] {
  const byTime = new Map<number, Show[]>()
  for (const s of shows)
    for (const o of occurrencesBetween(s, now, through)) {
      if (dateOnly(s, o.ep, o.broadcast)) continue
      const at = byTime.get(o.t) ?? []
      if (!at.some((item) => item.id === s.id)) byTime.set(o.t, [...at, s])
    }
  const slots = new Map<string, { day: number; minutes: number; shows: Set<Show> }>()
  for (const [t, list] of byTime) {
    if (list.length < 2) continue
    const { wd, minutes } = airDay(t, settings)
    const key = `${wd}:${minutes}`
    const slot = slots.get(key) ?? { day: wd, minutes, shows: new Set() }
    list.forEach((s) => slot.shows.add(s))
    slots.set(key, slot)
  }
  return [...slots.values()].map((s) => ({ ...s, shows: [...s.shows] })).sort((a, b) => a.day - b.day || a.minutes - b.minutes)
}
