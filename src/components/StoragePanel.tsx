import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Settings } from '../types'
import { t } from '../lib/i18n'
import { android, nativeApp } from '../lib/native'
import { diskUsage, showDirectory, getDisk, subscribeDisk, setCoverPolicy, flushDisk, type DiskUsage } from '../lib/persistence'

const size = (bytes: number) => bytes < 1048576 ? Math.ceil(bytes / 1024) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB'

export default function StoragePanel({ settings, onChange }: {
  settings: Settings; onChange: (patch: Partial<Settings>) => void
}) {
  const [usage, setUsage] = useState<DiskUsage>()
  const [error, setError] = useState(false)
  const [working, setWorking] = useState(false)
  const disk = useSyncExternalStore(subscribeDisk, getDisk)
  const refresh = async (job?: () => Promise<unknown>) => {
    setError(false)
    setWorking(true)
    try {
      await job?.()
      setUsage(await diskUsage())
    } catch {
      setError(true)
    } finally {
      setWorking(false)
    }
  }
  useEffect(() => { if (nativeApp) void refresh() }, [])
  if (!nativeApp) return <div className="set-note">{t('本地存储仅在应用内可用。')}</div>
  return <>
    {disk.unavailable && <p className="err">{t('本地数据库无法读取。请检查数据目录后重新打开应用。')}</p>}
    {disk.failed && <div className="set-row err">{t('本地保存失败，请检查磁盘空间和写入权限后重试。')}
      <button className="iconbtn" onClick={() => void refresh(flushDisk)}>{t('重试')}</button>
    </div>}
    {usage && <div className="disk-usage">
      <div>{t('公开数据')}<b>{size(usage.public)}</b></div>
      <div>{t('个人数据与偏好')}<b>{size(usage.personal)}</b></div>
      <div>{t('封面缓存')}<b>{size(usage.images)}</b></div>
    </div>}
    <div className="set-row">
      <span className="lbl">{t('封面上限')}</span>
      <select aria-label={t('封面上限')} value={settings.imageLimit} disabled={working}
        onChange={(e) => {
          const limit = +e.target.value
          void refresh(async () => {
            await setCoverPolicy(limit)
            onChange({ imageLimit: limit })
            await flushDisk()
          })
        }}>
        {[0, 64, 128, 256, 512, 1024].map((n) =>
          <option key={n} value={n}>{n ? n + ' MB' : t('不缓存')}</option>)}
      </select>
      <button className="iconbtn" disabled={working || !usage?.count}
        onClick={() => void refresh(() => setCoverPolicy(settings.imageLimit, true))}>
        {t('清空封面')}
      </button>
    </div>
    <p className="set-note">{t('只缓存浏览过的封面。达到上限后优先清除最久未使用的图片。')}</p>
    <div className="set-row">
      {!android && <button className="iconbtn" disabled={working} onClick={() => void refresh(showDirectory)}>{t('打开数据目录')}</button>}
      <button className="iconbtn" disabled={working} onClick={() => void refresh()}>{t('刷新用量')}</button>
    </div>
    {!android && usage && <p className="set-sub dir-path">{usage.directory}</p>}
    {android && <p className="set-sub">{t('数据保存在应用专用目录。卸载会删除本机记录和未同步的改动。')}</p>}
    {error && <p className="set-sub err">{t('存储操作失败，请检查磁盘空间和权限。')}</p>}
    <p className="set-note">{t('个人数据按账号分开保存在本机 SQLite 数据库中，未单独加密。访问令牌不写入数据库。')}</p>
  </>
}
