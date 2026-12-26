import type { Show, Tracking } from '../types'
import { airedCount } from './schedule'
export { continuity, type Continuity } from './lineup'

/** 已播到第几集(0 = 还没开播);无法推导返回 undefined。规则见 schedule.ts */
export function airedEps(show: Show, now: number): number | undefined {
  return airedCount(show, now)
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
