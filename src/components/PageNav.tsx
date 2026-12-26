import { t } from '../lib/i18n'
import Icon from './Icon'

export type NavKey = 'mine' | 'broadcast' | 'stats'

const LABEL: Record<NavKey, string> = { mine: '我的追番', broadcast: '放送日历', stats: '统计' }

/** 同一组导航在宽屏显示于页头，在手机上显示于底部。 */
export default function PageNav({ items, current, onGo }: { items: NavKey[]; current: NavKey; onGo: (k: NavKey) => void }) {
  return (
    <nav className="page-nav" aria-label={t('页面')}>
      {items.map((k) => (
        <button key={k} className={k === current ? 'on' : ''} aria-current={k === current ? 'page' : undefined} onClick={() => onGo(k)}>
          <Icon name={k === 'mine' ? 'watching' : k === 'broadcast' ? 'calendar' : 'stats'} size={20} />
          {t(LABEL[k])}
        </button>
      ))}
    </nav>
  )
}
