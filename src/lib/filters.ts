import type { AnimeFormat, ReleaseMode, Settings, Show, Tracking } from '../types'
import type { FilterPrefs, RegionClass, StatusChoice } from './store'
import type { Period } from './period'
import { airings } from './airings'
import { continuity, eventContinuity, type Continuity } from './lineup'
import { formatOf, releaseMode } from './release'
import { isUnrestricted, matchesTags, matchesValue, sourceKey } from './selection'
import { seasonStartOf } from './seasons'
import { hasScoreFilter, matchesScore } from './score'

export const regionClass = (r: string | undefined): RegionClass | 'unknown' =>
  r === undefined ? 'jp' : r === 'cn' ? 'cn' : r === 'unknown' ? 'unknown' : 'other'

export const selectedStatus = (status: FilterPrefs['status']): StatusChoice[] =>
  status === 'all' ? [] : Array.isArray(status) ? status : [status]

export function filterCount(f: FilterPrefs) {
  return [f.cont, f.formats, f.modes, f.reg, f.src, f.tag].filter(s => !isUnrestricted(s)).length + Number(hasScoreFilter(f))
}

export function toggleStatus(status: FilterPrefs['status'], key: 'all' | StatusChoice): FilterPrefs['status'] {
  if (key === 'all') return 'all'
  const current = selectedStatus(status)
  const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key]
  return next.length === 0 || next.length === 6 ? 'all' : next.length === 1 ? next[0] : next
}

/** 同一周内跨季度的两次放送可以有不同状态。每个筛选计数按条目编号去重。 */
export function periodStates(shows: Show[], period: Period, settings: Settings, now: number) {
  const result = new Map<number, Set<Continuity | undefined>>()
  const add = (id: number, state?: Continuity) => {
    // 同一部作品可能既有常规放送又有未分类的先行场或额外档期。
    let set = result.get(id)
    if (!set) result.set(id, set = new Set())
    set.add(state)
  }
  if (period.view === 'season') {
    const start = seasonStartOf(period.season)
    for (const s of shows) add(s.id, continuity(s, start))
  } else {
    for (const { show, occ } of airings(shows, period.first, period.days, settings, now))
      add(show.id, eventContinuity(show, occ))
  }
  return result
}

export function matchesBroadcast(show: Show, filters: FilterPrefs, tracking: Tracking,
                                 states?: Set<Continuity | undefined>) {
  const status = selectedStatus(filters.status)
  if (status.length && !status.includes(tracking.status[show.id] ?? 'none')) return false
  // 保留至少有一场匹配的作品。周表和月历再按同一条件过滤每一场。
  if (!isUnrestricted(filters.cont) && !(states?.size
    ? [...states].some(state => matchesValue(filters.cont, state))
    : matchesValue(filters.cont, undefined))) return false
  const region = regionClass(show.region)
  if (!matchesValue(filters.reg, region === 'unknown' ? undefined : region)) return false
  if (!matchesValue(filters.formats, formatOf(show)) || !matchesValue(filters.modes, releaseMode(show))) return false
  if (!matchesScore(filters, show.score, show.ratingTotal)) return false
  if (!matchesValue(filters.src, show.sourceType ? sourceKey(show.sourceType) : undefined)) return false
  return matchesTags(filters.tag, show.tags)
}

export function classifyCounts(shows: Show[], states: Map<number, Set<Continuity | undefined>>) {
  const cont: Record<Continuity, number> = { new: 0, carry: 0, long: 0 }
  const formats: Record<AnimeFormat, number> = { tv: 0, web: 0, movie: 0, ova: 0, comic: 0, other: 0 }
  const modes: Record<ReleaseMode, number> = { multiple: 0, once: 0 }
  const reg: Record<RegionClass | 'unknown', number> = { jp: 0, cn: 0, other: 0, unknown: 0 }
  const src = new Map<string, number>(), tags = new Map<string, number>()
  for (const s of new Map(shows.map((show) => [show.id, show])).values()) {
    for (const state of states.get(s.id) ?? []) if (state) cont[state]++
    const kind = formatOf(s), mode = releaseMode(s)
    if (kind) formats[kind]++
    if (mode) modes[mode]++
    reg[regionClass(s.region)]++
    if (s.sourceType) {
      const key = sourceKey(s.sourceType)
      src.set(key, (src.get(key) ?? 0) + 1)
    }
    for (const tag of new Set(s.tags)) tags.set(tag, (tags.get(tag) ?? 0) + 1)
  }
  return { cont, formats, modes, reg, src, tags }
}
