import type { FriendsMap, Tracking } from '../types'
import type { Cell } from '../lib/week'
import type { Occurrence } from '../lib/schedule'
import { t } from '../lib/i18n'
import { hhmm } from '../lib/time'
import ShowCard from './ShowCard'

interface Props {
  entries: Cell[]
  label: string
  today: boolean
  onDay?: () => void
  tracking: Tracking
  now: number
  seasonStart: number
  friendsMap: FriendsMap
  onOpen: (id: number, occurrence?: Occurrence) => void
}

/** 周、月视图复用各自已经筛选的逐集排期，保留同日多次放送。 */
export default function Agenda({ entries, label, today, onDay, ...props }: Props) {
  return <div className="agenda">
    <h2>{label}{today && <em>{t('今天')}</em>}
      <button onClick={onDay}>{t('查看当天')} →</button>
    </h2>
    {!entries.length && <p>{t('当天无更新')}</p>}
    {entries.map(({ show, minutes, occ, aired }) => <ShowCard
      key={[show.id, occ?.broadcast, occ?.ep, occ?.t].join('-')}
      {...props} show={show} slot={minutes < 0 ? t('时间未定') : hhmm(minutes)}
      occ={occ} aired={aired}
    />)}
  </div>
}
