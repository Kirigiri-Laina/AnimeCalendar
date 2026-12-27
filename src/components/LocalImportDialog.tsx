import { useEffect, useMemo, useRef, useState } from 'react'
import type { BgmAccount } from '../types'
import { pullCollections, verifyToken } from '../lib/bgm'
import { readLocalProfile } from '../lib/persistence'
import { t } from '../lib/i18n'
import { useEscape } from '../lib/keys'
import { canImportItem, importFieldLabel, importFieldValue, importIdentityMatches, prepareLocalImport, selectedImportPatch, type ImportCandidate } from '../lib/localImport'
import type { Field } from '../lib/reconcile'
import type { PushPatch } from '../lib/outbox'
import Icon from './Icon'

interface Props {
  account: BgmAccount
  nameOf: (id: number) => string
  onClose: () => void
  onImport: (changes: { id: number; patch: PushPatch }[]) => Promise<void>
}

export default function LocalImportDialog({ account, nameOf, onClose, onImport }: Props) {
  const [items, setItems] = useState<ImportCandidate[]>([])
  const [selected, setSelected] = useState<Record<number, Field[]>>({})
  const [unresolved, setUnresolved] = useState(0)
  const [loading, setLoading] = useState(true)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [missing, setMissing] = useState(false)
  const nameRef = useRef(nameOf)
  nameRef.current = nameOf
  useEscape(onClose)

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const local = await readLocalProfile()
        if (!alive) return
        if (!local) { setMissing(true); return }
        const identity = await verifyToken(account.token)
        if (!importIdentityMatches(account, identity)) throw Error('Account mismatch')
        const remote = await pullCollections(account, 'full', () => alive, () => {})
        if (!alive) return
        const result = prepareLocalImport(local, remote.rows, !remote.partial, nameRef.current)
        setItems(result.items)
        setSelected(Object.fromEntries(result.items.map((item) => [item.id, item.fields])))
        setUnresolved(result.unresolved)
      } catch (reason) {
        if (alive) setError(reason instanceof Error ? reason.message : String(reason))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [account.id, account.token, account.username])

  const ready = useMemo(() => items.flatMap((item) => {
    const fields = new Set(selected[item.id] ?? [])
    return canImportItem(item, fields) ? [{ id: item.id, patch: selectedImportPatch(item, fields) }] : []
  }), [items, selected])

  const toggle = (id: number, field: Field, enabled: boolean) => setSelected((current) => {
    const fields = new Set(current[id] ?? [])
    if (enabled) fields.add(field)
    else fields.delete(field)
    return { ...current, [id]: [...fields] }
  })

  const apply = async () => {
    if (!ready.length || working) return
    setWorking(true)
    setError('')
    try {
      await onImport(ready)
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setWorking(false)
    }
  }

  return <div className="overlay prefs-overlay local-import-overlay" onClick={(event) => event.target === event.currentTarget && !working && onClose()}>
    <div className="modal local-import-modal" role="dialog" aria-modal="true" aria-label={t('导入本机账号记录')}>
      <button className="close" onClick={onClose} disabled={working} aria-label={t('关闭')}><Icon name="close" /></button>
      <h2 className="modal-t">{t('导入本机账号记录')}</h2>
      <p className="set-note">{t('导入规则说明')}</p>
      {loading ? <div className="st-empty">{t('正在核对本机账号和 Bangumi 收藏…')}</div> : missing ?
        <div className="st-empty">{t('尚未创建本机账号')}</div> : error && !items.length ?
          <div role="alert" className="set-sub err">{/Account mismatch/.test(error) ? t('令牌属于另一个账号，请先退出当前账号。') : error}</div> : <>
            {unresolved > 0 && <p className="set-sub err">{t('有 {n} 条本机收藏无法确认远端状态，已从导入预览中排除。', { n: unresolved })}</p>}
            {!items.length && <div className="st-empty">{t('没有可导入的差异')}</div>}
            <div className="local-import-list">
              {items.map((item) => {
                const picked = new Set(selected[item.id] ?? [])
                return <article className="local-import-item" key={item.id}>
                  <h3>{item.name} <small>#{item.id}</small></h3>
                  {item.remote === null && <p className="set-sub">{t('Bangumi 尚未收藏此作品，选择收藏状态后才会创建收藏。')}</p>}
                  {item.fields.map((field) => {
                    const value = item.patch[field]
                    const remote = item.remote?.[field] ?? (field === 'tags' ? [] : field === 'comment' ? '' : field === 'private' ? false : 0)
                    const valid = item.remote !== null || field === 'type'
                    return <label className="local-import-field" key={field}>
                      <input type="checkbox" checked={picked.has(field)} disabled={!valid || working}
                        onChange={(event) => toggle(item.id, field, event.target.checked)} />
                      <span className="local-import-values">
                        <b>{t(importFieldLabel(field))}</b>
                        <span>{t('本机')}: {importFieldValue(field, value)} <i>→</i> {t('Bangumi')}: {item.remote ? importFieldValue(field, remote) : t('尚无收藏')}</span>
                      </span>
                    </label>
                  })}
                </article>
              })}
            </div>
            {error && <p role="alert" className="set-sub err">{error}</p>}
          </>}
      <div className="set-row local-import-actions">
        <button className="iconbtn" disabled={working} onClick={onClose}>{t('取消')}</button>
        {!loading && !missing && <button className="iconbtn accent" disabled={!ready.length || working} onClick={() => void apply()}>
          {t(working ? '正在导入…' : '导入选中字段')} · {ready.length}
        </button>}
      </div>
    </div>
  </div>
}
