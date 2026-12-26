import type { Show, Tracking } from '../types'
import { airedCount } from './schedule'
import { DAY_MS } from './time'

/** 已播到第几集(0 = 还没开播);无法推导返回 undefined。规则见 schedule.ts */
export function airedEps(show: Show, now: number): number | undefined {
  return airedCount(show, now)
}

export type Continuity = 'new' | 'carry' | 'long'

// 季前最多两周的先行首播并入正季。长期放送要求本次连续放送进入第三季。
export function continuity(show: Show, seasonStart: number): Continuity {
  const dates = show.dates ?? []
  const date = dates[0] || show.firstAirDate
  const begin = date ? Date.parse(date + 'T00:00:00+09:00') : show.begin
  if (begin === undefined || begin >= seasonStart - 14 * DAY_MS) return 'new'
  const current = new Date(seasonStart + 9 * 3600_000)
  const earlier = (months: number) =>
    Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - months, 1) - 9 * 3600_000
  if (begin >= earlier(3) - 14 * DAY_MS) return 'carry'
  if (dates.length) {
    const inQuarter = (lo: number, hi: number) => {
      const key = (n: number) => new Date(n + 9 * 3600_000).toISOString().slice(0, 10)
      const a = key(lo), b = key(hi)
      return dates.some((d) => d && d >= a && d < b)
    }
    if (!inQuarter(earlier(3), seasonStart) || !inQuarter(earlier(6), earlier(3))) return 'carry'
  }
  return 'long'
}

/** 在追 = 在看或想看:课表里始终是大卡片,月历里写出片名 */
export const isTracked = (tracking: Tracking, id: number): boolean =>
  tracking.status[id] === 'watching' || tracking.status[id] === 'wish'

/** 落后集数(仅"在看"状态有意义) */
export function behindCount(show: Show, tracking: Tracking, now: number): number {
  if (tracking.status[show.id] !== 'watching') return 0
  const aired = airedEps(show, now)
  if (aired === undefined) return 0
  return Math.max(0, aired - (tracking.watched[show.id] ?? 0))
}
