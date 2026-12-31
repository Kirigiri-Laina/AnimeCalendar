export interface Selection<T extends string = string> {
  include: T[]
  exclude: T[]
}

export const unrestricted = <T extends string>(): Selection<T> => ({ include: [], exclude: [] })
export const isUnrestricted = (s: Selection) => !s.include.length && !s.exclude.length

export function choiceState<T extends string>(s: Selection<T>, key: T) {
  return s.exclude.includes(key) ? 'exclude' : s.include.includes(key) ? 'include' : 'neutral'
}

/** 只有清空两组选择才恢复「全部」。选满仍需要区分已分类和未分类的作品。 */
export function cycleChoice<T extends string>(s: Selection<T>, key: T): Selection<T> {
  const state = choiceState(s, key)
  if (state === 'neutral') return { ...s, include: [...s.include, key] }
  if (state === 'include') return { include: s.include.filter(k => k !== key), exclude: [...s.exclude, key] }
  return { ...s, exclude: s.exclude.filter(k => k !== key) }
}

export function matchesValue<T extends string>(s: Selection<T>, value: T | undefined) {
  if (value === undefined) return !s.include.length
  return !s.exclude.includes(value) && (!s.include.length || s.include.includes(value))
}

export function matchesTags(s: Selection, tags: string[] = []) {
  return !s.exclude.some(k => tags.includes(k)) && (!s.include.length || s.include.some(k => tags.includes(k)))
}

/** 数据源的原文保留在条目中。筛选时合并相同来源的不同写法。 */
export function sourceKey(raw: string) {
  const key = raw.replace(/\s+/g, '')
  if (/^(?:轻|輕)?小[说說](?:改(?:[编編](?:[动動][画畫])?)?)?$/.test(key)) return '小说改编动画'
  return key
}

export function sourceLabel(key: string) {
  return sourceKey(key).replace(/改编动画$/, '改').replace(/衍生动画$/, '衍生').replace(/^原创动画$/, '原创')
}

/** 翻页后仍可撤销之前的选择，包括当前没有匹配结果的项。 */
export function visibleChoices(counts: Map<string, number>, s: Selection, limit?: number) {
  const items = new Map([...counts].sort((a, b) => b[1] - a[1]).slice(0, limit))
  for (const key of [...s.include, ...s.exclude]) if (!items.has(key)) items.set(key, counts.get(key) ?? 0)
  return [...items]
}
