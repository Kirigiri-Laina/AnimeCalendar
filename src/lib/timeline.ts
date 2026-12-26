import type { AirFix, Show, Tracking } from '../types'
import type { BdBundle } from './bangumiData'
import type { LibItem } from './bgm'
import { fetchDataFile } from './dataFile'
import { fromBd, withOverride, type EnhanceData, type Upcoming } from './merge'
import { fetchSeasonPack, seasonStartOf } from './seasons'
import { DAY_MS, currentSeason, nextSeason } from './time'

export type IndexEntry = Partial<Show> & { pack?: string }
export interface HistoryData {
  seasons: string[]
  timeline: Record<string, IndexEntry>
  packs: Record<string, Show[]>
  failed: string[]
}

export async function readHistory(): Promise<HistoryData> {
  const data = await fetchDataFile('seasons.json')
  const seasons: string[] = data.seasons
  const queue = [...seasons]
  const packs: HistoryData['packs'] = {}
  const failed: string[] = []
  // 桌面版从已校验的本地快照读取。单季受损不阻塞其他年份或实时资料。
  const worker = async () => {
    while (queue.length) {
      const key = queue.shift()!
      try {
        packs[key] = await fetchSeasonPack(key)
      } catch {
        failed.push(key)
      }
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker))
  return { seasons, timeline: data.timeline ?? {}, packs, failed }
}

function overlay(old: Show | undefined, current: Show): Show {
  if (!old) return current
  const defined = Object.fromEntries(Object.entries(current).filter(([, v]) => v !== undefined && v !== null))
  return { ...old, ...defined, sites: current.sites.length ? current.sites : old.sites, region: current.region }
}

const dateAt = (d?: string | null) => d ? Date.parse(d + 'T00:00:00+09:00') : NaN

/** 连续几话的年份误填时，单个异常值检查无法识别。
 * 只在首播和首话日期相符、集序倒退接近一年、记录落在已知播期外时隔离。
 * 不改写原始日期。中间缺口仍须满足相邻记录与周期一致，才能标为预计。
 */
function checkedDates(show: Show, dates: Show['dates']) {
  if (!dates?.length || !show.begin || !dates[0] || Math.abs(dateAt(dates[0]) - show.begin) > 3 * DAY_MS) return dates
  let last = dates[0]
  for (const day of dates) {
    if (!day) continue
    if (day < last && dateAt(last) - dateAt(day) > 300 * DAY_MS) {
      const first = show.begin - 14 * DAY_MS
      const end = show.end ? show.end + 14 * DAY_MS : Infinity
      // 已确认正常回到原播期时才过滤完结日以后的日期，保留可能的续播。
      const returned = dateAt(day) >= first && dateAt(day) <= end
      return dates.map((d) => {
        const at = dateAt(d)
        return at < first || (returned && at > end) ? null : d
      })
    }
    last = day
  }
  return dates
}

/** 没有完结依据的旧条目不能从开播日起无限推算。已记录的日期始终可以越过推算边界。 */
function forecastLimit(show: Show, now: number): number | undefined {
  if (show.airFix?.eps || show.epsTotal) return
  const dates = show.dates ?? []
  const last = dateAt([...dates].reverse().find(Boolean))
  if (show.end) return show.end + DAY_MS
  if (!show.begin) return Number.isFinite(last) ? last + 2 * DAY_MS : now
  const period = Math.max(1, show.periodDays) * DAY_MS
  const horizon = seasonStartOf(nextSeason(seasonStartOf(nextSeason(now)))) - 1
  // 已经排到几周以后的短篇，没有后续话数时不擅自多排一季。
  if (dates.at(-1) && dates.length < 105 && (last > now + 2 * period || dates.length >= 10))
    return last + 2 * DAY_MS
  const long = now - show.begin >= 365 * DAY_MS
  if (long && (show.fromCalendar || last > now - 35 * DAY_MS)) return horizon
  if (Number.isFinite(last)) return Math.min(horizon, last + period * 2 + DAY_MS)
  return Math.min(horizon, show.begin + period * 13 - 1)
}

