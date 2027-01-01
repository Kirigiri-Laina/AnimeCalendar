import { getLang, t, type Lang } from '../lib/i18n'
import { useEscape } from '../lib/keys'
import license from '../../LICENSE?raw'

declare const __APP_VERSION__: string
const REPO = 'https://github.com/Kirigiri-Laina/AnimeCalendar'

/** 更新历史:面向用户的里程碑(按 commit 提炼),每条自带四语言 */
interface LogEntry {
  d: string
  x: Record<Lang, string>
}

const CHANGELOG: LogEntry[] = [{
  d: '2.7.0',
  x: {
    'zh-Hans': '换季时，上一季会按时区和凌晨归属设置自动移入往季列表，无需等待归档。取消收藏时统一确认。Bangumi 账号可跳转网页，或在「设置 → 同步 → 待取消收藏」中稍后处理。',
    'zh-Hant': '換季時，上一季會依時區和凌晨歸屬設定自動移入往季清單，無需等待歸檔。取消收藏時一律確認。Bangumi 帳號可前往網頁，或在「設定 → 同步 → 待取消收藏」中稍後處理。',
    ja: 'タイムゾーンと深夜の扱いに合わせて、前のシーズンがアーカイブを待たずに過去の一覧に移ります。登録解除時に必ず確認します。Bangumi のサイトで解除するか、後で「設定 → 同期 → 解除待ち」から操作できます。',
    en: 'The previous season now moves into the past seasons list at your configured day boundary, even before archival. Removing a show always asks for confirmation. Finish on Bangumi now or later in Settings → Sync → Pending removals.',
  },
}, {
  d: '2.6.0',
  x: {
    'zh-Hans': '支持在应用内下载、校验并安装后续版本。可在通用设置中手动检查或开启后台下载。电脑安装后自动重启应用，Android 需在系统中确认。',
    'zh-Hant': '支援在應用程式內下載、驗證及安裝後續版本。可在通用設定中手動檢查或開啟背景下載。電腦安裝後自動重新啟動應用程式，Android 需在系統中確認。',
    ja: 'アプリ内で今後の更新をダウンロードし、検証してインストールできます。一般設定から手動で確認するか、バックグラウンドダウンロードを有効にできます。パソコンではアプリが再起動し、Android では確認が必要です。',
    en: 'Download, verify and install future releases in the app. Check manually or enable background downloads in General settings. The desktop app restarts after installation. Android asks for confirmation.',
  },
}, {
  d: '2.5.0',
  x: {
    'zh-Hans': '放送日历的六组筛选支持点击选中、排除和取消。只排除长期放送就能保留跨季先行场。评分上下限支持手填和下拉选择。来源简写为原创、漫画改、小说改等。',
    'zh-Hant': '放送日曆的六組篩選可點選、排除或取消。只排除長期放送就能保留跨季先行場。評分上下限可輸入或從清單選取。來源簡寫為原創、漫畫改、小說改等。',
    ja: '放送カレンダーの6グループで選択・除外・解除が可能になりました。長期放送だけを除外すると先行配信も表示されます。評価の上下限は数値入力と一覧からの選択に対応し、原作の表記も短くしました。',
    en: 'Calendar filters now cycle through Include, Exclude and Clear. Exclude long-running shows to keep early premieres visible. Type rating limits or choose presets. Source labels are shorter.',
  },
}, {
  d: '2.4.0',
  x: {
    'zh-Hans': '新增无需 Bangumi 账号的本机账号，数据随设备保存，可选记住登录并自设头像。登录 Bangumi 后可预览并逐字段导入本机追番记录。增加版本更新提醒与应用使用说明。',
    'zh-Hant': '新增無需 Bangumi 帳號的本機帳號，資料保存在裝置，可選擇記住登入並自訂頭像。登入 Bangumi 後可預覽並逐欄匯入本機追番紀錄。新增版本更新提醒與使用說明。',
    ja: 'Bangumi アカウント不要のローカルアカウントを追加しました。記録は端末に保存され、ログイン保持と画像設定に対応します。Bangumi ログイン後は記録を項目ごとに確認して取り込めます。更新通知と使い方ガイドも追加しました。',
    en: 'Added a local account that needs no Bangumi sign-in. Records stay on this device, with optional remembered sign-in and a custom avatar. After signing in to Bangumi, review and import local records field by field. Added update alerts and an in-app guide.',
  },
}, {
  d: '2.3.0',
  x: {
    'zh-Hans': '应用更名为「追番日历」，新增 Android 版。「我的追番」汇集在看作品，「放送日历」按日期查找更新。同一时间放送的作品并列显示。',
    'zh-Hant': '應用程式更名為「追番日曆」，新增 Android 版。「我的追番」彙整在看作品，「放送日曆」可依日期查詢更新。同時播出的作品並列顯示。',
    ja: 'アニメカレンダーに改称し、Android 版を追加しました。「視聴中」で視聴中の作品を、「放送カレンダー」で日付別の放送を確認できます。同時刻の作品も通常どおり表示します。',
    en: 'Renamed to Anime Calendar and now available on Android. Watching lists your current shows. Calendar shows releases by date. Simultaneous releases appear without warnings.',
  },
}, {
  d: '2.2.0',
  x: {
    'zh-Hans': '季表按主要放送季度收录，先行场和季初收尾仍保留在日历中。新增作品类型、放送方式和未收藏筛选，支持多选。一次性放送在季表按日期单列。',
    'zh-Hant': '季表依主要播出季度收錄，先行場和季初收尾仍保留在日曆中。新增作品類型、播出方式和未收藏篩選，支援複選。一次性播出在季表依日期單列。',
    ja: '季ごとの主な放送作品を一覧にし、先行放送や最終回は日付別にも表示します。作品種別・配信形態・未登録などで複数選択できます。一括公開は季の下段に日付順で表示します。',
    en: 'Season lineups now follow the main run. Previews and late finales remain on the calendar. Combine format, release and collection filters. Single releases have a separate section sorted by date.',
  },
}, {
  d: '2.1.0',
  x: {
    'zh-Hans': '我的追番汇集全部在看，放送日历按日期筛选。日、周、月可跨季翻阅，季视图按星期展示常规档位。两个页面可分别选择默认视图。',
    'zh-Hant': '我的追番集中顯示全部在看，放送日曆依日期篩選。日、週、月可跨季瀏覽，季檢視依星期顯示常規時段。兩個頁面可分別設定預設檢視。',
    ja: '視聴中には視聴中の全作品を、放送表には指定期間の放送を表示します。日・週・月で季節をまたいで移動でき、季では通常の放送枠を確認できます。初期表示は個別に選べます。',
    en: 'My schedule includes every show you’re watching. Browse broadcasts across seasons by day, week or month, or see regular time slots by season. Choose a default view for each schedule.',
  },
}, {
  d: '2.0.1',
  x: {
    'zh-Hans': '补上「搁置」。详情、日历筛选和统计按 Bangumi 的顺序显示五种收藏状态。搁置保留观看进度，不再提醒追更。',
    'zh-Hant': '補上「擱置」。詳情、日曆篩選和統計依 Bangumi 的順序顯示五種收藏狀態。擱置保留觀看進度，不再提醒追更。',
    ja: '「保留」に対応しました。詳細・絞り込み・統計の5つの状態を Bangumi と同じ順に表示します。保留中は視聴履歴を残したまま未視聴話の通知を止めます。',
    en: 'Added “On hold”. Details, filters and stats follow Bangumi’s five-status order. Putting a show on hold keeps your progress and pauses reminders.',
  },
}, {
  d: '2.0.0',
  x: {
    'zh-Hans': '公开数据和个人记录可离线使用。登录凭据可交由系统保管。同步时逐字段核对，冲突由你选择。',
    'zh-Hant': '公開資料和個人紀錄可離線使用。登入憑證可交由系統保管。同步時逐欄核對，衝突由你選擇。',
    ja: '番組表と個人データはオフラインでも利用できます。ログインの保持に対応し、項目ごとの競合を選んで解決できます。',
    en: 'Offline timetables and personal records, optional sign-in via system credentials and field-by-field conflict resolution.',
  },
}, {
  d: '1.0.0',
  x: {
    'zh-Hans': 'Windows 和 macOS 桌面版。公开数据独立更新，个人统计取自 Bangumi，账号仅在本次运行有效。',
    'zh-Hant': 'Windows 和 macOS 桌面版。公開資料獨立更新，個人統計取自 Bangumi，帳號僅在本次執行有效。',
    ja: 'Windows と macOS に対応。番組表を個別に更新し、統計は Bangumi から取得します。ログインは起動中のみ有効です。',
    en: 'Windows and macOS. Timetables update independently. Personal stats use Bangumi. Sign-in lasts for this session.',
  },
}]

