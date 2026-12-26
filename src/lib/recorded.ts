import type { Interruption, Show } from '../types'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const JST = 9 * HOUR

export function interruption(show: Show, lo: number, hi = lo): Interruption | undefined {
  return show.airFix?.interruptions?.find((period) =>
    Date.parse(period.from) <= hi && (!period.resume || Date.parse(period.resume) > lo))
}

/** Bangumi 记录的是放送日。深夜档既有按节目表记的日期，也有实际日历日，
 * 以该作品多数放送日的星期对齐时刻，无法确认时只展示日期。 */
export function recordedTimes(show: Show) {
  const dates = show.dates ?? []
  const ref = show.broadcastAt ?? show.begin
  const timed = ref !== undefined && Number.isFinite(ref)
  let slot = timed ? (((ref + JST) % DAY) + DAY) % DAY : 0
  if (timed && slot < 5 * HOUR) {
    const actual = new Date(ref + JST).getUTCDay()
    let votes = 0
    for (const date of dates) {
      if (!date) continue
      const wd = new Date(date).getUTCDay()
      if (wd === actual) votes++
      if (wd === (actual + 6) % 7) votes--
    }
    if (votes <= 0) slot += DAY
  }
  const times = new Map<number, number>()
  for (let i = 0; i < dates.length; i++) {
    const date = dates[i]
    if (!date) continue
    const day = Date.parse(date + 'T00:00:00+09:00')
    if (!Number.isFinite(day)) continue
    // 未给时刻的日期仅在该日结束后计入已播。日历直接按原日期放置，不显示替代时刻。
    times.set(i + 1, day + (timed ? slot : DAY - 1))
  }
  return { times, timed }
}
