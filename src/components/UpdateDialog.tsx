import { t } from '../lib/i18n'
import { useEscape } from '../lib/keys'
import type { UpdateRelease } from '../lib/update'

export default function UpdateDialog({ release, onLater, onSkip }: {
  release: UpdateRelease
  onLater: () => void
  onSkip: () => void
}) {
  useEscape(onLater)
  const hasDirectFile = !!release.downloadName
  return <div className="overlay prefs-overlay update-overlay" onClick={(event) => event.target === event.currentTarget && onLater()}>
    <div className="modal update-modal" role="alertdialog" aria-modal="true" aria-labelledby="update-title">
      <h2 id="update-title" className="modal-t">{t('发现新版本 {v}', { v: release.version })}</h2>
      <p>{t(hasDirectFile ? '可下载适用于当前设备的更新。' : '请打开 GitHub 发布页面下载适用于当前设备的安装包。')}</p>
      {release.notes && <a className="set-sub update-notes" href={release.releaseUrl} target="_blank" rel="noreferrer">{t('查看更新内容')}</a>}
      <div className="set-row update-actions">
        <button className="iconbtn" onClick={onLater}>{t('稍后')}</button>
        <button className="iconbtn" onClick={onSkip}>{t('跳过此版本')}</button>
        <a className="iconbtn accent" href={release.downloadUrl} target="_blank" rel="noreferrer">{t('下载更新')}</a>
      </div>
    </div>
  </div>
}
