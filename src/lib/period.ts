import type { Scope, Settings, View } from '../types'
import { addDays, airDayStart, dayNumber, pad, type AirDay } from './time'

export type Day = Pick<AirDay, 'y' | 'mo' | 'd'>

export function startScope(settings: Settings, signedIn: boolean): Scope {
  if (!signedIn) return 'broadcast'
  return settings.startPage === 'last' ? settings.lastPage : settings.startPage
}

export const scopeView = (scope: Scope, settings: Settings) =>
  scope === 'mine' ? settings.personalView : settings.broadcastView

export const quarter = ({ y, mo }: Day) => String(y) + pad(Math.floor((mo - 1) / 3) * 3 + 1)

export function quarterDay(key: string): AirDay {
  return addDays({ y: +key.slice(0, 4), mo: +key.slice(4), d: 1 }, 0)
}

export const quarterCursor = (key: string, current: string) => key === current ? null : quarterDay(key)

/** 所有视图共用同一日期。月份进位后先夹紧日号，避免 1 月 31 日翻进 3 月。 */
export function moveDay(anchor: Day, view: View, delta: number): AirDay {
  if (view === 'week' || view === 'day') return addDays(anchor, delta * (view === 'week' ? 7 : 1))
  const month = anchor.mo + delta * (view === 'season' ? 3 : 1)
  const last = new Date(Date.UTC(anchor.y, month, 0)).getUTCDate()
  return addDays({ y: anchor.y, mo: month, d: Math.min(anchor.d, last) }, 0)
}

export function periodFor(anchor: Day, view: View, settings: Settings) {
  const day = addDays(anchor, 0)
  const week = addDays(day, -((day.wd - settings.weekStart + 7) % 7))
  const season = quarter(day)
  const first = view === 'day' ? day : view === 'week' ? week :
    view === 'month' ? addDays({ ...day, d: 1 }, 0) : quarterDay(season)
  const after = moveDay(first, view, 1)
  return {
    day, view, season, first, week, after,
    days: dayNumber(after) - dayNumber(first),
    lo: airDayStart(first, settings),
    hi: airDayStart(after, settings) - 1,
  }
}

export type Period = ReturnType<typeof periodFor>
