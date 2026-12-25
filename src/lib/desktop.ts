import { t } from './i18n'
import { invoke, isTauri } from '@tauri-apps/api/core'

export const desktop = typeof window !== 'undefined' && isTauri()

export async function nativeRequest(service: 'bgm' | 'p1', path: string, init?: RequestInit) {
  const { status, body } = await invoke<{ status: number; body: string }>('request', {
    service, path, method: init?.method ?? 'GET',
    authorization: new Headers(init?.headers).get('authorization'),
    body: init?.body ?? null,
  })
  return new Response([204, 205, 304].includes(status) ? null : body, {
    status, headers: { 'Content-Type': 'application/json', 'X-Bgm-Proxy': '1' },
  })
}

/** 网页在系统浏览器中打开，桌面窗口只承载本地应用。 */
export function installDesktopLinks() {
  if (!desktop) return
  const external = async (event: MouseEvent) => {
    const link = event.target instanceof Element && event.target.closest('a')
    if (!link || !link.hasAttribute('href') || link.hasAttribute('download')) return
    if (link.getAttribute('href')?.startsWith('#')) return
    event.preventDefault()
    if (link.protocol === 'http:' || link.protocol === 'https:') {
      const { openUrl } = await import('@tauri-apps/plugin-opener')
      await openUrl(link.href)
    }
  }
  document.addEventListener('click', external)
  document.addEventListener('auxclick', external)
}

export function guardClose(pending: boolean) {
  if (!pending) return
  let disposed = false
  let stop: (() => void) | undefined
  const before = (event: BeforeUnloadEvent) => {
    event.preventDefault()
    event.returnValue = ''
  }
  if (desktop) {
    void import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
      if (disposed) return
      const unlisten = await getCurrentWindow().onCloseRequested((event) => {
        if (!disposed && !window.confirm(t('尚有改动未同步，退出后将丢失。确认退出？'))) event.preventDefault()
      })
      if (disposed) unlisten()
      else stop = unlisten
    })
  } else window.addEventListener('beforeunload', before)
  return () => {
    disposed = true
    stop?.()
    window.removeEventListener('beforeunload', before)
  }
}
