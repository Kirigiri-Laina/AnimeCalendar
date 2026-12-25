import Icon from './Icon'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { getPublicState, subscribePublic } from '../lib/publicData'
import { fmtSeason } from '../lib/seasons'
import Dropdown from './Dropdown'
import type { BgmAccount, Settings } from '../types'
import { friendErrorText, type FriendError } from '../lib/friends'
import { LANGS, t, wdFull } from '../lib/i18n'
import { useEscape } from '../lib/keys'
import { THEMES } from '../lib/store'
import type { SyncState } from '../lib/sync'
import type { Conflict } from '../lib/reconcile'
import { conflictField, conflictValue, syncLines } from '../lib/syncText'

/** Bangumi 各域名登录互不相通,按自己常用的点 */
export const BGM_DOMAINS = ['bgm.tv', 'bangumi.tv', 'chii.in']

interface Props {
  settings: Settings
  friendErrors: Record<string, FriendError['kind']>
  account: BgmAccount | null
  focusAccount?: boolean // 从同步提示的“查看”进来:定位到账号一栏
  sync: SyncState
  nameOf: (id: number) => string
  onLogin: (token: string) => Promise<void>
  onRefreshPublic: () => Promise<void>
  onLogout: () => void
  onSyncNow: () => void
  onResolve: (c: Conflict, side: 'local' | 'remote') => void
  onResolveAll: (side: 'local' | 'remote') => void
  onChange: (patch: Partial<Settings>) => void
  onExportIcs: () => void
  onAbout: () => void
  onClose: () => void
}

