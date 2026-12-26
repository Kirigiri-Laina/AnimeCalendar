import type { FriendsMap, Settings, Show, Tracking } from '../types'
import { dayOrder, hhmm } from '../lib/time'
import { t, wdFull } from '../lib/i18n'
import { seasonSlots } from '../lib/roster'
import ShowCard from './ShowCard'

export interface CardsProps {
  tracking: Tracking
  settings: Settings
  now: number
  seasonStart: number
  friendsMap: FriendsMap
  openId: number | null
  onOpen: (id: number) => void
}

/** 一部作品只占一张卡，按常规时刻排序。临时调整见日、周、月。 */
export default function SeasonView({ shows, ...props }: CardsProps & { shows: Show[] }) {
  const columns = seasonSlots(shows, props.settings, props.seasonStart)
  const group = (day: number) => {
    const entries = columns.get(day) ?? []
    return <section key={day} className={day ? 'season-column' : 'season-unknown'}>
      <h2>{day ? wdFull(day) : t('星期未定')} <small>{entries.length}</small></h2>
      <div className="season-cards">
        {entries.map(({ show, minutes }) => <ShowCard key={show.id} {...props} show={show}
          selected={show.id === props.openId} slot={minutes < 0 ? t('时间未定') : hhmm(minutes)} />)}
      </div>
    </section>
  }
  return <div className="season-grid">
    {dayOrder(props.settings.weekStart).map(group)}
    {columns.has(0) && group(0)}
  </div>
}
