import { Channel, invoke } from '@tauri-apps/api/core'
import { nativeApp } from './native'

const API = 'https://api.github.com/repos/Kirigiri-Laina/AnimeCalendar/releases/latest'
const REPO = 'https://github.com/Kirigiri-Laina/AnimeCalendar/releases'
const STABLE = /^v?(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/

export interface UpdateRelease {
  version: string
  tag: string
  notes: string
  releaseUrl: string
  downloadUrl: string
  downloadName?: string
  size?: number
  inApp: boolean
}

export function compareVersions(a: string, b: string) {
  const parse = (value: string) => (value.match(/\d+/g) ?? []).slice(0, 3).map(Number)
  const left = parse(a)
  const right = parse(b)
  for (let i = 0; i < 3; i++) {
    const delta = (left[i] ?? 0) - (right[i] ?? 0)
    if (delta) return Math.sign(delta)
  }
  return 0
}

async function installTarget() {
  if (!nativeApp) return { os: 'web', arch: '' }
  return invoke<{ os: string; arch: string }>('native_info')
}

export async function checkLatestRelease(current: string): Promise<UpdateRelease | null> {
  if (!nativeApp) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12_000)
  try {
    const response = await fetch(API, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
    })
    if (!response.ok) throw Error(`GitHub HTTP ${response.status}`)
    const data = await response.json()
    const tag = typeof data.tag_name === 'string' ? data.tag_name : ''
    const version = tag.replace(/^v/i, '')
    if (data.draft || data.prerelease) return null
    if (!STABLE.test(tag)) throw Error('Invalid release tag')
    if (compareVersions(version, current) <= 0) return null

    const target = await installTarget()
    const assets: { name: string; browser_download_url: string; size: number }[] =
      Array.isArray(data.assets) ? data.assets.filter(Boolean) : []
    let wanted = ''
    if (target.os === 'windows' && target.arch === 'x86_64') wanted = 'AnimeCalendar-Windows-x64.zip'
    else if (target.os === 'macos' && ['aarch64', 'x86_64'].includes(target.arch)) wanted = `AnimeCalendar-macOS-${target.arch === 'aarch64' ? 'arm64' : 'x64'}.dmg`
    else if (target.os === 'android' && target.arch === 'aarch64') wanted = 'AnimeCalendar-Android-arm64.apk'
    const match = (name: string) => assets.find((item) =>
      item.name === name && item.browser_download_url === REPO + '/download/' + tag + '/' + name)
    const asset = wanted ? match(wanted) : undefined
    const releaseUrl = REPO + '/tag/' + tag
    const summary = typeof data.body === 'string' ? data.body.trim().split(/\r?\n\s*\r?\n/)[0] : ''
    return {
      version, tag, releaseUrl,
      notes: summary.replace(/[*#`]/g, '').slice(0, 480),
      downloadUrl: asset?.browser_download_url || releaseUrl,
      downloadName: asset?.name,
      size: asset && Number.isSafeInteger(asset.size) && asset.size > 0 ? asset.size : undefined,
      inApp: !!asset && tag === 'v' + version && !!match('latest.json'),
    }
  } finally {
    clearTimeout(timer)
  }
}

export type Progress = { received: number; total: number }

export async function cachedUpdate(current: string): Promise<UpdateRelease | null> {
  const version = await invoke<string | null>('cached_update')
  if (!version || !STABLE.test(version) || compareVersions(version, current) <= 0) return null
  const tag = 'v' + version
  const releaseUrl = REPO + '/tag/' + tag
  return { version, tag, releaseUrl, downloadUrl: releaseUrl, notes: '', inApp: true }
}

export function downloadUpdate(version: string, notify: (data: Progress) => void) {
  const progress = new Channel<Progress>()
  progress.onmessage = notify
  return invoke<void>('download_update', { version, progress })
}

export function installUpdate(version: string) {
  return invoke<void>('install_update', { version })
}
