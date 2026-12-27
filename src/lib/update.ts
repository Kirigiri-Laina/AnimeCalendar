import { invoke } from '@tauri-apps/api/core'
import { nativeApp } from './native'

const API = 'https://api.github.com/repos/Kirigiri-Laina/AnimeCalendar/releases/latest'
const REPO = 'https://github.com/Kirigiri-Laina/AnimeCalendar/releases/latest'
const RELEASE_PATH = '/Kirigiri-Laina/AnimeCalendar/releases/'

const safeReleaseUrl = (value: unknown) => {
  try {
    const url = new URL(String(value))
    return url.protocol === 'https:' && url.hostname === 'github.com' && url.pathname.startsWith(RELEASE_PATH) ? url.href : ''
  } catch {
    return ''
  }
}

export interface UpdateRelease {
  version: string
  tag: string
  notes: string
  releaseUrl: string
  downloadUrl: string
  downloadName?: string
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
      signal: controller.signal,
    })
    if (!response.ok) throw Error(`GitHub HTTP ${response.status}`)
    const data = await response.json()
    const tag = typeof data.tag_name === 'string' ? data.tag_name : ''
    const version = tag.replace(/^v/i, '')
    if (!version || data.draft || data.prerelease || compareVersions(version, current) <= 0) return null

    const target = await installTarget()
    const assets = Array.isArray(data.assets) ? data.assets.filter((item: any) => typeof item.name === 'string' && typeof item.browser_download_url === 'string') : []
    let wanted = ''
    if (target.os === 'windows' && target.arch === 'x86_64') wanted = 'AnimeCalendar-Windows-x64.zip'
    else if (target.os === 'macos' && ['aarch64', 'x86_64'].includes(target.arch)) wanted = `AnimeCalendar-macOS-${target.arch === 'aarch64' ? 'arm64' : 'x64'}.dmg`
    else if (target.os === 'android' && target.arch === 'aarch64') wanted = assets.find((item: any) => /android.*\.apk$/i.test(item.name))?.name ?? ''
    const asset = assets.find((item: any) => item.name === wanted && !!safeReleaseUrl(item.browser_download_url))
    const releaseUrl = safeReleaseUrl(data.html_url) || REPO
    return {
      version,
      tag,
      notes: typeof data.body === 'string' ? data.body : '',
      releaseUrl,
      downloadUrl: asset ? safeReleaseUrl(asset.browser_download_url) : releaseUrl,
      downloadName: asset?.name,
    }
  } finally {
    clearTimeout(timer)
  }
}
