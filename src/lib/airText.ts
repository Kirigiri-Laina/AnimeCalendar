import type { Show } from '../types'
import { evidence } from './schedule'
import { t } from './i18n'

const labels = {
  exact: '已记录',
  dated: '日期已记录，时刻按常规档推算',
  estimated: '预计',
  unknown: '时间未定',
  review: '来源有差异，待核实',
}

export function airText(show: Show, ep: number, short = false, broadcast?: boolean) {
  if (broadcast) return t(ep === 1 ? '电视放送' : '预计电视放送')
  const kind = evidence(show, ep)
  if (short && kind === 'dated') return t('预计时刻')
  if (short && kind === 'review') return t('待核实')
  return t(labels[kind])
}
