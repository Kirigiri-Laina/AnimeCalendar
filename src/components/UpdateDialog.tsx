import { t } from '../lib/i18n'
import { useEscape } from '../lib/keys'
import { android } from '../lib/native'
import type { AppUpdate } from '../lib/useAppUpdate'

declare const __APP_VERSION__: string

function message(error?: string) {
  switch (error) {
    case 'disk': return t('本地保存失败，请检查磁盘空间和写入权限后重试。')
    case 'switching': return t('账号切换尚未完成，请稍后重试。')
    case 'network': return t('下载失败，请检查网络连接后重试。')
    case 'invalid': return t('更新包未通过签名或完整性校验，已停止安装。')
    case 'storage': return t('无法写入更新文件，请检查可用空间和应用目录权限。')
    case 'permission': return t('请允许追番日历安装应用后重试。')
    case 'cancelled': return t('已取消安装，可稍后重试。')
    case 'restore': return t('自动还原失败，请从发布页下载应用并手动替换。')
    default: return t('安装未完成，请重试或手动下载。')
  }
}

export default function UpdateDialog({ update }: { update: AppUpdate }) {
  const { release, locked, status, progress, error, install, dismiss } = update
  const later = () => dismiss(false)
  useEscape(later)
  if (!release) return null
  const downloading = status === 'downloading'
  const percent = progress && Math.floor(100 * progress.received / progress.total)
  const text = status === 'failed' ? message(error)
    : status === 'pending' ? t('尚有改动未同步，已保存在本机。可重试同步或继续安装。')
    : status === 'saving' ? t('正在保存并检查同步状态…')
    : status === 'installing' ? t('正在启动安装程序…')
    : downloading ? (percent === 100 ? t('正在校验更新包…') : t('正在下载更新…'))
    : !release.inApp ? t('请打开 GitHub 发布页面下载适用于当前设备的安装包。')
    : android ? t('安装时需在 Android 系统中确认。首次更新可能需要允许安装应用。')
    : t('更新前会保存本机记录，安装后自动重启应用。')
  return <div className="overlay prefs-overlay update-overlay" onClick={(event) => event.target === event.currentTarget && later()}>
    <div className="modal update-modal" role="alertdialog" aria-modal="true" aria-labelledby="update-title" aria-describedby="update-status">
      <h2 id="update-title" className="modal-t">{t('发现新版本 {v}', { v: release.version })}</h2>
      <div className="update-meta">
        {t('当前版本 {v}', { v: __APP_VERSION__ })}
        {release.size && <span>{(release.size / 1048576).toFixed(1)} MB</span>}
        <a href={release.releaseUrl} target="_blank" rel="noreferrer">{t('查看更新内容')}</a>
      </div>
      {release.notes && <div className="update-summary">{release.notes}</div>}
      <p role="status" id="update-status">{text}</p>
      {downloading && <div className="update-progress">
        <progress max={100} value={percent} aria-label={t('正在下载更新…')} />
        {percent != null && <span>{percent}%</span>}
      </div>}
      {status === 'failed' && <a className="update-manual" href={release.releaseUrl} target="_blank" rel="noreferrer">{t('手动下载')}</a>}
      <div className="set-row update-actions">
        <button className="iconbtn" autoFocus disabled={locked} onClick={later}>{t('稍后')}</button>
        {status === 'pending'
          ? <button className="iconbtn" onClick={() => install(true)}>{t('保留改动并安装')}</button>
          : <button className="iconbtn" disabled={locked} onClick={() => dismiss(true)}>{t('跳过此版本')}</button>}
        {!release.inApp
          ? <a className="iconbtn accent" href={release.downloadUrl} target="_blank" rel="noreferrer">{t('下载更新')}</a>
          : !downloading && <button className="iconbtn accent" disabled={locked} onClick={() => install()}>
            {status === 'ready' ? t('立即安装') : status === 'pending' || status === 'failed' ? t('重试') : t('立即更新')}
          </button>}
      </div>
    </div>
  </div>
}
