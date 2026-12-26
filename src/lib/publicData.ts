import { invoke } from '@tauri-apps/api/core'
import { nativeApp } from './native'

/** 公开数据按整套快照切换。远端文件不完整时保留当前版本。 */
const base = 'https://raw.githubusercontent.com/Kirigiri-Laina/AnimeCalendar/main/public/data/'
const core = ['live.json', 'enhance.json', 'seasons.json']
const seasonKey = /^\d{4}(01|04|07|10)$/
export interface Catalog {
  version: 1
  lineup?: string
  generated: string
  files: Record<string, string>
  report: { season: string; bangumiData: number; yuc: number; union: number; conflicts: { id: number }[]; pending: string[] }
}
let current: Catalog | undefined
let bundled: Catalog | undefined
let data = new Map<string, any>()
let updating: Promise<boolean> | undefined
let changedFiles = 0
let ready = false

export type PublicState = { changedFiles?: number; saved?: boolean; phase: 'local' | 'checking' | 'updated' | 'cached' | 'offline'; catalog?: Catalog }
let state: PublicState = { phase: 'local' }
const listeners = new Set<() => void>()
export const getPublicState = () => state
export function subscribePublic(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

function publish(phase: PublicState['phase']) {
  state = { phase, catalog: current, changedFiles, saved: ready }
  listeners.forEach((fn) => fn())
}

async function download(name: string, hash?: string) {
  const response = await fetch(base + name, {
    credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout?.(12000),
  })
  if (!response.ok) throw Error('HTTP ' + response.status)
  const bytes = await response.arrayBuffer()
  if (bytes.byteLength > 5_000_000) throw Error('File too large')
  if (hash) {
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    const actual = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
    if (actual !== hash) throw Error('Incomplete snapshot')
  }
  return JSON.parse(new TextDecoder().decode(bytes))
}

function valid(c: Catalog) {
  return c?.version === 1 && Number.isFinite(Date.parse(c.generated)) &&
    (c.lineup === undefined || /^[a-f0-9]{64}$/.test(c.lineup)) &&
    core.every((name) => /^[a-f0-9]{64}$/.test(c.files?.[name])) &&
    seasonKey.test(c.report?.season) && Array.isArray(c.report.conflicts) && Array.isArray(c.report.pending)
}

interface Snapshot { catalog: Catalog; files: Record<string, any>; changed: number }

function useLocal({ catalog, files, changed }: Snapshot) {
  if (!valid(catalog) || core.some((name) => !files[name])) throw Error('Invalid snapshot')
  const modified = !ready || changed > 0 || current?.lineup !== catalog.lineup ||
    JSON.stringify(current?.files) !== JSON.stringify(catalog.files)
  if (modified) data = new Map(Object.entries(files))
  current = catalog
  ready = true
  changedFiles = changed
  return modified
}

export async function preparePublic() {
  if (!nativeApp) return
  try {
    useLocal(await invoke<Snapshot>('load_public'))
    publish('local')
  } catch {
    // 本地副本不可读时仍可从安装包加载。
    publish('offline')
  }
}

async function check(force: boolean) {
  publish('checking')
  try {
    if (nativeApp) {
      const changed = useLocal(await invoke<Snapshot>('update_public', { force }))
      publish(changed ? 'updated' : 'cached')
      return changed
    }
    if (!current) {
      const r = await fetch(import.meta.env.BASE_URL + 'data/catalog.json')
      if (r.ok) {
        const local = await r.json()
        if (valid(local)) current = bundled = local
      }
    }
    const next: Catalog = await download('catalog.json')
    if (!valid(next) || (current && Date.parse(next.generated) < Date.parse(current.generated))) throw Error('Invalid catalog')
    if (current && ((current.generated === next.generated && current.lineup && !next.lineup) ||
        (current.lineup === next.lineup && JSON.stringify(current.files) === JSON.stringify(next.files)))) {
      publish('cached')
      return false
    }
    const [live, enhance, seasons] = await Promise.all(core.map((name) => download(name, next.files[name])))
    if (live.generated_at !== next.generated || !live.items?.length || !live.calendar?.length || !enhance.entries ||
        !seasons.seasons?.length || !seasons.seasons.every((q: string) => seasonKey.test(q) &&
          /^[a-f0-9]{64}$/.test(next.files['season-' + q + '.json']))) throw Error('Invalid release')
    const lineup = next.lineup && (current?.lineup === next.lineup && data.get('lineup.json') || await download('lineup.json', next.lineup))
    if (next.lineup && (!lineup?.entries || typeof lineup.entries !== 'object' ||
        Array.isArray(lineup.entries) || !Object.keys(lineup.entries).length)) throw Error('Invalid lineup')
    data = new Map([['live.json', live], ['enhance.json', enhance], ['seasons.json', seasons]])
    if (lineup) data.set('lineup.json', lineup)
    current = next
    publish('updated')
    return true
  } catch {
    publish('offline')
    return false
  }
}

export function checkPublicData(force = false) {
  return updating ??= check(force).finally(() => { updating = undefined })
}

export async function publicFile(name: string): Promise<any | undefined> {
  const saved = data.get(name)
  if (saved) return saved
  if (!/^season-\d{4}(01|04|07|10)\.json$/.test(name)) return
  const snapshot = current
  const hash = snapshot?.files[name]
  if (!hash || hash === bundled?.files[name]) return
  try {
    const pack = nativeApp ? await invoke<any>('read_archive', { name, hash }) : await download(name, hash)
    if (pack.season !== name.slice(7, 13) || !pack.shows?.length) throw Error('Wrong season')
    if (snapshot === current) data.set(name, pack)
    return pack
  } catch {
    if (!nativeApp && !bundled?.files[name]) throw Error('Archive unavailable')
  }
}
