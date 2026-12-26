import type { AirFix, Show, Tracking } from '../types'
import regularSlots from '../../data/regular-slots.json'
import type { BdBundle } from './bangumiData'
import type { LibItem } from './bgm'
import { fetchDataFile } from './dataFile'
import { fromBd, withOverride, type EnhanceData, type Upcoming } from './merge'
import { fetchSeasonPack, seasonStartOf } from './seasons'
import { DAY_MS, nextSeason } from './time'
import { formatOf, inferredInterval, jstDay, releaseMode } from './release'

export type IndexEntry = Partial<Show> & { pack?: string }
export interface HistoryData {
  seasons: string[]
  timeline: Record<string, IndexEntry>
  lineup?: Record<string, IndexEntry>
  packs: Record<string, Show[]>
  failed: string[]
}

export async function readHistory(): Promise<HistoryData> {
  const [data, extra] = await Promise.all([
    fetchDataFile('seasons.json'),
    fetchDataFile('lineup.json').catch(() => undefined),
  ])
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
  if (!extra?.entries) failed.push('lineup')
  return { seasons, timeline: data.timeline ?? {}, lineup: extra?.entries, packs, failed }
}

function overlay(old: Show | undefined, current: Show): Show {
  if (!old) return current
  const defined = Object.fromEntries(Object.entries(current).filter(([, v]) => v !== undefined && v !== null))
  return { ...old, ...defined, sites: current.sites.length ? current.sites : old.sites, region: current.region }
}

const dateAt = (d?: string | null) => d ? Date.parse(d + 'T00:00:00+09:00') : NaN

const slots: Record<number, Required<Pick<AirFix, 'advanceEps' | 'advanceAt' | 'anchorEp' | 'anchorAt' | 'source'>>> = regularSlots

/** 先行场与常规档分开。仅在正片表仍与官网相符、上游缺少常规档时补足时刻。 */
function fillRegularSlot(show: Show) {
  const slot = slots[show.id]
  const fix = show.airFix
  if (!slot || show.broadcastAt != null || fix?.anchorAt || fix?.advanceAt || fix?.advanceEps || fix?.broadcast ||
      show.begin !== Date.parse(slot.advanceAt) || show.periodDays !== 7) return
  const anchor = Date.parse(slot.anchorAt)
  const firstDay = jstDay(show.begin)
  if (show.dates?.[slot.anchorEp - 1] !== jstDay(anchor) ||
      !show.dates.slice(0, slot.advanceEps).every(d => d === firstDay)) return
  if (Object.entries(fix?.epDates ?? {}).some(([ep, at]) =>
    +ep > slot.advanceEps || Date.parse(at) !== show.begin)) return
  show.airFix = { ...fix, ...slot }
  show.broadcastAt = anchor
}

/** 连续几话的年份误填时，单个异常值检查无法识别。
 * 只在首播和首话日期相符、集序倒退接近一年、记录落在已知播期外时隔离。
 * 不改写原始日期。中间缺口仍须满足相邻记录与周期一致，才能标为预计。
 */
