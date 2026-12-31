import { airText } from '../lib/airText'
import { releaseMode } from '../lib/release'
import type { ContinuityFilter } from '../lib/lineup'
import { statusLabel } from '../lib/collection'
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { FriendsMap, Settings, Show, Tracking } from '../types'
import { airDay, dayNumber, hhmm } from '../lib/time'
import { firstAirDay } from '../lib/airings'
import { epCountable, totalEps, type Occurrence } from '../lib/schedule'
import { behindCount, isTracked } from '../lib/progress'
import { displayName, getLang, subName, t, wdFull, wdShort } from '../lib/i18n'
import { UNKNOWN, buildWeek, type Cell, type OffShow } from '../lib/week'
import ShowCard, { Cover, epMark, moodOf, progressOf } from './ShowCard'
import Agenda from './Agenda'

interface Props {
  phone?: boolean
  continuityFilter?: ContinuityFilter
  layout: 'day' | 'week' // day = 七天标签加当天的表
  selDay: number | null // 日视图选中的是这周第几天,null = 今天
  onSelDay: (i: number) => void
  onJumpDay: (offset: number) => void
  shows: Show[]
  tracking: Tracking
  settings: Settings
  now: number
  seasonStart: number
  archive?: boolean // 历史季度:纯日历,不标已播、停更和当前时间
  upcoming?: boolean // 下季前瞻:不显示日期和今天;日期待定的作品单独列在表下
  friendsMap: FriendsMap
  weekOffset: number // 由 App 持有,工具条和键盘都能翻页
  openId?: number | null // 侧栏正在显示的那部,在表里描边
  onOpen: (id: number, occurrence?: Occurrence) => void
}

