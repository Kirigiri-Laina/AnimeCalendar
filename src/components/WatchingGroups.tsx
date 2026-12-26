import type { Show } from '../types'
import { t } from '../lib/i18n'
import { premiereSeason } from '../lib/lineup'
import type { Period } from '../lib/period'
import { interruption } from '../lib/recorded'
import { finishedWatching, offTitle, type Group, type Groups } from '../lib/roster'
import { dateOnly, nextEpisode } from '../lib/schedule'
import { airDay } from '../lib/time'
import type { CardsProps } from './SeasonView'
import ShowCard from './ShowCard'

type Props = CardsProps & { period: Period; groups: Groups; searching: boolean }

export default function WatchingGroups({ period, groups, searching, ...props }: Props) {
  const labels: Partial<Record<Group, string>> = period.view === 'season' ? { other: '其他在看' } : {
    off: offTitle[period.view], ended: '已完结 · 待补番', future: '尚未开播', unknown: '放送信息未知',
  }
  const note = (s: Show, group: Group) => {
    if (group === 'other') return premiereSeason(s) === undefined ? t('季度未定') : undefined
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
  // 同一时段内保留手动开合。切换视图、时段、搜索状态或默认偏好时重新应用初始状态。
  const expanded = props.settings.expandWatchingGroups
  const resetKey = [period.view, period.lo, searching, expanded].join('-')
  return <div className="watch-groups" key={resetKey}>
    {(Object.keys(labels) as Group[]).map((group) => {
      const list = groups[group]
      if (!list.length) return null
      return <details key={group} className="watch-group" data-group={group} open={expanded || searching}>
        <summary>{t(labels[group]!)} <span>{t('{n} 部', { n: list.length })}</span></summary>
        <div className="week-extra-list">
          {list.map((show) => <ShowCard key={show.id} {...props} show={show}
            selected={show.id === props.openId} note={note(show, group)} />)}
        </div>
      </details>
    })}
  </div>
}