export default function AboutModal({ onClose, onHelp, historyOnly }: { onClose: () => void; onHelp: () => void; historyOnly?: boolean }) {
  useEscape(onClose)

  const lang = getLang()

  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={historyOnly ? 'modal update-history' : 'modal about'}>
        <button className="close" onClick={onClose} aria-label={t('关闭')}>
          ×
        </button>

        {!historyOnly && <>
          <div className="about-head">
            <img className="about-icon" src="./icon.svg" width="72" height="72" alt="" />
            <h2>{t('追番日历')}</h2>
            <div className="tagline">{t('动画放送日历与追番管理')}</div>
            <div className="ver">
              {t('版本 {v}', { v: __APP_VERSION__ })} · {t('基于 MIT 许可证开源')}
            </div>
          </div>

          <div className="about-links">
            <button className="iconbtn" onClick={onHelp}>{t('应用使用说明')}</button>
            <a className="iconbtn" href={REPO} target="_blank" rel="noreferrer">
              <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden>
                <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.42 7.42 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
              </svg>
              {t('GitHub 仓库')}
            </a>
            <a className="iconbtn" href={`${REPO}/issues/new`} target="_blank" rel="noreferrer" title={t('报告问题或提出功能建议')}>
              {t('反馈问题')}
            </a>
          </div>

          <div className="set-note about-credit">
            {t('本应用由 Kirigiri-Laina 独立维护，改编自 Miint-Sunny 的开源项目，与 Bangumi 官方无关。')}<br />
            <a href="https://github.com/Miint-Sunny/Bangumi_ClassTimeTable" target="_blank" rel="noreferrer">© 2026 Miint-Sunny · MIT</a> · <a href={REPO + '/blob/main/NOTICE.md'} target="_blank" rel="noreferrer">CC BY 4.0 / CC BY-NC-SA</a><br />
            {t('数据来自 Bangumi、bangumi-data、番組維基（bgm.wiki）与 yuc.wiki，感谢各社区的维护者。')}
            <details className="license"><summary>MIT License</summary><pre>{license}</pre></details>
          </div>
        </>}
        <div className={historyOnly ? undefined : 'dm-sec'}>
          {historyOnly ? <h2 className="modal-t">{t('更新记录')}</h2> : <div className="sec-t">{t('更新记录')}</div>}
          <div className="changelog">
            {CHANGELOG.map((e, i) => (
              <div key={i} className="cl-row">
                <span className="cl-date">{e.d}</span>
                <span className="cl-text">{e.x[lang]}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