export default function WeekView({
  phone,
  layout,
  continuityFilter,
  selDay,
  onSelDay,
  onJumpDay,
  shows,
  tracking,
  settings,
  now,
  seasonStart,
  archive,
  upcoming,
  friendsMap,
  weekOffset,
  openId,
  onOpen,
}: Props) {
  const live = !archive && !upcoming
  const showToday = live && weekOffset === 0

  const { rows, off, ended, noDay, dayHeads, todayWd, nowEff } = useMemo(
    () => buildWeek({ shows, tracking, settings, now, archive, upcoming, weekOffset, continuityFilter }),
    [shows, tracking, settings, now, archive, upcoming, weekOffset, continuityFilter],
  )

  // 当前时间线插在第一个晚于现在的时刻之前,横穿整张表
  const nowIdx = (() => {
    const i = rows.findIndex((r) => r.minutes > nowEff)
    return i === -1 ? rows.length : i
  })()

  // 打开本周时把"现在"滚到视野上部,前后都看得见
  const nowRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!showToday || (phone && layout === 'week')) return
    const mark = nowRef.current
    const box = mark?.closest<HTMLElement>('.view-area')
    if (!mark || !box) return
    const top = (el: Element) => el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
    const head = [...box.querySelectorAll<HTMLElement>('.wg-dayhead.today, .dt-days, .dt-head')].reduce((h, el) => h + el.offsetHeight, 0)
    // 从尽量早的一行开始显示,"现在"要在视野上部六成以内;比当天第一行还早时,从"现在"开始
    const near = [...box.querySelectorAll('.week-grid .wg-time, .dt-row')].map(top).filter((y) => top(mark) - y < (box.clientHeight - head) * 0.6)
    box.scrollTop = Math.max(0, Math.min(top(mark), ...near) - head)
  }, [showToday, layout, phone])

  // 版面不超过 640 像素时(见 styles.css),格子里只有封面,宽度随列宽变化,约为版面的八分之一
  const [coverWidth, setCoverWidth] = useState<number>()
  useEffect(() => {
    const box = document.querySelector('.view-area')
    if (!box) return
    const ro = new ResizeObserver(([e]) => setCoverWidth(e.contentRect.width > 640 ? undefined : Math.round(e.contentRect.width / 80) * 10))
    ro.observe(box)
    return () => ro.disconnect()
  }, [])

  // 中文的星期名分成“周”和数字两段,手机上标签窄,只显示数字
  const dayName = (wd: number) =>
    getLang().startsWith('zh') ? (
      <>
        <i>{wdFull(wd).slice(0, -wdShort(wd).length)}</i>
        {wdShort(wd)}
      </>
    ) : (
      wdFull(wd)
    )

  const days = dayHeads.map((h) => h.wd)
  const sel = selDay === null ? todayWd : dayHeads[selDay].wd
  const sections = useRef(new Map<number, HTMLElement>())
  useEffect(() => {
    if (!phone || layout !== 'week') return
    sections.current.get(sel)?.scrollIntoView({ block: 'start' })
  }, [phone, layout, sel, weekOffset])
  const offNote = ({ ended, next }: OffShow) =>
    ended ? t('已完结') : next ? t('下次更新 {d}', { d: `${next.mo}/${next.d}` }) : t('下次更新时间未定')
  // 日视图只列到所选那天为止已经首播的"时间未定"番剧
  const ofDay = (wd: number) => {
    const n = dayHeads.find((h) => h.wd === wd)!.n
    return rows.flatMap((r) => r.cells.get(wd) ?? []).filter((c) => c.from === undefined || c.from <= n)
  }
  /** 一周放两次的番有两格 */
  const keyOf = (c: Cell) => `${c.show.id}-${c.occ?.broadcast ? 'tv-' : ''}${c.occ?.ep ?? ''}`
  /** 下季卡片上的首播日;和所在列不是同一天(先行放送)时把星期也写上 */
  const premiere = (show: Show, col?: number) => {
    const d = upcoming ? firstAirDay(show, settings) : null
    return d ? `${d.mo}/${d.d}${col && d.wd !== col ? ` ${wdFull(d.wd)}` : ''}` : undefined
  }
  const card = (c: Cell, wd: number) => (
    <ShowCard
      key={keyOf(c)}
      premiere={premiere(c.show, wd)}
      show={c.show}
      tracking={tracking}
      now={now}
      seasonStart={seasonStart}
      archive={archive}
      friendsMap={friendsMap}
      occ={c.occ}
      aired={c.aired}
      selected={c.show.id === openId}
      coverWidth={coverWidth}
      onOpen={onOpen}
    />
  )

  const nowRow = (
    <div className="wg-row" key="now">
      <div className="wg-now-time" data-m={nowEff + 0.5} data-now ref={nowRef} title={t('当前时间')}>
        {hhmm(nowEff)}
      </div>
      {days.map((wd) => (
        <div key={wd} className={`wg-now${wd === todayWd ? ' today' : ''}`} />
      ))}
    </div>
  )

  if (phone && layout === 'week') {
    const groups = dayHeads.map((h) => ({ ...h, entries: ofDay(h.wd) }))
    return <div className="phone-week">
      <div className="day-strip">
        {groups.map(({ wd, label, entries }, i) => (
          <button key={wd} aria-pressed={wd === sel} className={showToday && wd === todayWd ? 'today' : ''}
            onClick={() => { onSelDay(i); sections.current.get(wd)?.scrollIntoView({ block: 'start' }) }}>
            <b>{wdShort(wd)}</b><span>{label}</span><small>{entries.length || '–'}</small>
          </button>
        ))}
      </div>
      {groups.map(({ wd, n, label, entries }) => <section key={wd}
        ref={(el) => { if (el) sections.current.set(wd, el); else sections.current.delete(wd) }}>
        <Agenda entries={entries} label={label + ' · ' + wdFull(wd)} today={showToday && wd === todayWd}
          onDay={() => onJumpDay(n - dayNumber(airDay(now, settings)))}
          {...{ tracking, now, seasonStart, friendsMap, onOpen }} />
      </section>)}
    </div>
  }

  // 日视图可在同周内快速切换日期。
  if (layout === 'day') {
    const all = ofDay(sel)
    const nowAt = showToday && sel === todayWd ? all.findIndex((c) => c.minutes > nowEff) : -2
    const nowLine = (
      <div className="dt-now" data-m={nowEff + 0.5} data-now ref={nowRef}>
        <span>{hhmm(nowEff)}</span>
      </div>
    )
    return (
      <div className="dt">
        <div className="dt-days">
          {dayHeads.map((h, i) => (
            <button key={h.wd} aria-pressed={h.wd === sel} className={`${h.wd === sel ? 'on' : ''}${showToday && h.wd === todayWd ? ' today' : ''}`} onClick={() => onSelDay(i)}>
              <b>{phone ? wdShort(h.wd) : dayName(h.wd)}</b>
              <span>{h.label}</span>
            </button>
          ))}
        </div>
        <div className="dt-head">
          <span>{t('时刻')}</span>
          <span className="l">{t('片名')}</span>
          <span>{t('话数')}</span>
          <span>{t('评分')}</span>
          <span>{t('观看进度')}</span>
        </div>
        {all.map((c, i) => {
          const s = c.show
          const mk = c.occ && epMark(s, c.occ)
          const behind = behindCount(s, tracking, now)
          const mine = isTracked(tracking, s.id)
          const prog = progressOf(s, tracking, now)
          const ep = c.occ && !c.occ.broadcast && epCountable(s, c.occ.t) ? (c.occ.epEnd > c.occ.ep ? t('第 {a}～{b} 话', { a: c.occ.ep, b: c.occ.epEnd }) : t('第 {n} 话', { n: c.occ.ep })) : ''
          const end = releaseMode(s) === 'once' ? t('一次性放送') : mk ? t(mk === 'final' ? '完结' : '首播') : ''
          const status = tracking.status[s.id]
          const my = behind > 0 ? <em>{t('未观看 {n} 话', { n: behind })}</em>
            : status === 'watching' ? t('已看至第 {n} 话', { n: tracking.watched[s.id] ?? 0 })
            : status ? t(statusLabel(status)) : null
          return (
            <Fragment key={keyOf(c)}>
              {i === nowAt && nowLine}
              <button data-m={c.minutes < 0 ? UNKNOWN : c.minutes} data-id={s.id} className={`dt-row${c.aired && behind === 0 ? ' aired' : ''}${mine ? ' mine' : ''}${s.id === openId ? ' sel' : ''} m-${moodOf(s, tracking, now, c.aired)}`} style={prog?.style} title={prog?.tip} onClick={() => onOpen(s.id, c.occ ?? undefined)}>
                <span className="dt-t">{c.minutes >= 0 ? hhmm(c.minutes) : t('未定')}
                  {c.occ && <small className="air-proof" title={airText(s, c.occ.ep, false, c.occ.broadcast)}>{airText(s, c.occ.ep, true, c.occ.broadcast)}</small>}
                </span>
                <span className="dt-n">
                  <Cover show={s} />
                  <span>
                    <b>{displayName(s)}</b>
                    <i>{subName(s)}</i>
                    <span className="dt-sub">
                      {[ep, end].filter(Boolean).join(' · ')}
                      {my && (ep || end) ? ' · ' : ''}
                      {my}
                    </span>
                  </span>
                </span>
                <span>
                  {ep}
                  {end && <i>{end}</i>}
                </span>
                <span>{s.score ? s.score.toFixed(1) : ''}</span>
                <span>{my}</span>
              </button>
            </Fragment>
          )
        })}
        {all.length === 0 ? <div className="dt-none">{t('当天无更新')}</div> : nowAt === -1 && nowLine}
      </div>
    )
  }

  return (
    <>
      <div className="week-grid">
        <div className="wg-corner" />
        {dayHeads.map((h) => {
          const isToday = showToday && h.wd === todayWd
          return (
            <button key={h.wd} title={t('查看当天')} onClick={() => onJumpDay(h.n - dayNumber(airDay(now, settings)))} className={`wg-dayhead${isToday ? ' today' : ''}`}>
              <div className="d1">{wdFull(h.wd)}</div>
              {live && (
                <div className="d2">
                  {h.label}
                  {isToday && <span className="today-mark"> · {t('今天')}</span>}
                </div>
              )}
            </button>
          )
        })}

        {rows.map(({ minutes, cells }, i) => (
          <Fragment key={minutes}>
            {showToday && i === nowIdx && nowRow}
            <div className="wg-row">
              <div data-m={minutes} className="wg-time">{minutes === UNKNOWN ? t('未定') : hhmm(minutes)}</div>
              {days.map((wd) => (
                <div key={wd} className={`wg-cell${showToday && wd === todayWd ? ' today' : ''}`}>
                  {cells.get(wd)?.map((c) => card(c, wd))}
                </div>
              ))}
            </div>
          </Fragment>
        ))}
        {showToday && nowIdx === rows.length && nowRow}
      </div>

      {off.length > 0 && (
        <Extra title={`${t('本周无更新')} · ${t('{n} 部', { n: off.length })}`}>
          {off.map((o) => (
            <ShowCard key={o.show.id} show={o.show} tracking={tracking} now={now} seasonStart={seasonStart} friendsMap={friendsMap} note={offNote(o)} selected={o.show.id === openId} onOpen={onOpen} />
          ))}
        </Extra>
      )}
      {ended.length > 0 && (
        <Extra title={`${t('本季已完结')} · ${t('{n} 部', { n: ended.length })}`}>
          {ended.map((s) => (
            <ShowCard key={s.id} show={s} tracking={tracking} now={now} seasonStart={seasonStart} friendsMap={friendsMap} note={totalEps(s) ? t('全 {n} 话', { n: totalEps(s)! }) : t('已完结')} selected={s.id === openId} onOpen={onOpen} />
          ))}
        </Extra>
      )}
      {noDay.length > 0 && (
        <Extra title={t(upcoming ? '日期待定' : '放送时间未知')}>
          {noDay.map((s) => (
            <ShowCard key={s.id} show={s} tracking={tracking} now={now} seasonStart={seasonStart} archive={archive} friendsMap={friendsMap} premiere={premiere(s)} selected={s.id === openId} onOpen={onOpen} />
          ))}
        </Extra>
      )}
    </>
  )
}

/** 日历下面的附加清单:本周停更 / 已完结 / 日期待定 */
function Extra({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="week-extra">
      <div className="week-extra-t">{title}</div>
      <div className="week-extra-list">{children}</div>
    </div>
  )
}
