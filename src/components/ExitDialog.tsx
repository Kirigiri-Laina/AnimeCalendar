import { useEffect, useRef, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { nativeApp } from '../lib/native'
import { hasPending, prepareExit, type ExitResult } from '../lib/exit'
import type { SyncEngine } from '../lib/sync'
import type { LocalStore } from '../lib/store'
import { t } from '../lib/i18n'

export default function ExitDialog({ engine, local, blocked }: { engine: SyncEngine; local: LocalStore; blocked: boolean }) {
  const installing = useRef(blocked)
  installing.current = blocked
  const [status, setStatus] = useState<ExitResult | 'saving' | 'error' | null>(null)
  const open = useRef(false)
  const attempt = useRef(0)
  const close = async (skip = false) => {
    const n = ++attempt.current
    open.current = true
    setStatus('saving')
    const result = await prepareExit(engine, skip ? 'off' : local.get().settings.exitSync)
    if (n !== attempt.current) return
    if (result !== 'ready') return setStatus(result)
    try {
      await getCurrentWindow().destroy()
    } catch {
      setStatus('error')
    }
  }
  const cancel = () => {
    attempt.current++
    open.current = false
    setStatus(null)
  }
  useEffect(() => {
    if (!nativeApp) {
      const before = (e: BeforeUnloadEvent) => {
        if (hasPending(engine.get())) {
          e.preventDefault()
          e.returnValue = ''
        }
      }
      window.addEventListener('beforeunload', before)
      return () => window.removeEventListener('beforeunload', before)
    }
    let active = true
    const dispose = getCurrentWindow().onCloseRequested((e) => {
      if (!active) return
      e.preventDefault()
      if (!open.current && !installing.current) void close()
    })
    return () => { active = false; void dispose.then((stop) => stop()) }
  }, [engine, local])
  if (!status) return null
  const text = status === 'saving' ? t('正在保存并检查同步状态…')
    : status === 'disk' ? t('本地保存失败，请检查磁盘空间和写入权限后重试。')
    : status === 'switching' ? t('账号切换尚未完成，请稍后重试。')
    : status === 'error' ? t('无法关闭窗口，请重试。')
    : status === 'timeout' ? t('同步超时，未完成的更改已保留在本机。')
    : t('同步未完成。离线退出会保留本机记录，下次连接后可继续同步。')
  return (
    <div className="overlay exit-overlay" role="alertdialog" aria-modal="true" aria-label={t('退出应用')}>
      <div className="modal exit-modal">
        <h2 className="modal-t">{t('退出应用')}</h2>
        <p>{text}</p>
        <div className="set-row">
          <button className="iconbtn" autoFocus onClick={cancel}>{t('取消')}</button>
          {(status === 'timeout' || status === 'pending') && <button className="iconbtn" onClick={() => void close(true)}>{t('离线退出')}</button>}
          {status !== 'saving' && <button className="iconbtn accent" onClick={() => void close()}>{t('重试')}</button>}
        </div>
      </div>
    </div>
  )
}
