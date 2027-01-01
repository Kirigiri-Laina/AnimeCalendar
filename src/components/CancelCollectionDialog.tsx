import { useLayoutEffect, useRef } from 'react'
import type { cancellationDetails } from '../lib/collection'
import { t } from '../lib/i18n'
import { useEscape } from '../lib/keys'

interface Props {
  name: string
  details: ReturnType<typeof cancellationDetails>
  mode: 'local' | 'unsent' | 'gone' | 'online' | 'offline'
  username: string
  cancel: () => void
  apply: (visit: boolean) => void
}

export default function CancelCollectionDialog({ name, details, mode, username, cancel, apply }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEscape(cancel)
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const { watched, rate, tags, comment, privateOnly, draft, conflict } = details
  const records = [
    watched > 0 && t('已看 {n} 话', { n: watched }),
    rate > 0 && t('我的评分 {n}/10', { n: rate }),
    tags > 0 && t('{n} 个标签', { n: tags }),
    comment && t('已写吐槽'),
    privateOnly && t('仅自己可见'),
  ].filter((item): item is string => typeof item === 'string')
  return <dialog ref={dialog} className="modal exit-modal collection-check" aria-labelledby="remove-title"
    aria-describedby="remove-effects" onCancel={cancel}>
    <h2 className="modal-t" id="remove-title">{t('取消收藏《{name}》？', { name })}</h2>
    <div id="remove-effects">
      {records.length > 0 && <p className="collection-records">{records.map(item => <span key={item}>{item}</span>)}</p>}
      {records.length > 0 && <p>{t('已保存的记录会保留在本机。')}</p>}
      {mode === 'gone' && <p>{t('Bangumi 上已没有这条收藏。')}</p>}
      {mode === 'unsent' && <p>{t('这条收藏尚未上传，取消后不会提交到 Bangumi。')}</p>}
      {mode === 'online' && <p>{t('请在 Bangumi 网站上用 @{user} 取消收藏。也可以稍后在「设置 → 同步」中处理。', { user: username })}</p>}
      {mode === 'offline' && <p>{t('当前无法同步。取消后可在联网并登录时前往「设置 → 同步」处理。')}</p>}
      {conflict && mode !== 'gone' && <p>{t('这部作品仍有同步冲突，可在「设置 → 同步」中处理。')}</p>}
      {draft && <p className="draft-warning">{t('尚未保存的修改会丢失。')}</p>}
    </div>
    <div className="set-row">
      <button className="iconbtn" autoFocus onClick={cancel}>{t('保留收藏')}</button>
      {mode === 'online' ? <>
        <button className="iconbtn" onClick={() => apply(false)}>{t('仅在本地取消')}</button>
        <button className="iconbtn accent" onClick={() => apply(true)}>{t('前往 Bangumi')}</button>
      </> : <button className="iconbtn accent" onClick={() => apply(false)}>{t('确认取消')}</button>}
    </div>
  </dialog>
}
