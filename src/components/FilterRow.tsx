import { t } from '../lib/i18n'
import { choiceState, cycleChoice, isUnrestricted, unrestricted, type Selection } from '../lib/selection'

interface Props<T extends string> {
  label: string
  value: Selection<T>
  change: (next: Selection<T>) => void
  chips: { key: T; text: string; title?: string; count: number }[]
}

export default function FilterRow<T extends string>({ label, chips, value, change }: Props<T>) {
  const all = isUnrestricted(value)
  return (
    <div className="fp-row" role="group" aria-label={label}>
      <span className="fp-t">{label}</span>
      <span className="fp-chips">
        <button className={all ? 'chip on' : 'chip'} aria-pressed={all}
          onClick={() => { if (!all) change(unrestricted()) }}>{t('全部')}</button>
        {chips.map(({ key, text, count, title }) => {
          const state = choiceState(value, key)
          const active = state !== 'neutral'
          const status = t(state === 'exclude' ? '已排除' : active ? '已选中' : '未选择')
          return (
            <button key={key} className={active ? 'chip on ' + state : 'chip'} title={title}
              aria-label={[text, count, status].join(' · ')} aria-pressed={active}
              onClick={() => change(cycleChoice(value, key))}>
              <span className="fp-mark" aria-hidden="true">{state === 'exclude' ? '−' : active ? '✓' : ''}</span>
              {text}<i>{count}</i>
            </button>
          )
        })}
      </span>
    </div>
  )
}
