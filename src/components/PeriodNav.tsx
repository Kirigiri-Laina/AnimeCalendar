import { useState, type ReactNode } from 'react'
import type { View } from '../types'
import { monthTitle, t } from '../lib/i18n'
import { useEscape } from '../lib/keys'
import type { Period } from '../lib/period'
import { fmtSeason } from '../lib/seasons'
import { addDays, dayNumber } from '../lib/time'
import { useClickOutside } from '../lib/useClickOutside'
import Icon from './Icon'

interface Props {
  period: Period
  current: Period
  onPage: (delta: number) => void
  onToday: () => void
  calendar: (close: () => void) => ReactNode
}

const controls: Record<View, string[]> = {
  day: ['前一天', '后一天', '返回今天'],
  week: ['上周', '下周', '返回本周'],
  month: ['上月', '下月', '返回本月'],
  season: ['上一季', '下一季', '返回当季'],
}

function CloseOnEsc({ close }: { close: () => void }) {
  useEscape(close, false)
  return null
}

export default function PeriodNav({ period, current, onPage, onToday, calendar }: Props) {
  const [open, setOpen] = useState(false)
  useClickOutside(open, (el) => !!el.closest('.cal-wrap'), () => setOpen(false))
  const { view, first, after } = period
  const last = addDays(after, -1)
  const [prev, next, reset] = controls[view]
  const here = dayNumber(first) === dayNumber(current.first)
  const label = view === 'season' ? fmtSeason(period.season) : view === 'month' ? monthTitle(first.y, first.mo)
    : view === 'day' ? [first.y, first.mo, first.d].join('/')
    : t('{a}～{b}', { a: first.mo + '/' + first.d, b: last.mo + '/' + last.d })
  return (
    <div className="nav-in">
      <button className="arrow" aria-label={t(prev)} title={t(prev)} onClick={() => onPage(-1)}><Icon name="left" /></button>
      <span className="cal-wrap">
        <button className="m-title" title={t('选择日期')} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {label}<Icon name="down" size={14} />
        </button>
        {open && <div className="cal-pop">
          <CloseOnEsc close={() => setOpen(false)} />
          {calendar(() => setOpen(false))}
        </div>}
      </span>
      <button className="arrow" aria-label={t(next)} title={t(next)} onClick={() => onPage(1)}><Icon name="right" /></button>
      <span className="reset-slot">
        {!here && <button className="iconbtn" onClick={onToday}>{t(reset)}</button>}
      </span>
    </div>
  )
}
