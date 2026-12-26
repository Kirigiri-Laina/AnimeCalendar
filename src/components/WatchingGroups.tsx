import type { Show } from '../types'
import { t } from '../lib/i18n'
import type { Period } from '../lib/period'
import { interruption } from '../lib/recorded'
import { finishedWatching, offTitle, type Group, type Groups } from '../lib/roster'
import { dateOnly, nextEpisode } from '../lib/schedule'
import { airDay } from '../lib/time'
import type { CardsProps } from './SeasonView'
import ShowCard from './ShowCard'

export default function WatchingGroups({ period, groups, ...props }: CardsProps & { period: Period; groups: Groups }) {
  const labels: Record<Group, string> = {
    off: offTitle[period.view], ended: '已完结 · 待补番', future: '尚未开播', unknown: '放送信息未知',
  }
  const note = (s: Show, group: Group) => {
    if (finishedWatching(s, props.tracking)) return t('已看完 · 确认状态')
    const pause = interruption(s, period.lo, period.hi)
    const state = pause ? t(pause.kind === 'paused' ? '暂停放送' : '延期') : ''
    if (group === 'ended') return t('已完结')
    if (group === 'unknown') return t('待核实')
    const next = nextEpisode(s, period.hi)
    if (!next) return state || t('下次更新时间未定')
    const day = airDay(next.t, props.settings)
    const date = dateOnly(s, next.ep, next.broadcast) || [day.y, day.mo, day.d].join('/')
    return [state, t('下次更新 {d}', { d: date })].filter(Boolean).join(' · ')
  }
  return <div className="watch-groups">
    {(Object.keys(labels) as Group[]).map((group) => {
      const list = groups[group]
      if (!list.length) return null
      return <details key={group} className="watch-group" data-group={group} open>
        <summary>{t(labels[group])} <span>{t('{n} 部', { n: list.length })}</span></summary>
        <div className="week-extra-list">
          {list.map((show) => <ShowCard key={show.id} {...props} show={show}
            selected={show.id === props.openId} note={note(show, group)} />)}
        </div>
      </details>
    })}
  </div>
}
