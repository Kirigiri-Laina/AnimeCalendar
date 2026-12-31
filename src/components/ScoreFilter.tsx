import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { t } from '../lib/i18n'
import { FULL_SCORE_RANGE, hasScoreFilter, parseScore, SCORE_PRESETS, type ScoreRange } from '../lib/score'
import Icon from './Icon'

type Bound = keyof ScoreRange
type Edit = { bound: Bound; text: string; original: number }
interface Props {
  range: ScoreRange
  change: (patch: Partial<ScoreRange>) => void
}

export default function ScoreFilter({ range, change }: Props) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [edit, setEdit] = useState<Edit | null>(null)
  const [open, setOpen] = useState(false)
  const [cursor, setCursor] = useState(-1)
  const allowed = (bound: Bound, n: number) => bound === 'repMin' ? n <= range.repMax : n >= range.repMin
  const typed = edit && parseScore(edit.text)
  const error = !edit || !edit.text.trim() ? '' : typed == null ? t('请输入 0 到 10 之间的分数') :
    !allowed(edit.bound, typed) ? t('下限不能高于上限') : ''

  useLayoutEffect(() => {
    if (!open || !menu.current) return
    const list = menu.current
    const reveal = () => list.scrollIntoView({ block: 'nearest' })
    reveal()
    window.addEventListener('resize', reveal)
    return () => window.removeEventListener('resize', reveal)
  }, [open, edit?.bound])

  useLayoutEffect(() => {
    if (cursor >= 0) menu.current?.children[cursor]?.scrollIntoView({ block: 'nearest' })
  }, [cursor])

  const close = () => {
    setOpen(false)
    setCursor(-1)
    setEdit(null)
  }

  const update = (text: string) => {
    if (!edit) return
    setEdit({ ...edit, text })
    setOpen(false)
    setCursor(-1)
    const n = parseScore(text)
    // 例如把 7 改为 11 时，中途输入的 1 不能在校验失败后成为新下限。
    const value = n !== undefined && allowed(edit.bound, n) ? n : edit.original
    if (value !== range[edit.bound]) change({ [edit.bound]: value })
  }

  const pick = (bound: Bound, n: number) => {
    if (!allowed(bound, n)) return
    change({ [bound]: n })
    input.current?.blur()
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>, bound: Bound) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
      const step = e.key === 'ArrowDown' ? 1 : -1
      const count = SCORE_PRESETS.length
      let index = cursor < 0 && step < 0 ? 0 : cursor
      for (let i = 0; i < count; i++) {
        index = (index + step + count) % count
        if (allowed(bound, SCORE_PRESETS[index])) {
          setCursor(index)
          break
        }
      }
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (open && cursor >= 0) pick(bound, SCORE_PRESETS[cursor])
      else if (error) e.currentTarget.select()
      else e.currentTarget.blur()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      if (edit) change({ [bound]: edit.original })
      e.currentTarget.blur()
    }
  }

  const field = (bound: Bound) => {
    const active = edit?.bound === bound
    const expanded = active && open
    const label = t(bound === 'repMin' ? '评分下限' : '评分上限')
    const listId = id + bound + '-list'
    return (
      <div className="score-field">
        <label htmlFor={id + bound}>{bound === 'repMin' ? '≥' : '≤'}</label>
        <input ref={active ? input : undefined} type="text" inputMode="decimal" autoComplete="off" enterKeyHint="done" id={id + bound}
          role="combobox" aria-label={label} aria-expanded={expanded} aria-autocomplete="list"
          aria-controls={expanded ? listId : undefined} aria-describedby={id + '-hint'}
          aria-activedescendant={expanded && cursor >= 0 ? listId + cursor : undefined}
          aria-invalid={active && !!error} value={active ? edit.text : String(range[bound])}
          onFocus={e => {
            setEdit({ bound, text: e.currentTarget.value, original: range[bound] })
            setCursor(-1)
            setOpen(true)
            e.currentTarget.select()
          }}
          onClick={() => setOpen(true)} onChange={e => update(e.currentTarget.value)}
          onBlur={close} onKeyDown={e => onKey(e, bound)} />
        <Icon name="down" size={14} />
        {expanded && (
          <div ref={menu} id={listId} role="listbox" aria-label={label} className="dd-menu score-options"
            onMouseDown={e => e.preventDefault()}>
            {SCORE_PRESETS.map((value, index) => {
              const disabled = !allowed(bound, value)
              const selected = range[bound] === value
              const cls = disabled ? ' disabled' : (selected ? ' on' : '') + (cursor === index ? ' focus' : '')
              return <div key={value} role="option" id={listId + index} aria-disabled={disabled}
                aria-selected={selected} className={'dd-opt' + cls}
                onClick={() => pick(bound, value)}>{value.toFixed(1)}</div>
            })}
          </div>
        )}
      </div>
    )
  }

  const all = !hasScoreFilter(range)
  return (
    <div className="fp-row fp-score" role="group" aria-label={t('评分')}>
      <span className="fp-t">{t('评分')}</span>
      <div className="score-controls">
        <span className="fp-chips">
          <button type="button" className={all ? 'chip on' : 'chip'} aria-pressed={all}
            onClick={() => { close(); change(FULL_SCORE_RANGE) }}>{t('不限')}</button>
        </span>
        {field('repMin')}
        {field('repMax')}
      </div>
      <span className={'fp-hint' + (error ? ' invalid' : '')} id={id + '-hint'} aria-live="polite">
        {error || t('按评分人数加权计算')}
      </span>
    </div>
  )
}
