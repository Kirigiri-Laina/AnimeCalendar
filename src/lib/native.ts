import { invoke, isTauri } from '@tauri-apps/api/core'

export const nativeApp = typeof window !== 'undefined' && isTauri()
export const android = nativeApp && /Android/i.test(navigator.userAgent)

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

/** 网页在系统浏览器中打开，应用窗口只承载本地内容。 */
export function installNativeLinks() {
  if (!nativeApp) return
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
