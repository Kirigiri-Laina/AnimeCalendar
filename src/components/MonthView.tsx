import { airText } from '../lib/airText'
import { releaseMode } from '../lib/release'
import { eventMatches, type ContinuityFilter } from '../lib/lineup'
import { statusLabel } from '../lib/collection'
import { useMemo, useState } from 'react'
import type { FriendsMap, Settings, Show, Tracking } from '../types'
import { hhmm, addDays, airDay, dayNumber, dayOrder } from '../lib/time'
import { airings, firstAirDay } from '../lib/airings'
import { epCountable, epLabel, evidence, hasTime, type Occurrence } from '../lib/schedule'
import { isTracked } from '../lib/progress'
import { displayName, t, wdFull, wdShort } from '../lib/i18n'
import Agenda from './Agenda'
import { epMark, epShort, moodOf } from './ShowCard'

export interface MonthCursor {
  y: number
  mo: number
  d?: number
}

interface Props {
  continuityFilter?: ContinuityFilter
  shows: Show[]
  tracking: Tracking
  settings: Settings
  now: number
  seasonStart: number
  archive?: boolean // 历史季度:不做已播灰显
  cursor: MonthCursor // 由 App 持有,工具条和键盘都能翻页
  onJumpDay?: (offset: number) => void // 点日期进入当日视图
  phone: boolean
  onSelect?: (offset: number) => void
  friendsMap: FriendsMap
  onOpen: (id: number, occurrence?: Occurrence) => void
}

interface Entry {
  show: Show
  occ: Occurrence
  minutes: number
  aired: boolean
}

interface Cell {
  y: number
  mo: number
  d: number
  out: boolean
  entries: Entry[]
  isToday: boolean
}

const LINES = 8 // 桌面每格写几部的片名,其余的点进当天看

