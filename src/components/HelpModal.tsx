import { t } from '../lib/i18n'
import { useEscape } from '../lib/keys'

const sections = [
  ['帮助和使用说明', [
    ['动画数据', '使用说明公开数据'],
    ['放送日历筛选', '使用说明筛选'],
    ['评分区间', '使用说明评分区间'],
    ['账号和个人记录', '使用说明个人记录'],
    ['收藏状态和我的追番', '使用说明追番状态'],
    ['Bangumi 同步', '使用说明同步'],
    ['本机账号', '本机账号说明'],
    ['导入记录', '使用说明导入'],
    ['版本更新', '使用说明更新'],
  ]],
] as const

export default function HelpModal({ onClose }: { onClose: () => void }) {
  useEscape(onClose)
  return <div className="overlay prefs-overlay" onClick={(event) => event.target === event.currentTarget && onClose()}>
    <div className="modal help-modal" role="dialog" aria-modal="true" aria-label={t('应用使用说明')}>
      <button className="close" onClick={onClose} aria-label={t('关闭')}>×</button>
      <h2 className="modal-t">{t('应用使用说明')}</h2>
      <p className="set-sub">{t('使用说明开场')}</p>
      {sections[0][1].map(([heading, body]) => <section className="help-section" key={heading}>
        <h3>{t(heading)}</h3>
        <p>{t(body)}</p>
      </section>)}
      <div className="set-row help-actions"><button className="iconbtn accent" onClick={onClose}>{t('知道了')}</button></div>
    </div>
  </div>
}
