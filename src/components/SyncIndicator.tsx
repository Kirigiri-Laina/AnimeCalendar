import { useEffect, useState, useSyncExternalStore } from 'react'
import type { SyncState } from '../lib/sync'
import { getDisk, subscribeDisk } from '../lib/persistence'
import { t } from '../lib/i18n'

export function useOnline() {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const check = () => setOnline(navigator.onLine)
    window.addEventListener('online', check)
    window.addEventListener('offline', check)
    return () => {
      window.removeEventListener('online', check)
      window.removeEventListener('offline', check)
    }
  }, [])
  return online
}

export default function SyncIndicator({ sync, online, onOpen }: { sync: SyncState; online: boolean; onOpen: () => void }) {
  const disk = useSyncExternalStore(subscribeDisk, getDisk)
  const { account, waiting, failed, conflicts, busy, error } = sync
  const fail = disk.failed || disk.unavailable
  const issue = failed.length || conflicts.length || fail || error || account?.invalid
  const count = waiting + failed.length
  const text = fail ? t('存储异常') : !account ? t('登录') : conflicts.length ? t('待选择 {n}', { n: conflicts.length })
    : busy ? t('正在同步…') : !online ? t('离线') : !account.token || account.invalid ? t('本机模式') : failed.length ? t('上传失败')
    : error ? t('同步未完成') : waiting ? t('待上传') : disk.saving ? t('正在保存…') : sync.at ? t('已同步') : t('同步')
  return (
    <button className={`sync-indicator${issue ? ' warn' : busy ? ' busy' : online && account?.token && sync.at && !count ? ' ok' : ''}`}
      onClick={onOpen} title={sync.at ? t('上次同步：{t}', { t: new Date(sync.at).toLocaleString() }) : text}>
      <span className="sync-dot" />{text}{count > 0 && <b>{count}</b>}
    </button>
  )
}