export function buildTimeline(history: HistoryData, live: Show[], upcoming: Upcoming | null,
                              bd: BdBundle, enh: EnhanceData, now: number): Map<number, Show> {
  const map = new Map<number, Show>()
  for (const season of [...history.seasons].sort()) {
    for (const show of history.packs[season] ?? []) map.set(show.id, { ...show, fromCalendar: false })
  }
  for (const [key, entry] of Object.entries({ ...history.timeline, ...bd.supplement }) as [string, IndexEntry][]) {
    const id = +key
    const { pack, ...extra } = entry
    const old = map.get(id)
    if (!old && !extra.nameJp) continue
    const merged = { periodDays: 7, sites: [], fromCalendar: false, nameCn: '', nameJp: '', ...old, ...extra, id }
    if (merged.region === 'ja') merged.region = undefined
    if (!merged.begin && !merged.firstAirDate && pack) merged.lineupSeason = pack
    map.set(id, merged)
  }
  // 当季已经完结的作品可能早已从每周放送表移除。
  for (const item of bd.byId.values()) map.set(item.bgmId, overlay(map.get(item.bgmId), fromBd(item, bd, enh)))
  for (const show of [...live, ...(upcoming?.shows ?? [])]) {
    map.set(show.id, overlay(map.get(show.id), show))
  }
  const announced = new Set(enh.upcoming?.shows.map((s) => s.id))
  for (const [id, show] of map) {
    if (enh.once?.[id]) {
      map.delete(id)
      continue
    }
    const lite = bd.subjects[id]
    const dates = checkedDates(show, bd.episodes?.[id] ?? show.dates)
    const firstAirDate = show.firstAirDate ?? lite?.d
    const schedule = dates ?? (!show.begin && firstAirDate && Number.isFinite(dateAt(firstAirDate)) ? [firstAirDate] : undefined)
    const reported = show.epsTotal ?? lite?.e
    // 完结时刻与最后一话相合时，允许以正片表补全长篇的总话数。
    const last = dateAt(dates?.at(-1))
    const finite = show.end && Math.abs(last - show.end) < 4 * DAY_MS ? dates?.length : undefined
    let airFix = enh.entries[id]?.air ?? show.airFix
    // 两份 Bangumi 资料都给出了相同的正片总数，排除第三方按周预填的多余场次。
    const confirmed = reported ?? finite
    if (airFix?.source === 'https://bgm.wiki' && airFix.epDates && confirmed && dates?.length === confirmed && dates.at(-1)) {
      // 整季同日上线且正片表、放送周期相符时，忽略另一来源预填的逐周档期。
      const batch = show.periodDays === 0 && dates.every((d) => d === dates[0])
      airFix = { ...airFix, epDates: batch ? undefined :
        Object.fromEntries(Object.entries(airFix.epDates).filter(([ep]) => +ep <= confirmed)) }
    }
    const count = Math.max(0, ...Object.keys(airFix?.epDates ?? {}).map(Number),
      schedule ? schedule.reduce((last, d, i) => d ? i + 1 : last, 0) : 0)
    // 归档话数可能是换季时已放出的数量，新到的正片日期可以推翻它。
    const total = finite ?? reported
    const separate = airFix?.broadcast && schedule?.some(Boolean)
    const combined: Show = {
      ...show, dates: schedule, firstAirDate: separate ? schedule?.find(Boolean) ?? firstAirDate : firstAirDate,
      // 已核实的电视档只给电视放送使用。较早的网络放送保留原来的日期。
      begin: separate ? undefined : show.begin,
      broadcastAt: separate ? undefined : show.broadcastAt,
      epsTotal: total && total >= count ? total : undefined,
      airFix,
      image: show.image ?? lite?.i, score: show.score ?? lite?.r,
      lineupSeason: announced.has(id) ? enh.upcoming?.season :
        show.lineupSeason ?? (show.fromCalendar && !show.begin && !schedule ? currentSeason(now).yyyymm : undefined),
    }
    combined.projectionEnd = forecastLimit(combined, bd.t || now)
    map.set(id, combined)
  }
  return map
}

/** 账号收藏只用于补齐本人课表，不把私人库条目混入公共放送表。 */
export function watchingShows(timeline: Map<number, Show>, tracking: Tracking, items: LibItem[],
                              overrides: Record<number, AirFix>): Show[] {
  const library = new Map(items.map((item) => [item.id, item]))
  const list: Show[] = []
  for (const [key, status] of Object.entries(tracking.status)) {
    if (status !== 'watching') continue
    const id = +key
    const show = timeline.get(id)
    const fallback = library.get(id)
    const date = fallback?.date
    if (show) {
      list.push(fallback && (!show.image || show.legacy) ? {
        ...show, image: show.image || fallback.image, tags: show.tags ?? fallback.tags,
        score: show.score ?? fallback.score, nameCn: fallback.nameCn || show.nameCn,
        epsTotal: show.epsTotal ?? (show.end && fallback.eps ? fallback.eps : undefined),
      } : show)
      continue
    }
    list.push(withOverride({
      id, nameCn: fallback?.nameCn || fallback?.name || '#' + id, nameJp: fallback?.name || fallback?.nameCn || '#' + id,
      image: fallback?.image, score: fallback?.score, tags: fallback?.tags, epsTotal: fallback?.eps || undefined,
      firstAirDate: date && Number.isFinite(dateAt(date)) ? date : undefined,
      dates: date && Number.isFinite(dateAt(date)) ? [date] : undefined, libraryOnly: true,
      fromCalendar: false, region: 'unknown', sites: [], periodDays: 7,
    }, overrides[id]))
  }
  return list
}