function checkedDates(show: Show, dates: Show['dates'], premiere?: string) {
  if (!dates?.length || !show.begin || !dates[0]) return dates
  const gap = Math.abs(dateAt(dates[0]) - show.begin) / DAY_MS
  // 首话年份单独错位，首播、条目公开日、第二话与第三话均须能相互印证。
  if (gap >= 360 && gap <= 372 && show.periodKnown && show.periodDays > 0 && premiere &&
      Math.abs(dateAt(premiere) - show.begin) <= 2 * DAY_MS &&
      [1, 2].every((i) => Math.abs(dateAt(dates[i]) - show.begin! - i * show.periodDays * DAY_MS) <= 2 * DAY_MS)) {
    return [premiere, ...dates.slice(1)]
  }
  if (gap > 3) return dates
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
  const dates = show.dates ?? []
  const last = dateAt([...dates].reverse().find(Boolean))
  // 无规则的 OVA、缺周期的网络作品和孤立记录只保留已知排期。
  if (!show.periodDays) return
  if (!show.periodKnown && !show.airFix?.anchorAt && !inferredInterval(dates)) {
    const total = show.airFix?.eps ?? show.epsTotal
    const aligned = total && show.begin && show.end &&
      Math.abs(show.end - show.begin - (total - 1) * show.periodDays * DAY_MS) < 2 * DAY_MS
    if (!aligned) return Math.max(show.begin ?? 0, Number.isFinite(last) ? last + DAY_MS - 1 : 0)
  }
  if (show.airFix?.eps || show.epsTotal) return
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
  const pieces: Record<string, IndexEntry>[] = [history.lineup ?? {}, history.timeline, bd.supplement ?? {}]
  for (const part of pieces) for (const [key, entry] of Object.entries(part)) {
    const id = +key
    const { pack: _pack, ...extra } = entry
    const old = map.get(id)
    if (!old && !extra.nameJp && !extra.nameCn) continue
    const merged = { periodDays: 7, sites: [], fromCalendar: false, nameCn: '', nameJp: '', ...old, ...extra, id }
    if (merged.region === 'ja') merged.region = undefined
    map.set(id, merged)
  }
  // 当季已经完结的作品可能早已从每周放送表移除。
  for (const item of bd.byId.values()) map.set(item.bgmId, overlay(map.get(item.bgmId), fromBd(item, bd, enh)))
  for (const show of [...live, ...(upcoming?.shows ?? [])]) {
    map.set(show.id, overlay(map.get(show.id), show))
  }
  const announced = new Set(enh.upcoming?.shows.map((s) => s.id))
  for (const [id, raw] of map) {
    const info = history.lineup?.[id]
    const lite = bd.subjects[id]
    const show = { ...raw, nameJp: raw.nameJp || raw.nameCn || '#' + id, nameCn: raw.nameCn || raw.nameJp || '#' + id,
      platform: lite?.platform ?? raw.platform ?? info?.platform,
      bdType: raw.bdType ?? info?.bdType, taggedFormat: lite?.taggedFormat ?? raw.taggedFormat ?? info?.taggedFormat,
      // 旧文件的默认 7 天不能证明周更，独立的 broadcast 锚点可以。
      periodKnown: raw.periodKnown ?? info?.periodKnown ?? (raw.periodDays !== 7 || raw.broadcastAt !== undefined),
      singleDay: raw.singleDay ?? info?.singleDay ?? !!enh.once?.[id] }
    if (info?.region && info.region !== 'unknown') show.region = info.region === 'ja' ? undefined : info.region
    const format = formatOf(show)
    const disc = format === 'movie' || format === 'ova'
    const firstAirDate = lite?.d ?? info?.firstAirDate ?? show.firstAirDate ?? (disc && show.begin ? jstDay(show.begin) : undefined)
    const dates = checkedDates(show, bd.episodes?.[id] ?? show.dates ?? info?.dates, firstAirDate)
    const schedule = dates ?? ((!show.begin || disc) && firstAirDate && Number.isFinite(dateAt(firstAirDate)) ? [firstAirDate] : undefined)
    const reported = lite?.e ?? show.epsTotal ?? info?.epsTotal
    // 完结时刻与最后一话相合时，允许以正片表补全长篇的总话数。
    const last = dateAt(dates?.at(-1))
    const finite = show.end && Math.abs(last - show.end) < 4 * DAY_MS && (!reported || reported <= (dates?.length ?? 0))
      ? dates?.length : undefined
    let airFix = enh.entries[id]?.air ?? show.airFix
    // 两份 Bangumi 资料都给出了相同的正片总数，排除第三方按周预填的多余场次。
    const confirmed = reported ?? finite
    if (airFix?.source === 'https://bgm.wiki' && airFix.epDates && confirmed && dates?.length === confirmed && dates.at(-1)) {
      // 整季同日上线且正片表、放送周期相符时，忽略另一来源预填的逐周档期。
      const batch = dates.every((d) => d === dates[0])
      airFix = { ...airFix, epDates: batch ? undefined :
        Object.fromEntries(Object.entries(airFix.epDates).filter(([ep]) => +ep <= confirmed)) }
    }
    const count = Math.max(0, ...Object.keys(airFix?.epDates ?? {}).map(Number),
      schedule ? schedule.reduce((last, d, i) => d ? i + 1 : last, 0) : 0)
    // 归档话数可能是换季时已放出的数量，新到的正片日期可以推翻它。
    const total = finite ?? reported
    // 旧版网络正片与数年后才开播的电视档不能按周串联。仅有已核实的独立档期才加第二条时间轴。
    const lastRecord = dateAt(schedule && [...schedule].reverse().find(Boolean))
    const detached = show.begin && Number.isFinite(lastRecord) && lastRecord + 90 * DAY_MS < show.begin
    const separate = (airFix?.broadcast || detached) && schedule?.some(Boolean)
    const dateOnly = disc && !show.periodKnown && schedule?.some(Boolean)
    const sameDay = show.begin && show.end && !show.periodKnown && jstDay(show.begin) === jstDay(show.end)
    // 首播的两个独立来源整年错位，且没有正片日或校正可以消解时，不凭错误年份生成整季周更。
    const gap = firstAirDate && show.begin ? Math.abs(dateAt(firstAirDate) - show.begin) / DAY_MS : 0
    const scheduleConflict = show.scheduleConflict || (!!(gap >= 360 && gap <= 372) &&
      !dates?.[0] && !airFix?.epDates?.[1] && !airFix?.advanceAt && !airFix?.lineupSeason)
    // 旧版只从当周视图保存的条目把当时的季度写作首播季。无新番表依据时不沿用该提示。
    const saved = bd.supplement?.[id] ?? history.timeline[id]
    const calendarOnly = !show.begin && !info?.lineupSeason && saved?.airWeekdayJst &&
      !saved.tags && !saved.officialSite && !saved.sourceType && !history.timeline[id]?.pack
    const combined: Show = {
      ...show, dates: schedule, firstAirDate: separate ? schedule?.find(Boolean) ?? firstAirDate : firstAirDate,
      // 已核实的电视档只给电视放送使用。较早的网络放送保留原来的日期。
      begin: separate || dateOnly ? undefined : show.begin,
      end: separate ? (total && count >= total ? lastRecord + DAY_MS - 1 : undefined) : show.end,
      broadcastAt: separate || dateOnly ? undefined : show.broadcastAt,
      singleDay: show.singleDay || !!sameDay,
      periodDays: !show.periodKnown ? inferredInterval(schedule) ?? show.periodDays : show.periodDays,
      epsTotal: total && total >= count ? total : undefined,
      airFix, scheduleConflict,
      image: show.image ?? lite?.i, score: show.score ?? lite?.r,
      lineupSeason: airFix?.lineupSeason ?? (announced.has(id) ? enh.upcoming?.season :
        info?.lineupSeason ?? (calendarOnly ? undefined : show.lineupSeason)),
    }
    fillRegularSlot(combined)
    // 放送方式的计算结果按对象缓存。修正周期时使用最终对象，避免首轮判断留在缓存中。
    const mode = releaseMode({ ...combined })
    if (mode === 'once' && !airFix?.broadcast) {
      if (show.periodDays !== 0) combined.broadcastAt = undefined
      combined.periodDays = 0
      // 日期已知而时刻未定的整批上线，按正片数合并为一个全天事件。
      if (!combined.begin && combined.epsTotal && combined.epsTotal > 1 && schedule?.[0] && schedule.length === 1)
        combined.dates = Array(combined.epsTotal).fill(schedule[0])
    } else if (!combined.periodDays && mode === 'multiple') {
      combined.periodDays = inferredInterval(schedule) ?? 7
      combined.periodKnown = false
    }
    combined.projectionEnd = scheduleConflict ? combined.begin ?? 0 :
      detached && !airFix?.broadcast ? lastRecord + DAY_MS - 1 : forecastLimit(combined, bd.t || now)
    map.set(id, combined)
  }
  return map
}

/** 账号收藏只用于补齐本人日历，不把私人库条目混入公共放送表。 */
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
