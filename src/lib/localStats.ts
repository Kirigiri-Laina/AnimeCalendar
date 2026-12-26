import type { Show, Tracking } from '../types'
import type { LibItem, Library } from './bgm'
import { STATUS_TO_TYPE } from './reconcile'

/** 收藏字段取当前账号的本机副本。搁置和仅从课表隐藏的收藏仍计入 Bangumi 统计。 */
export function localLibrary(cached: Library | null, tracking: Tracking, lookup: (id: number) => Show | undefined): Library | null {
  const saved = new Map(cached?.items.map((item) => [item.id, item]))
  const ids = new Set([...saved.keys(), ...Object.keys(tracking.status).map(Number)])
  if (!cached && !ids.size) return null
  const items: LibItem[] = []
  for (const id of ids) {
    const prior = saved.get(id)
    const status = tracking.status[id]
    if (!status && !tracking.cancelled[id] && prior?.type !== 4 && !cached?.partial) continue
    const type = (status ? STATUS_TO_TYPE[status] : prior?.type) as LibItem['type']
    if (!type) continue
    const show = prior ? undefined : lookup(id)
    const edit = Math.max(0, ...Object.values(tracking.edited[id] ?? {}))
    const metadata = prior ?? {
      id, name: show?.nameJp || '#' + id, nameCn: show?.nameCn || show?.nameJp || '#' + id,
      date: show?.firstAirDate || null, eps: show?.epsTotal ?? 0, score: show?.score ?? 0,
      total: 0, image: show?.image ?? '', tags: [], at: '',
    }
    items.push({ ...metadata, type, rate: tracking.rates[id] ?? 0, ep: tracking.watched[id] ?? 0,
      at: edit > 0 ? new Date(edit).toISOString().slice(0, 10) : metadata.at })
  }
  return { items, partial: cached?.partial ?? true, fetchedAt: cached?.fetchedAt ?? 0 }
}
