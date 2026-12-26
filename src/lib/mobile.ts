import { onBackButtonPress } from '@tauri-apps/api/app'
import { invoke } from '@tauri-apps/api/core'
import { android } from './native'
import { flushDisk } from './persistence'
import { t } from './i18n'

/** 系统返回与 Esc 共用弹窗层级。日历根页返回桌面，保留当前时段。 */
export function listenForBack() {
  if (!android) return
  const listener = onBackButtonPress(async () => {
    const menu = document.querySelector<HTMLElement>('.dd.open > .dd-btn')
    if (menu) return menu.click()
    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true })
    if (!window.dispatchEvent(event)) return
    try {
      await flushDisk()
    } catch {
      if (!window.confirm(t('本机保存失败，切到后台可能丢失改动。仍要继续吗？'))) return
    }
    await invoke('background_app')
  })
  return () => { void listener.then((l) => l.unregister()) }
}
