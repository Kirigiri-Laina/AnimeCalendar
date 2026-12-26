import { useRef } from 'react'
import type { FriendsMap, Settings, Show, Tracking } from '../types'
import { dayOrder, hhmm, md } from '../lib/time'
import { premiereTime } from '../lib/lineup'
import { jstDay, releaseMode } from '../lib/release'
import { t, wdFull, wdShort } from '../lib/i18n'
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
export default function SeasonView({ shows, phone, ...props }: CardsProps & { shows: Show[]; phone?: boolean }) {
  const regular: Show[] = [], once: Show[] = []
  const top = useRef<HTMLDivElement>(null)
  const single = useRef<HTMLElement>(null)
  for (const s of shows) (releaseMode(s) === 'once' ? once : regular).push(s)
  const columns = seasonSlots(regular, props.settings, props.seasonStart)
  const weekdays = dayOrder(props.settings.weekStart)
  const sections = useRef(new Map<number, HTMLElement>())
  once.sort((a, b) => (premiereTime(a) ?? Infinity) - (premiereTime(b) ?? Infinity) || a.id - b.id)
  const group = (day: number) => {
    const entries = columns.get(day) ?? []
    if (phone && !entries.length) return null
    return <section key={day} className={day ? 'season-column' : 'season-unknown'}
      ref={(el) => { if (el) sections.current.set(day, el); else sections.current.delete(day) }}>
      <h2>{day ? wdFull(day) : t('星期未定')} <small>{entries.length}</small></h2>
      <div className="season-cards">
        {entries.map(({ show, minutes }) => <ShowCard key={show.id} {...props} show={show}
          selected={show.id === props.openId} slot={minutes < 0 ? t('时间未定') : hhmm(minutes)} />)}
      </div>
    </section>
  }
  return <>
    {!!regular.length && !!once.length && <div ref={top} className="season-jump">
      <span>{t('按星期排列')} <b>{regular.length}</b></span>
      <button onClick={() => single.current?.scrollIntoView({ block: 'start' })}>
        {t('一次性放送')} <b>{once.length}</b> ↓
      </button>
    </div>}
    {phone && !!regular.length && <div className="day-strip season-days">
      {weekdays.map((wd) => <button key={wd} disabled={!columns.get(wd)?.length} aria-label={wdFull(wd)}
        onClick={() => sections.current.get(wd)?.scrollIntoView({ block: 'start' })}>
        <b>{wdShort(wd)}</b><small>{columns.get(wd)?.length || '–'}</small>
      </button>)}
    </div>}
    <div className="season-grid">
    {regular.length > 0 && weekdays.map(group)}
    {columns.has(0) && group(0)}
    {once.length > 0 && <section ref={single} className="season-unknown season-once">
      <h2>{t('一次性放送')} <small>{once.length} · {t('日本日期')}</small>
        {!!regular.length && <button onClick={() => top.current?.scrollIntoView({ block: 'start' })}>{t('回到周表')} ↑</button>}
      </h2>
      <div className="season-cards">
        {once.map((show) => {
          const when = premiereTime(show)
          return <ShowCard key={show.id} {...props} show={show} selected={show.id === props.openId}
            slot={when === undefined ? t('时间未定') : md(jstDay(when))} />
        })}
      </div>
    </section>}
    </div>
  </>
}
