import type { AppUpdate } from '../lib/useAppUpdate'
import Icon from './Icon'
import StoragePanel from './StoragePanel'
import { android, nativeApp } from '../lib/native'
import { getDisk, readLocalProfile, subscribeDisk } from '../lib/persistence'
import { hasPending } from '../lib/exit'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { getPublicState, subscribePublic } from '../lib/publicData'
import { fmtSeason } from '../lib/seasons'
import Dropdown from './Dropdown'
import type { BgmAccount, Settings } from '../types'
import { friendErrorText, type FriendError } from '../lib/friends'
import { LANGS, t, wdFull } from '../lib/i18n'
import { useEscape } from '../lib/keys'
import { THEMES } from '../lib/store'
import type { SyncState } from '../lib/sync'
import type { pendingCancellations } from '../lib/collection'
import type { Conflict } from '../lib/reconcile'
import { conflictField, conflictValue, syncLines } from '../lib/syncText'

/** Bangumi 各域名登录互不相通,按自己常用的点 */
export const BGM_DOMAINS = ['bgm.tv', 'bangumi.tv', 'chii.in']

declare const __APP_VERSION__: string

const sections = {
  general: '通用', timetable: '日历', account: '账号', sync: '同步', friends: '好友', public: '公开数据', storage: '存储', about: '关于',
}
type Section = keyof typeof sections

function Check({ label, checked, change, disabled }: {
  label: string; checked: boolean; change: (v: boolean) => void; disabled?: boolean
}) {
  return <label className="pref-check"><span>{label}</span>
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => change(e.target.checked)} />
  </label>
}

interface Props {
  appUpdate: AppUpdate
  settings: Settings
  friendErrors: Record<string, FriendError['kind']>
  account: BgmAccount | null
  initial: Section
  sync: SyncState
  online: boolean
  cancellations: ReturnType<typeof pendingCancellations>
  expandCancellations: boolean
  onVisitCancellation: (id: number) => void
  onRestoreCancellation: (id: number) => void
  nameOf: (id: number) => string
  onLogin: (token: string, remember: boolean) => Promise<void>
  onUseLocal: (remember: boolean) => Promise<void>
  onChangeLocalAvatar: (avatar: string | undefined) => Promise<void>
  onImportLocal: () => void
  onRefreshPublic: (rebuild?: boolean) => Promise<void>
  onLogout: (erase: boolean) => Promise<void>
  onSyncNow: () => void
  onResolve: (c: Conflict, side: 'local' | 'remote') => void
  onResolveAll: (side: 'local' | 'remote') => void
  onChange: (patch: Partial<Settings>) => void
  onExportIcs: (share?: boolean) => Promise<void>
  onAbout: (historyOnly?: boolean) => void
  onHelp: () => void
  onClose: () => void
}