/** 手机端点日期时保留月历，下面列出当天的逐集放送。 */
export default function MonthView({ shows, tracking, settings, now, archive, cursor, onJumpDay, onSelect, phone, onOpen, friendsMap, seasonStart, continuityFilter }: Props) {
  const today = airDay(now, settings) // 凌晨播的归前一天,与周、日视图同一套日界
  const [grown, setGrown] = useState<Set<string>>(new Set())

  const { cells, headWds } = useMemo(() => {
    const headWds = dayOrder(settings.weekStart)
    const first = addDays({ ...cursor, d: 1 }, 0)
    const lead = (first.wd - headWds[0] + 7) % 7
    const days = new Date(Date.UTC(cursor.y, cursor.mo, 0)).getUTCDate()

    const buckets = new Map<string, Entry[]>()
    const put = (key: string, e: Entry) => buckets.set(key, [...(buckets.get(key) ?? []), e])
    for (const a of airings(shows, first, days, settings, now)) {
      if (eventMatches(a.show, a.occ, continuityFilter))
        put(keyOf(a.day), { show: a.show, occ: a.occ, minutes: a.day.minutes, aired: !archive && a.aired })
    }
    // 只知道首播日、没有时刻的(yuc 有而 bangumi-data 没收录),放在首播那天
    for (const s of shows) {
      const d = hasTime(s) ? null : firstAirDay(s, settings)
      if (d) put(keyOf(d), { show: s, occ: { ep: 1, epEnd: 1, t: Date.UTC(d.y, d.mo - 1, d.d, 3) }, minutes: -1, aired: !archive && !s.upcoming && dayNumber(d) < dayNumber(today) })
    }

    const cells: Cell[] = []
    for (let i = -lead; i < days || cells.length % 7 !== 0; i++) {
      const { y, mo, d } = addDays(first, i)
      const out = mo !== cursor.mo
      const entries = out ? [] : (buckets.get(keyOf({ y, mo, d })) ?? []).sort((a, b) =>
        Number(a.minutes < 0) - Number(b.minutes < 0) || a.minutes - b.minutes || a.show.id - b.show.id)
      cells.push({ y, mo, d, out, entries, isToday: y === today.y && mo === today.mo && d === today.d })
    }
    return { cells, headWds }
  }, [cursor, shows, settings, now, today.y, today.mo, today.d, archive, continuityFilter])

  // 日期 → 相对今天的偏移(与日视图同一套深夜日界)
  const offsetOf = (c: Cell) => dayNumber(c) - dayNumber(today)

  const grow = (k: string) => setGrown((g) => new Set(g).add(k))

  /** 月视图按每一话算:这一话播了没看是深色,看过的变浅 */
  const monthMood = (e: Entry) => {
    const m = moodOf(e.show, tracking, now, e.aired)
    if (tracking.status[e.show.id] !== 'watching' || e.occ.broadcast) return m
    return !e.aired ? 'next' : (tracking.watched[e.show.id] ?? 0) >= e.occ.epEnd ? 'seen' : 'todo'
  }

  const episode = ({ show, occ }: Entry) => {
    if (occ.broadcast) return occ.ep === 1 ? 'TV' : '≈TV'
    if (releaseMode(show) === 'once') return t('单次')
    const mark = epMark(show, occ)
    const label = mark ? t(mark === 'final' ? '完结' : '首播') : epCountable(show, occ.t) ? epLabel(occ) : ''
    const kind = evidence(show, occ.ep)
    return (kind === 'estimated' ? '≈' : kind === 'review' ? '?' : '') + label
  }

  /** 每部一行片名,在追的有底色;写不下的按在看人数留下前几部,仍按时刻排 */
  const names = (c: Cell) => {
    let shown = c.entries
    if (shown.length > LINES + 1 && !grown.has(keyOf(c))) {
      const pop = (e: Entry) => (isTracked(tracking, e.show.id) ? Infinity : tracking.status[e.show.id] === 'dropped' ? -1 : (e.show.watchers ?? 0))
      const keep = new Set([...shown].sort((a, b) => pop(b) - pop(a)).slice(0, LINES))
      shown = shown.filter((e) => keep.has(e))
    }
    const rest = c.entries.length - shown.length
    return (
      <>
        {shown.map((e) => (
          <button
            key={`${e.show.id}-${e.occ.broadcast ? 'tv-' : ''}${e.occ.ep}`}
            className={`mg-entry${e.aired ? ' aired' : ''} m-${monthMood(e)}`}
            data-id={e.show.id}
            title={[displayName(e.show), releaseMode(e.show) === 'once' && t('一次性放送'), epShort(e.show, e.occ), e.minutes >= 0 && hhmm(e.minutes), airText(e.show, e.occ.ep, false, e.occ.broadcast), tracking.status[e.show.id] && t(statusLabel(tracking.status[e.show.id]))].filter(Boolean).join(' · ')}
            onClick={() => onOpen(e.show.id, e.occ)}
          >
            <span className="nm">{displayName(e.show)}</span>
            <span className="ep">{episode(e)}</span>
          </button>
        ))}
        {rest > 0 && (
          <button className="mg-rest" onClick={() => (onJumpDay ? onJumpDay(offsetOf(c)) : grow(keyOf(c)))}>
            {t('其余 {n} 部', { n: rest })}
          </button>
        )}
      </>
    )
  }

  if (phone) {
    const selected = cells.find((c) => !c.out && c.d === cursor.d) ?? cells.find((c) => !c.out && c.isToday) ?? cells.find((c) => !c.out)!
    const dayLabel = (c: Cell) => c.mo + '/' + c.d + ' · ' + wdFull(addDays(c, 0).wd)
    return <div className="phone-month">
      <div className="month-picker">
        {headWds.map((wd) => <b key={wd}>{wdShort(wd)}</b>)}
        {cells.map((c) => c.out ? <span key={keyOf(c)} /> : <button
          key={keyOf(c)} className={c.isToday ? 'today' : ''}
          aria-pressed={c === selected} aria-label={[dayLabel(c), c.entries.length || t('当天无更新')].join(' · ')}
          onClick={() => (onSelect ?? onJumpDay)?.(offsetOf(c))}>
          {c.d}<small>{c.entries.length || ''}</small>
        </button>)}
      </div>
      <Agenda entries={selected.entries} label={dayLabel(selected)} today={selected.isToday}
        onDay={() => onJumpDay?.(offsetOf(selected))}
        {...{ tracking, now, seasonStart, friendsMap, onOpen }} />
    </div>
  }

  return (
    <div>
      <div className="month-grid">
        {headWds.map((wd) => (
          <div key={wd} className="mg-head">
            {wdFull(wd)}
          </div>
        ))}
        {cells.map((c) => (
          <div key={keyOf(c)} className={`mg-cell${c.out ? ' out' : ''}${c.isToday ? ' today' : ''}`}>
            <div className="date">
              {onJumpDay && !c.out ? (
                <button className="mg-day" title={t('查看当天')} onClick={() => onJumpDay(offsetOf(c))}>
                  {c.d}
                </button>
              ) : (
                <span className="mg-day">{c.d}</span>
              )}
              {c.isToday ? <span className="today-mark">{t('今天')}</span> : null}
              {c.entries.length > 0 && <span className="mg-n">{c.entries.length}</span>}
            </div>
            {!c.out && names(c)}
          </div>
        ))}
      </div>
    </div>
  )
}

const keyOf = (c: { y: number; mo: number; d: number }) => `${c.y}-${c.mo}-${c.d}`