export default function SettingsPanel({
  settings,
  friendErrors,
  account,
  focusAccount,
  sync,
  nameOf,
  onLogin,
  onRefreshPublic,
  onLogout,
  onSyncNow,
  onResolve,
  onResolveAll,
  onChange,
  onExportIcs,
  onAbout,
  onClose,
}: Props) {
  useEscape(onClose)
  const { phase, catalog } = useSyncExternalStore(subscribePublic, getPublicState, getPublicState)
  const report = catalog?.report
  const accountRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (!focusAccount) return
    accountRef.current?.scrollIntoView({ block: 'start' })
    accountRef.current?.focus({ preventScroll: true })
  }, [focusAccount])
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
      await onLogin(tok)
      setToken('')
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      setLoginErr(
        /40[13]/.test(msg)
          ? t('令牌无效或已过期')
          : /HTTP 5\d\d/.test(msg)
            ? t('Bangumi 服务暂不可用，请稍后重试')
            : t('无法验证令牌，请检查网络连接后重试'),
      )
    } finally {
      setVerifying(false)
    }
  }

  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <button className="close" onClick={onClose} aria-label={t('关闭')}>
          <Icon name="close" />
        </button>
        <h2 className="modal-t">
          {t('设置')}
        </h2>

        <h3 className="set-h" ref={accountRef} tabIndex={-1}>
          {t('账号')}
        </h3>
        <div className="set-row">
          <span className="lbl">Bangumi</span>
          {account && !account.invalid ? (
            <span className="bgm-acc">
              {account.avatar && <img src={account.avatar} alt="" />}
              <b>{account.nickname}</b>
              <span className="dim">@{account.username}</span>
              <button className="iconbtn" disabled={sync.busy} onClick={onSyncNow}>
                {t(sync.busy ? '正在同步…' : '立即同步')}
              </button>
              <button className="iconbtn" onClick={onLogout}>
                {t('退出登录')}
              </button>
            </span>
          ) : (
            <span className="friend-add">
              <input
                type="password" autoComplete="off" spellCheck={false} autoCapitalize="none"
                value={token}
                placeholder={t('访问令牌')}
                onChange={(e) => setToken(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && doLogin()}
              />
              <button className="iconbtn" disabled={verifying || !token.trim()} onClick={doLogin}>
                {t(verifying ? '正在验证…' : '登录')}
              </button>
              {account?.invalid && <button className="iconbtn" disabled={verifying} onClick={onLogout}>{t('退出登录')}</button>}
            </span>
          )}
        </div>
        {account?.invalid && sync.error?.kind !== 'login' && (
          <div className="set-sub err">
            {t(account.kind === 'oauth' ? '登录已过期，请重新登录' : '令牌已失效，请重新生成令牌后登录')}
          </div>
        )}
        {loginErr && <div className="set-sub err">{loginErr}</div>}
        {((account && !account.invalid) || sync.error?.kind === 'login' || sync.error?.kind === 'room') &&
          syncLines(sync, nameOf).map((l) => (
            <div key={l.text} className={`set-sub${l.err ? ' err' : ''}`}>
              {l.text}
              {l.detail && (
                <details>
                  <summary>{t('详细信息')}</summary>
                  {l.detail}
                </details>
              )}
            </div>
          ))}
        {account && sync.conflicts.length > 0 && (
          <div className="sync-choose">
            {/* 旧版本升级后的首次同步可能列出几十项:超过 3 项给批量按钮,列表限高滚动 */}
            {sync.conflicts.length > 3 && (
              <div className="bgm-acc sync-all">
                <span>{t('{n} 项记录需要选择', { n: sync.conflicts.length })}</span>
                {(['local', 'remote'] as const).map((side) => (
                  <button key={side} className="iconbtn" onClick={() => resolveAll(side)}>
                    {t(side === 'local' ? '全部保留本机' : '全部保留 Bangumi')}
                  </button>
                ))}
              </div>
            )}
            <div className="sync-list">
              {sync.conflicts.map((c) => (
                <div key={`${c.id}-${c.field}`} className="sync-item">
                  <div>{t('《{name}》的{field}不一致：', { name: nameOf(c.id), field: conflictField(c) })}</div>
                  <div className="bgm-acc">
                    {(['local', 'remote'] as const).map((side) => (
                      <button key={side} className="iconbtn" onClick={() => onResolve(c, side)}>
                        {t(side === 'local' ? '保留本机：{v}' : '保留 Bangumi：{v}', { v: conflictValue(c, side) })}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        {!account && (
          <div className="set-sub">
            {t('访问令牌的生成页面：')}{' '}
            <a href="https://next.bgm.tv/demo/access-token" target="_blank" rel="noreferrer">
              next.bgm.tv/demo/access-token
            </a>
            <br />
            {t('令牌和收藏仅在本次运行中保留。重新打开应用需再次登录。')}
            <br />
            {t('进度和评分会写回 Bangumi。取消追番只在本次运行中隐藏记录。')}
          </div>
        )}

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

        <h3 className="set-h">{t('好友')}</h3>
        <div className="set-row">
          <span className="lbl">{t('用户名')}</span>
          <span className="friend-add">
            <input
              value={name}
              placeholder={t('Bangumi 用户名')}
              title={t('用户名为个人主页链接的末段')}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addFriend()}
            />
            <button className="iconbtn" onClick={addFriend}>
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

        <h3 className="set-h">{t('公开课表')}</h3>
        <div className="set-row">
          <button className="iconbtn" onClick={() => void onRefreshPublic()} disabled={phase === 'checking'}>
            {phase === 'checking' ? t('正在检查更新…') : t('检查更新')}
          </button>
          <span role="status">{phase === 'updated' ? t('课表已更新') : phase === 'cached' ? t('已是最新版本') :
            phase === 'offline' ? t('更新未完成，继续使用已有课表') : null}</span>
        </div>
        {catalog && report && (
          <div className="set-note">
            {t('公开数据更新于 {s}', { s: new Date(catalog.generated).toLocaleString() })}<br />
            {t('{s} 合并后 {n} 部，含已开播作品', { s: fmtSeason(report.season), n: report.union })}<br />
            bangumi-data {report.bangumiData} · yuc.wiki {report.yuc} · <a target="_blank" rel="noreferrer" href="https://github.com/Kirigiri-Laina/BangumiTimetable/blob/main/public/data/catalog.json">{t('待核对 {n} 项', { n: report.conflicts.length + report.pending.length })}</a>
          </div>
        )}
        <h3 className="set-h">{t('数据')}</h3>
        <div className="set-row">
          <span className="lbl">{t('导出')}</span>
          <button className="iconbtn" onClick={onExportIcs}>
            {t('导出追番日历（.ics）')}
          </button>
        </div>

        <div className="set-row">
          <span className="lbl">{t('更多')}</span>
          <button className="iconbtn" onClick={onAbout}>
            {t('关于')}
          </button>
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
          {t('个人统计仅使用 Bangumi 数据，关闭应用前请确认同步完成。')}
          <br />
          {t('好友进度来自对方在 Bangumi 公开的“在看”收藏，最多延迟 1 小时。')}
        </div>
      </div>
    </div>
  )
}
