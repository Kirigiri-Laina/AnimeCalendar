import type { AnimeFormat, ReleaseMode, Show } from '../types'

export const FORMATS: Record<AnimeFormat, string> = {
  tv: 'TV', web: 'WEB', movie: '剧场版', ova: 'OVA', comic: '动态漫画', other: '其他',
}
export const RELEASES: Record<ReleaseMode, string> = { multiple: '多次放送', once: '一次性放送' }

export function readPlatform(value: unknown): AnimeFormat | undefined {
  if (typeof value === 'number') {
    const ids: Record<number, AnimeFormat> = { 0: 'other', 1: 'tv', 2: 'ova', 3: 'movie', 5: 'web', 2006: 'comic' }
    return ids[value]
  }
  if (value === 'Movie') return 'movie'
  return (Object.keys(FORMATS) as AnimeFormat[]).find((key) => FORMATS[key] === value || key === value)
}

export const formatOf = (s: Show) => s.platform ?? s.bdType ?? s.taggedFormat

const JST = 9 * 3600_000
export const jstDay = (t: number) => new Date(t + JST).toISOString().slice(0, 10)
export const dayStart = (d: string) => Date.parse(d + 'T00:00:00+09:00')

const modes = new WeakMap<Show, ReleaseMode | undefined>()

/** 只使用正片和明确的周期。集数未知且只有第一条记录时，不能据此判定全集上线。 */
export function releaseMode(s: Show): ReleaseMode | undefined {
  if (!modes.has(s)) modes.set(s, determineMode(s))
  return modes.get(s)
}

function determineMode(s: Show): ReleaseMode | undefined {
  const fix = s.airFix
  const total = fix?.eps || s.epsTotal
  const dates = s.dates ?? []
  let first: string | undefined
  let count = 0
  const overrides = fix?.epDates
  const n = Math.max(dates.length, fix?.advanceEps ?? 0, fix?.anchorEp ?? 0, ...Object.keys(overrides ?? {}).map(Number))
  for (let i = 0; i < n; i++) {
    const t = overrides?.[i + 1] ?? (fix?.anchorEp === i + 1 ? fix.anchorAt :
      i < (fix?.advanceEps ?? 0) ? fix?.advanceAt : undefined)
    const day = t && Number.isFinite(Date.parse(t)) ? jstDay(Date.parse(t)) : dates[i]
    if (!day) continue
    if (first && day !== first) return 'multiple'
    first = day
    count++
  }
  if (total === 1 || total && count === total && n === total) return 'once'
  if (fix?.advanceEps && total && fix.advanceEps === total) return 'once'
  if (fix?.anchorEp && fix.anchorEp > 1 && fix.anchorAt) return 'multiple'
  if (s.periodDays === 0 || s.singleDay) return 'once'
  if (s.periodKnown && s.periodDays > 0 || s.begin && s.end && s.end - s.begin >= 86400_000) return 'multiple'
  // 只有明确公开日的电影默认按一场展示。多日正片或多话信息优先。
  if (formatOf(s) === 'movie' && !total && (first || s.begin || s.firstAirDate)) return 'once'
  return undefined
}

/** 缺失周期只允许按可验证的连续集序补全，不把默认 7 天当成数据源声明。 */
export function inferredInterval(dates: Show['dates']): number | undefined {
  let prev = -1
  let step: number | undefined
  let votes = 0
  if (!dates) return
  for (let i = 0; i < dates.length; i++) {
    if (!dates[i]) continue
    if (prev >= 0) {
      const days = (dayStart(dates[i]!) - dayStart(dates[prev]!)) / 86400_000 / (i - prev)
      if (days <= 0 || days > 31 || !Number.isInteger(days) || (step && step !== days)) return
      step = days
      votes++
    }
    prev = i
  }
  return votes >= 2 ? step : undefined
}
