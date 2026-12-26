import type { AnimeFormat, ReleaseMode, Settings, Show, Tracking } from '../types'
import type { FilterPrefs, RegionClass, StatusChoice } from './store'
import type { Period } from './period'
import { airings } from './airings'
import { continuity, eventContinuity, type Continuity } from './lineup'
import { FORMATS, RELEASES, formatOf, releaseMode } from './release'
import { seasonStartOf } from './seasons'
import { weightedScore } from './score'

export const regionClass = (r: string | undefined): RegionClass =>
  r === undefined ? 'jp' : r === 'cn' ? 'cn' : r === 'unknown' ? 'unknown' : 'other'

export const selectedStatus = (status: FilterPrefs['status']): StatusChoice[] =>
  status === 'all' ? [] : Array.isArray(status) ? status : [status]

/** “全部”是未限定范围。点首项开始多选，取消最后一项时恢复全部。 */
export function toggleChoice<T extends string>(values: T[], key: T, all: T[]): T[] {
  if (values.length === all.length) return [key]
  const next = values.includes(key) ? values.filter((v) => v !== key) : [...values, key]
  return next.length && next.length < all.length ? next : all
}

export function toggleStatus(status: FilterPrefs['status'], key: 'all' | StatusChoice): FilterPrefs['status'] {
  if (key === 'all') return 'all'
  const current = selectedStatus(status)
  const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key]
  return next.length === 0 || next.length === 6 ? 'all' : next.length === 1 ? next[0] : next
}

/** 同一周内跨季度的两次放送可以有不同状态。每个筛选计数按条目编号去重。 */
export function periodStates(shows: Show[], period: Period, settings: Settings, now: number) {
  const result = new Map<number, Set<Continuity>>()
  const add = (id: number, state?: Continuity) => {
    if (!state) return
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
                                 states: Set<Continuity> | undefined, hasRegions: boolean) {
  const status = selectedStatus(filters.status)
  if (status.length && !status.includes(tracking.status[show.id] ?? 'none')) return false
  if (filters.cont.length < 3 && !filters.cont.some((k) => states?.has(k))) return false
  if (hasRegions && !filters.reg.includes(regionClass(show.region))) return false
  // 全选时保留资料不足的条目，单独指定类型或方式时仅匹配有依据的结果。
  const kind = formatOf(show), mode = releaseMode(show)
  if (filters.formats.length < Object.keys(FORMATS).length && (!kind || !filters.formats.includes(kind))) return false
  if (filters.modes.length < Object.keys(RELEASES).length && (!mode || !filters.modes.includes(mode))) return false
  if (filters.repMin > 0 && (weightedScore(show.score, show.ratingTotal) ?? 0) < filters.repMin) return false
  if (filters.src.length && (!show.sourceType || !filters.src.includes(show.sourceType))) return false
  return !filters.tag.length || filters.tag.some((tag) => show.tags?.includes(tag))
}

export function classifyCounts(shows: Show[], states: Map<number, Set<Continuity>>) {
  const cont: Record<Continuity, number> = { new: 0, carry: 0, long: 0 }
  const formats: Record<AnimeFormat, number> = { tv: 0, web: 0, movie: 0, ova: 0, comic: 0, other: 0 }
  const modes: Record<ReleaseMode, number> = { multiple: 0, once: 0 }
  const reg: Record<RegionClass, number> = { jp: 0, cn: 0, other: 0, unknown: 0 }
  const src = new Map<string, number>(), tags = new Map<string, number>()
  for (const s of new Map(shows.map((show) => [show.id, show])).values()) {
    for (const state of states.get(s.id) ?? []) cont[state]++
    const kind = formatOf(s), mode = releaseMode(s)
    if (kind) formats[kind]++
    if (mode) modes[mode]++
    reg[regionClass(s.region)]++
    if (s.sourceType) src.set(s.sourceType, (src.get(s.sourceType) ?? 0) + 1)
    for (const tag of new Set(s.tags)) tags.set(tag, (tags.get(tag) ?? 0) + 1)
  }
  return { cont, formats, modes, reg, src, tags }
}