export default function SettingsPanel({
  appUpdate,
  settings,
  friendErrors,
  account,
  initial,
  sync,
  online,
  cancellations,
  expandCancellations,
  onVisitCancellation,
  onRestoreCancellation,
  nameOf,
  onLogin,
  onUseLocal,
  onChangeLocalAvatar,
  onImportLocal,
  onRefreshPublic,
  onLogout,
  onSyncNow,
  onResolve,
  onResolveAll,
  onChange,
  onExportIcs,
  onAbout,
  onHelp,
  onClose,
}: Props) {
  useEscape(() => confirm ? setConfirm(null) : onClose())
  const { phase, catalog, changedFiles } = useSyncExternalStore(subscribePublic, getPublicState, getPublicState)
  const report = catalog?.report
  const [section, setSection] = useState<Section>(initial)
  const [remember, setRemember] = useState(!!account?.remember)
  const [localRemember, setLocalRemember] = useState(false)
  const [hasLocalProfile, setHasLocalProfile] = useState(false)
  const [confirm, setConfirm] = useState<'leave' | 'erase' | null>(null)
  const [localConfirm, setLocalConfirm] = useState(false)
  const [failure, setFailure] = useState(false)
  const [exporting, setExporting] = useState(false)
  const exportCalendar = async (share: boolean) => {
    setExporting(true)
    try { await onExportIcs(share) } finally { setExporting(false) }
  }
  const disk = useSyncExternalStore(subscribeDisk, getDisk)
  const localAccount = account?.kind === 'local'
  const onlineAccount = account?.kind !== 'local' && !!account?.token && !account.invalid
  const remind = online && cancellations.length > 0
  const locked = sync.busy || sync.switching
  useEffect(() => { setSection(initial) }, [initial])
  useEffect(() => { setRemember(!!account?.remember) }, [account?.id, account?.remember])
  useEffect(() => { setConfirm(null); setLocalConfirm(false) }, [account?.id, account?.kind])
  useEffect(() => {
    if (!nativeApp || section !== 'account') return
    let alive = true
    void readLocalProfile().then((profile) => {
      if (!alive) return
      setHasLocalProfile(!!profile)
      setLocalRemember(!!profile?.profile.remember)
    }).catch(() => {})
    return () => { alive = false }
  }, [section, account?.id])
  useEffect(() => {
    setConfirm(null); setToken(''); setLoginErr(''); setFailure(false)
    document.querySelector('.prefs-page')?.scrollTo(0, 0)
  }, [section])
  const [name, setName] = useState('')
  const [token, setToken] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [loginErr, setLoginErr] = useState('')

  const resolveAll = (side: 'local' | 'remote') => {
    const ask =
      side === 'local'
        ? '全部保留本机？{n} 项记录将以本机内容覆盖 Bangumi，无法撤销。'
        : '全部保留 Bangumi？{n} 项记录将以 Bangumi 内容覆盖本机，无法撤销。'
    if (window.confirm(t(ask, { n: sync.conflicts.length }))) onResolveAll(side)
  }

  const addFriend = () => {
    const n = name.trim()
    if (!n || settings.friends.includes(n)) return
    onChange({ friends: [...settings.friends, n] })
    setName('')
  }

  const doLogin = async () => {
    const tok = token.trim()
    if (!tok || verifying) return
    setVerifying(true)
    setLoginErr('')
    try {
      await onLogin(tok, remember)
      setToken('')
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setLoginErr(
        /Account mismatch/.test(msg) ? t('令牌属于另一个账号，请先退出当前账号。')
          : /credential|keychain|vault|database|SQLite/i.test(msg) ? t('无法保存账号，请检查系统凭据库和本地存储。')
          : /40[13]/.test(msg)
          ? t('令牌无效或已过期')
          : /HTTP 5\d\d/.test(msg)
            ? t('Bangumi 服务暂不可用，请稍后重试')
            : t('无法验证令牌，请检查网络连接后重试'),
      )
    } finally {
      setVerifying(false)
    }
  }

  const leave = async (erase: boolean) => {
    setFailure(false)
    if (erase && (hasPending(sync) || locked)) return
    try {
      await onLogout(erase)
      setRemember(false)
      setConfirm(null)
    } catch {
      setFailure(true)
    }
  }
  const useLocal = async (keep: boolean) => {
    setFailure(false)
    setVerifying(true)
    try {
      await onUseLocal(keep)
      setHasLocalProfile(true)
      setLocalRemember(keep)
      setRemember(keep)
      setLocalConfirm(false)
    } catch {
      setFailure(true)
    } finally {
      setVerifying(false)
    }
  }
  const chooseAvatar = async (file?: File) => {
    if (!file || !file.type.startsWith('image/')) return
    setVerifying(true)
    try {
      const image = await createImageBitmap(file)
      const side = 256
      const scale = Math.min(1, side / Math.max(image.width, image.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(image.width * scale))
      canvas.height = Math.max(1, Math.round(image.height * scale))
      const context = canvas.getContext('2d')
      if (!context) throw Error('Canvas unavailable')
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      image.close()
      const data = canvas.toDataURL('image/webp', 0.82)
      await onChangeLocalAvatar(data)
    } catch {
      setFailure(true)
    } finally {
      setVerifying(false)
    }
  }
  const restoreAvatar = async () => {
    setFailure(false)
    setVerifying(true)
    try { await onChangeLocalAvatar(undefined) }
    catch { setFailure(true) }
    finally { setVerifying(false) }
  }
  const status = <>
    {account && <div className="profile-card">
      <img src={account.avatar || './icon.svg'} alt="" />
      <div><b>{localAccount ? t('本机账号') : account.nickname}</b><small>{localAccount ? t('仅此设备') : `@${account.username} · ${onlineAccount ? t('已登录') : t('本机模式')}`}</small></div>
      {onlineAccount && <button className="iconbtn" disabled={locked} onClick={onSyncNow}>
        {t(sync.busy ? '正在同步…' : '立即同步')}
      </button>}
    </div>}
    {syncLines(sync, nameOf).map((line, i) =>
      <div key={i} className={`set-sub${line.err ? ' err' : ''}`}>
        {line.text}
        {line.detail && <details><summary>{t('详细信息')}</summary>{line.detail}</details>}
      </div>)}
  </>

  return (
    <div className="overlay prefs-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal prefs-modal" role="dialog" aria-modal="true" aria-label={t('设置')}>
        <button className="close" onClick={onClose} aria-label={t('关闭')}><Icon name="close" /></button>
        <nav className="prefs-nav" aria-label={t('设置')}>
          <h2 className="modal-t">{t('设置')}</h2>
          {(Object.keys(sections) as Section[]).map((tab) => (
            <button key={tab} aria-current={section === tab ? 'page' : undefined} onClick={() => setSection(tab)}>
              {t(sections[tab])}
              {tab === 'sync' && remind && <span className="removal-dot" title={t('待取消收藏')} />}
              {tab === 'sync' && hasPending(sync) && <b>{sync.waiting + sync.failed.length + sync.conflicts.length}</b>}
            </button>
          ))}
        </nav>
        <section className="prefs-page" key={section}>
        <h2>{t(sections[section])}</h2>
        {section === 'general' && <>
        <h3 className="set-h">{t('显示')}</h3>
        <div className="set-row">
          <span className="lbl">{t('主题')}</span>
          <span className="seg small">
            {THEMES.map(([k, label]) => (
              <button key={k} className={settings.theme === k ? 'on' : ''} onClick={() => onChange({ theme: k })}>
                {t(label)}
              </button>
            ))}
          </span>
        </div>

        <div className="set-row">
          <span className="lbl">{t('语言')}</span>
          <span className="seg small">
            {LANGS.map(([k, label]) => (
              <button key={k} className={settings.lang === k ? 'on' : ''} onClick={() => onChange({ lang: k })}>
                {label}
              </button>
            ))}
          </span>
        </div>

        <h3 className="set-h">{t('启动与视图')}</h3>
        <div className="set-row">
          <span className="lbl">{t('启动页面')}</span>
          <span className="seg small" data-setting="startPage">
            {(['mine', 'broadcast', 'last'] as const).map((scope, i) =>
              <button key={scope} className={settings.startPage === scope ? 'on' : ''}
                onClick={() => onChange({ startPage: scope })}>{t(['我的追番', '放送日历', '上次浏览'][i])}</button>)}
          </span>
        </div>
        {(['personalView', 'broadcastView'] as const).map((key) => (
          <div className="set-row" key={key}>
            <span className="lbl">{t(key === 'personalView' ? '我的追番默认视图' : '放送日历默认视图')}</span>
            <span className="seg small" data-setting={key}>
              {(['day', 'week', 'month', 'season'] as const).map((view, i) =>
                <button key={view} className={settings[key] === view ? 'on' : ''}
                  onClick={() => onChange({ [key]: view })}>{t(['日', '周', '月', '季'][i])}</button>)}
            </span>
          </div>
        ))}
        <div className="set-row">
          <span className="lbl" id="watching-groups-label">{t('我的追番补充分组')}</span>
          <span className="seg small" role="group" aria-labelledby="watching-groups-label" data-setting="expandWatchingGroups">
            {[false, true].map((expanded) => (
              <button key={String(expanded)} className={settings.expandWatchingGroups === expanded ? 'on' : ''}
                aria-pressed={settings.expandWatchingGroups === expanded}
                onClick={() => onChange({ expandWatchingGroups: expanded })}>
                {t(expanded ? '默认展开' : '默认折叠')}
              </button>
            ))}
          </span>
        </div>
        <p className="set-sub">{t('适用于日、周、月和季视图。搜索时自动展开匹配的分组。')}</p>
        <Check label={t('记住放送日历筛选条件')} checked={settings.rememberFilters}
          change={(rememberFilters) => onChange({ rememberFilters })} />
        <h3 className="set-h">{t('数据')}</h3>
        <div className="set-row">
          <span className="lbl">{t('导出')}</span>
          <button className="iconbtn" disabled={exporting} onClick={() => void exportCalendar(false)}>
            {t('导出追番日历（.ics）')}
          </button>
          {android && <button className="iconbtn" disabled={exporting} onClick={() => void exportCalendar(true)}>{t('分享日历')}</button>}
        </div>
        {nativeApp && <>
          <h3 className="set-h">{t('版本更新')}</h3>
          <div className="set-row app-version">
            <span className="lbl">{t('当前版本 {v}', { v: __APP_VERSION__ })}</span>
            <button className="iconbtn" disabled={appUpdate.status === 'checking' || appUpdate.locked}
              onClick={() => void appUpdate.check(true)}>
              {appUpdate.status === 'checking' ? t('正在检查更新…')
                : appUpdate.status === 'downloading' ? t('正在下载更新…') : t('检查更新')}
            </button>
            <button className="iconbtn" onClick={() => onAbout(true)}>{t('更新记录')}</button>
          </div>
          <div role="status" className="set-sub">{appUpdate.status === 'current' ? t('已是最新版本')
            : appUpdate.status === 'offline' ? t('检查失败，请检查网络连接后重试。') : null}</div>
          <Check label={t('自动检查新版本')} checked={settings.checkUpdates}
            change={(checkUpdates) => onChange({ checkUpdates })} />
          <Check label={t('自动在后台下载更新')} checked={settings.checkUpdates && settings.autoDownload}
            disabled={!settings.checkUpdates} change={(autoDownload) => onChange({ autoDownload })} />
          <p className="set-sub">{t('仅在确认后安装。关闭自动检查不影响公开数据更新。')}</p>
        </>}
        <button className="iconbtn" onClick={onHelp}>{t('应用使用说明')}</button>

        </>}
        {section === 'timetable' && <>
        <div className="set-row"><span className="lbl">{t('时区')}</span>
          <span className="seg small">
            <button className={settings.tzMode === 'local' ? 'on' : ''} onClick={() => onChange({ tzMode: 'local' })}>{t('本地时间')}</button>
            <button className={settings.tzMode === 'jst' ? 'on' : ''} onClick={() => onChange({ tzMode: 'jst' })}>{t('日本时间')}</button>
          </span>
        </div>
        <div className="set-row">
          <span className="lbl">{t('每周起始日')}</span>
          <span className="seg small">
            <button className={settings.weekStart === 1 ? 'on' : ''} onClick={() => onChange({ weekStart: 1 })}>
              {wdFull(1)}
            </button>
            <button className={settings.weekStart === 7 ? 'on' : ''} onClick={() => onChange({ weekStart: 7 })}>
              {wdFull(7)}
            </button>
          </span>
        </div>

        <div className="set-row">
          <span className="lbl">{t('凌晨时段')}</span>
          <span className="seg small">
            <button
              className={settings.lateNightCutoff > 0 ? 'on' : ''}
              onClick={() => settings.lateNightCutoff === 0 && onChange({ lateNightCutoff: 2 })}
            >
              {t('计入前一天')}
            </button>
            <button
              className={settings.lateNightCutoff === 0 ? 'on' : ''}
              onClick={() => onChange({ lateNightCutoff: 0 })}
            >
              {t('按实际日期')}
            </button>
          </span>
          {settings.lateNightCutoff > 0 && (
            <Dropdown
              className="cut-sel"
              title={t('计入前一天的截止时间')}
              value={String(settings.lateNightCutoff)}
              onChange={(v) => onChange({ lateNightCutoff: +v })}
              groups={[{ options: [1, 2, 3, 4, 5, 6].map((h) => ({ value: String(h), label: t('{h}:00 之前（最晚显示为 {e}:59）', { h, e: 23 + h }) })) }]}
            />
          )}
        </div>

        </>}
        {section === 'friends' && <>
        {localAccount && <p className="set-note">{t('本机账号暂不提供好友功能。')}</p>}
        {!account && <p className="set-note">{t('登录后添加的好友会保存在当前账号下。')}</p>}
        <div className="set-row">
          <span className="lbl">{t('用户名')}</span>
          <span className="friend-add">
            <input
              value={name}
              placeholder={t('Bangumi 用户名')}
              title={t('用户名为个人主页链接的末段')}
              disabled={localAccount}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addFriend()}
            />
            <button className="iconbtn" disabled={localAccount} onClick={addFriend}>
              {t('添加')}
            </button>
          </span>
        </div>
        {settings.friends.map((f) => (
          <div key={f} className="friend-item">
            <button className="rm" onClick={() => onChange({ friends: settings.friends.filter((x) => x !== f) })}>
              ✕
            </button>
            <span>{f}</span>
            {friendErrors[f] && <span className="err">{t(friendErrorText(friendErrors[f]))}</span>}
          </div>
        ))}

        </>}
        {section === 'public' && <>
        <Check label={t('启动、恢复联网和每 6 小时检查更新')} checked={settings.publicUpdates}
          change={(publicUpdates) => onChange({ publicUpdates })} />
        <div className="set-row">
          <button className="iconbtn" onClick={() => void onRefreshPublic()} disabled={phase === 'checking'}>
            {phase === 'checking' ? t('正在检查更新…') : t('检查更新')}
          </button>
          {nativeApp && <button className="iconbtn" onClick={() => void onRefreshPublic(true)} disabled={phase === 'checking'}>
            {t('重新下载全部季度')}
          </button>}
          <span role="status">{phase === 'updated' ? t('公开数据已更新') : phase === 'cached' ? t('已是最新版本') :
            phase === 'local' ? t('已加载本机数据') : phase === 'offline' ? t('更新未完成，继续使用已有数据') : null}</span>
        </div>
        {phase === 'updated' && !!changedFiles && <p className="set-sub">{t('已更新 {n} 个文件', { n: changedFiles })}</p>}
        <div className="set-note">{t('通过 GitHub 核对文件摘要，仅下载变化的公开数据。校验通过后切换，更新失败仍可离线查看原有数据。')}</div>
        {catalog && report && (
          <div className="set-note">
            {t('公开数据更新于 {s}', { s: new Date(catalog.generated).toLocaleString() })}<br />
            {t('{s} 新番候选 {n} 部，跨季作品另计', { s: fmtSeason(report.season), n: report.union })}<br />
            bangumi-data {report.bangumiData} · yuc.wiki {report.yuc} · <a target="_blank" rel="noreferrer" href="https://github.com/Kirigiri-Laina/AnimeCalendar/blob/main/public/data/catalog.json">{t('待核对 {n} 项', { n: report.conflicts.length + report.pending.length })}</a>
          </div>
        )}
        </>}
        {section === 'storage' && <StoragePanel settings={settings} onChange={onChange} />}
        {section === 'about' && <>
        <div className="profile-card"><img src="./icon.svg" width="42" height="42" alt="" /><div><b>{t('追番日历')}</b><small>v{__APP_VERSION__} · MIT</small></div>
          <a className="iconbtn" href="https://github.com/Kirigiri-Laina/AnimeCalendar" target="_blank" rel="noreferrer">GitHub</a>
        </div>
        <div className="set-row">
          <span className="lbl">{t('更多')}</span>
          <button className="iconbtn" onClick={() => onAbout()}>
            {t('关于')}
          </button>
          <button className="iconbtn" onClick={onHelp}>{t('应用使用说明')}</button>
          {BGM_DOMAINS.map((d) => (
            <a key={d} className="iconbtn" href={`https://${d}`} target="_blank" rel="noreferrer">
              {d}
            </a>
          ))}
        </div>

        <div className="set-note">
          {t('数据来自 Bangumi、bangumi-data、yuc.wiki 和')}{' '}
          <a href="https://bgm.wiki" target="_blank" rel="noreferrer">
            番組維基 bgm.wiki
          </a>
          <br />
          {t('个人统计基于 Bangumi 收藏、时间线和本机尚未上传的改动。')}
          <br />
          {t('好友进度来自对方在 Bangumi 公开的“在看”收藏，最多延迟 1 小时。')}
        </div>
        </>}
        {section === 'sync' && <>
        {status}
        {localAccount && <p className="set-note">{t('本机账号同步说明')}</p>}
        {account && !onlineAccount && <button className="iconbtn" onClick={() => setSection('account')}>{t('登录后同步')}</button>}
        {account && !localAccount && <details className="pending-removals" key={account.username} open={expandCancellations}>
          <summary>{t('待取消收藏')} · {cancellations.length}
            {remind && <span className="removal-dot" aria-hidden="true" />}
          </summary>
          {cancellations.length === 0 ? <p>{t('暂无待取消的收藏。')}</p> : <>
            <p>{t('这些作品已在本地取消收藏。若要在 Bangumi 上也取消收藏，请用 @{user} 登录网站操作。', { user: account.username })}</p>
            <p>{t('「恢复本地收藏」会将 Bangumi 当前的收藏状态同步到本地，网站上的收藏状态不变。')}</p>
            {!online && <p>{t('联网后可继续处理。')}</p>}
            <ul>
              {cancellations.map(({ id, changed, was }) => <li key={id} aria-busy={sync.reviewing === id}>
                <div>
                  <strong>{nameOf(id)}</strong>
                  {changed ? <small className="err">{t('Bangumi 收藏已变更')}</small> :
                    !was && <small>{t('待核对 Bangumi 收藏')}</small>}
                </div>
                <div className="removal-actions">
                  <button className="iconbtn" disabled={!online || !onlineAccount || sync.switching}
                    onClick={() => onVisitCancellation(id)}>{t('前往 Bangumi')}</button>
                  <button className="iconbtn" disabled={!online || !onlineAccount || locked || sync.reviewing !== undefined}
                    onClick={() => onRestoreCancellation(id)}>{sync.reviewing === id ? t('正在核对…') : t('恢复本地收藏')}</button>
                </div>
              </li>)}
            </ul>
          </>}
        </details>}
        {!!sync.pending?.length && <details className="queue-list">
          <summary>{t('查看待上传条目')} · {sync.pending.length}</summary>
          {sync.pending.map((id) => <div key={id}>{nameOf(id)} · #{id}</div>)}
        </details>}
        {account && sync.conflicts.length > 0 && (
          <div className="sync-choose">
              <div className="bgm-acc sync-all">
                <span>{t('{n} 项记录需要选择', { n: sync.conflicts.length })}</span>
                {(['local', 'remote'] as const).map((side) => (
                  <button key={side} disabled={locked} className="iconbtn" onClick={() => resolveAll(side)}>
                    {t(side === 'local' ? '全部保留本机' : '全部保留 Bangumi')}
                  </button>
                ))}
                <button className="iconbtn" onClick={onClose}>{t('稍后处理')}</button>
              </div>
            <div className="sync-list">
              {sync.conflicts.map((c) => (
                <div key={`${c.id}-${c.field}`} className="sync-item">
                  <div>{t('《{name}》的{field}不一致：', { name: nameOf(c.id), field: conflictField(c) })}</div>
                  <div className="conflict-base">{t('上次一致值')} · {conflictValue(c, 'base')}</div>
                  {c.field === 'type' && c.remote === 0 && <div className="err">{t('Bangumi 已删除此收藏。保留本机会重新创建收藏。')}</div>}
                  <div className="bgm-acc">
                    {(['local', 'remote'] as const).map((side) => (
                      <button key={side} disabled={locked} className="iconbtn" onClick={() => onResolve(c, side)}>
                        {t(side === 'local' ? '保留本机：{v}' : '保留 Bangumi：{v}', { v: conflictValue(c, side) })}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        {!localAccount && <>
        <h3 className="set-h">{t('自动同步')}</h3>
        {([
          ['syncStartup', '启动时同步'], ['syncEdits', '修改后自动上传'],
          ['syncFocus', android ? '返回前台时同步（间隔 5 分钟，有待上传改动时立即同步）' : '返回窗口时同步（至少间隔 5 分钟）'],
          ['syncOnline', '恢复联网时同步'],
        ] as const).map(([key, label]) => <Check key={key} label={t(label)} checked={settings[key]} change={(v) => onChange({ [key]: v })} />)}
        <label className="pref-check">{t('前台同步间隔')}
          <select value={settings.syncInterval} onChange={(e) => onChange({ syncInterval: +e.target.value })}>
            {[0, 5, 15, 30, 60].map((n) => <option key={n} value={n}>{n ? t('{n} 分钟', { n }) : t('关闭')}</option>)}
          </select>
        </label>
        {android ? <p className="set-note">{t('切到后台时先保存到本机。开启自动上传后会尝试发送改动，未完成的改动留待下次同步。')}</p> :
        <label className="pref-check">{t('退出前同步')}
          <select value={settings.exitSync} onChange={(e) => onChange({ exitSync: e.target.value as Settings['exitSync'] })}>
            <option value="auto">{t('有待处理的改动时')}</option>
            <option value="required">{t('每次退出时完整同步')}</option>
            <option value="off">{t('仅保存到本机')}</option>
          </select>
        </label>}
        <p className="set-note">{t('同一字段在两端改成不同值时，由你决定保留哪一边。离线退出会保留队列和冲突。')}</p>
        </>}
        </>}
        {section === 'account' && <>
        {status}
        {localAccount && <>
          <p className="set-note">{t('本机账号说明')}</p>
          {nativeApp && <Check label={t('记住本机账号')} checked={localRemember} disabled={locked || verifying}
            change={(value) => void useLocal(value)} />}
          {nativeApp && <div className="set-row local-avatar-row">
            <span className="lbl">{t('头像')}</span>
            <label className="iconbtn">{t('选择头像')}<input type="file" accept="image/*" disabled={verifying}
              onChange={(event) => { void chooseAvatar(event.currentTarget.files?.[0]); event.currentTarget.value = '' }} /></label>
            {account.avatar && <button className="iconbtn" disabled={locked || verifying} onClick={() => void restoreAvatar()}>{t('恢复默认头像')}</button>}
          </div>}
        </>}
        {!onlineAccount && <>
          {account && !localAccount && <p className="set-note">{t('可离线查看和修改本机记录。重新登录同一账号后才能同步。')}</p>}
          <h3 className="set-h">{localAccount ? t('切换到 Bangumi 账号') : `Bangumi · ${t('访问令牌')}`}</h3>
          <div className="friend-add login-form">
            <input type="password" autoComplete="off" spellCheck={false} autoCapitalize="none"
              value={token} placeholder={t('访问令牌')} aria-label={t('访问令牌')}
              onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && doLogin()} />
            <button className="iconbtn accent" disabled={verifying || !token.trim() || disk.unavailable} onClick={doLogin}>
              {t(verifying ? '正在验证…' : '登录')}
            </button>
          </div>
          <p className="set-sub">{t('访问令牌的生成页面：')}{' '}
            <a href="https://next.bgm.tv/demo/access-token" target="_blank" rel="noreferrer">next.bgm.tv/demo/access-token</a>
          </p>
          {nativeApp && <Check label={t('记住登录')} checked={remember} change={setRemember} disabled={verifying} />}
          {disk.locked && <p className="set-sub err">{t('系统凭据库不可用，请解锁后重试或重新登录。')}</p>}
          {loginErr && <p role="alert" className="set-sub err">{loginErr}</p>}
          {hasLocalProfile && <p className="set-sub">{t('登录 Bangumi 后使用说明')}</p>}
          {nativeApp && !localAccount && <>
            <div className="set-row local-choice"><span className="lbl">{t('没有 Bangumi 账号？')}</span>
              <button className="iconbtn" disabled={verifying || disk.unavailable} onClick={() => setLocalConfirm(true)}>{t('使用本机账号')}</button>
            </div>
            <p className="set-sub">{t('本机账号简短提示')}</p>
          </>}
        </>}
        {nativeApp && onlineAccount && <Check label={t('记住登录')} checked={!!account?.remember} disabled={locked || verifying || !!account?.verifyOnUse}
          change={async (value) => {
            setFailure(false)
            setVerifying(true)
            try { await onLogin(account!.token, value); setRemember(value) }
            catch { setFailure(true) }
            finally { setVerifying(false) }
          }} />}
        {nativeApp && onlineAccount && <>
          {hasLocalProfile && <div className="set-row">
            <span className="lbl">{t('本机账号')}</span>
            <button className="iconbtn" disabled={locked || verifying} onClick={onImportLocal}>{t('从本机账号导入追番记录')}</button>
          </div>}
          <div className="set-row local-choice">
            <span className="lbl">{t('也可使用本机账号')}</span>
            <button className="iconbtn" disabled={locked || verifying || disk.unavailable} onClick={() => setLocalConfirm(true)}>{t('切换到本机账号')}</button>
          </div>
        </>}
        {nativeApp && <p className="set-note">{t(android
          ? '勾选后，令牌由 Android 密钥库加密保护。未勾选时，令牌仅在当前进程中有效，切到后台不会自动退出登录。'
          : '勾选后，访问令牌由 Windows 凭据管理器或 macOS 钥匙串保存。未勾选时，关闭应用会清除令牌，个人记录仍保留在本机。')}</p>}
        {account && <>
          <div className="set-row">
            <button className="iconbtn" disabled={sync.switching || verifying} onClick={() => setConfirm('leave')}>{t(localAccount ? '退出本机账号' : '退出登录')}</button>
            {nativeApp && <button className="iconbtn danger" disabled={locked || verifying || hasPending(sync)}
              onClick={() => setConfirm('erase')}>{t('删除本机账号数据')}</button>}
          </div>
          {hasPending(sync) && <p className="set-sub">{t('有待处理的改动。完成同步并解决冲突后才能删除数据。')}</p>}
          {confirm && <div className="confirm-action">
            <p>{confirm === 'erase' ? t(localAccount ? '永久删除本机账号的数据？' : '永久删除当前账号在本机的记录和登录凭据？Bangumi 上的数据不受影响。') :
              t(localAccount ? '退出本机账号说明' : '退出登录将清除登录凭据并隐藏个人记录。重新登录同一账号可恢复本机记录。')}</p>
            <button className="iconbtn" onClick={() => setConfirm(null)}>{t('取消')}</button>
            <button className="iconbtn danger" disabled={sync.switching} onClick={() => void leave(confirm === 'erase')}>
              {t(confirm === 'erase' ? '确认删除' : '确认退出')}
            </button>
          </div>}
        </>}
        {localConfirm && <div className="confirm-action local-account-confirm">
          <p>{t('本机账号说明')}</p>
          {account && !localAccount && <p className="set-sub">{t('切换账号时保留原账号')}</p>}
          {nativeApp && <Check label={t('记住本机账号')} checked={localRemember} change={setLocalRemember} disabled={verifying} />}
          <button className="iconbtn" disabled={verifying} onClick={() => setLocalConfirm(false)}>{t('取消')}</button>
          <button className="iconbtn accent" disabled={verifying || disk.unavailable} onClick={() => void useLocal(localRemember)}>
            {t(verifying ? '正在切换…' : '继续使用本机账号')}
          </button>
        </div>}
        {failure && <p role="alert" className="set-sub err">{t('账号操作失败，请检查网络、系统凭据库和本地存储。')}</p>}
        </>}
        </section>
      </div>
    </div>
  )
}
