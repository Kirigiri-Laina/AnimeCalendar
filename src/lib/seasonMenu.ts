import type { DdGroup } from '../components/Dropdown'
import { t } from './i18n'
import { moveDay, quarter, quarterDay } from './period'
import { fmtSeason, fmtSeasonShort } from './seasons'

export const FIRST_FULL_SEASON = '201401'

/** 当季、下季由放送日决定。换季后立即提供上一季的入口，无需等待归档。 */
export function seasonMenu(current: string, next: string, selected: string,
                           indexed: Iterable<string> = [], archived: string[] = []) {
  const history = new Set<string>()
  for (let day = quarterDay(FIRST_FULL_SEASON); quarter(day) < current; day = moveDay(day, 'season', 1)) {
    history.add(quarter(day))
  }
  // 早期只有零星记录，沿用已有的时间轴索引和归档，不补齐缺失的季度。
  for (const key of [...archived, ...indexed]) {
    if (key < FIRST_FULL_SEASON && key < current) history.add(key)
  }

  const groups: DdGroup[] = [{ options: [
    { value: current, label: fmtSeason(current) + t('（当季）') },
    { value: next, label: fmtSeason(next) + t('（下季）') },
  ] }]
  // 临时入口只出现在当前菜单，不能改变历史列表或统计图的可跳转范围。
  if (selected !== current && selected !== next && !history.has(selected)) {
    groups.push({ options: [{ value: selected, label: fmtSeason(selected) + t('（浏览中）'), title: fmtSeason(selected) }] })
  }

  const keys = [...history].sort().reverse()
  let row: DdGroup | undefined
  for (const key of keys) {
    const year = key.slice(0, 4)
    if (row?.label !== year) {
      row = { label: year, options: [] }
      groups.push(row)
    }
    row.options.unshift({ value: key, label: fmtSeasonShort(key), title: fmtSeason(key) })
  }
  return { groups, keys: [next, current, ...keys] }
}
