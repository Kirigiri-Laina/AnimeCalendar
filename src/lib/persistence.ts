import { invoke } from '@tauri-apps/api/core'
import { nativeApp } from './native'
import type { BgmAccount, Tracking } from '../types'
import type { RemotePull } from './bgm'
import { STATUS_TO_TYPE } from './collection'
import { memory } from './memory'
import { DATA_KEY, DEFAULT_SETTINGS, sanitizePersisted } from './store'

interface Profile { id: string; username: string; nickname: string; avatar?: string; remember: boolean; kind: 'bangumi' | 'local' }
interface Local {
  profile: Profile | null
  prefs: string
  parts: Record<string, string>
  token?: string
  locked: boolean
}
interface DiskState { saving: boolean; failed: boolean; locked: boolean; unavailable: boolean }
let state: DiskState = { saving: false, failed: false, locked: false, unavailable: false }
const subscribers = new Set<() => void>()
export const getDisk = () => state
export const subscribeDisk = (fn: () => void) => {
  subscribers.add(fn)
  return () => { subscribers.delete(fn) }
}
function set(patch: Partial<DiskState>) {
  state = { ...state, ...patch }
  for (const fn of subscribers) fn()
}

let profile: Profile | null = null
let lastPrefs = ''
let sections: Record<string, string> = {}
let committed: Record<string, string> = {}
let writes: Promise<void> | undefined
let pending = false

// 这些键是个人库的全部输入。登录对象 btt:bgm 不在映射内。
export const profileKeys = (user: string) => ({
  sync_base: 'btt:bgm:base:' + user,
  outbox: 'btt:bgm:box:' + user,
  conflicts: 'btt:bgm:conflicts:' + user,
  sync_meta: 'btt:bgm:meta:' + user,
  remote_pull: 'btt:cache:bgm:pull:' + user,
  library: 'btt:cache:bgm:lib2:' + user,
  timeline: 'btt:cache:bgm:tl:' + user,
})

function parse(text?: string) {
  return text ? JSON.parse(text) : {}
}

export function splitLocal(raw: string | null, username?: string) {
  const { settings, tracking, filters, overrides } = sanitizePersisted(parse(raw ?? undefined))
  const { friends, ...prefs } = settings
  const shared = JSON.stringify({ settings: prefs, filters, overrides })
  if (!username || tracking.owner !== username) return { shared, parts: {} }
  const { watched, owner, ...record } = tracking
  return { shared, parts: { collections: JSON.stringify({ ...record, friends, format: 2 }), episodes: JSON.stringify(watched) } }
}

function prepare(key: string) {
  if (key === DATA_KEY) {
    const { shared, parts } = splitLocal(memory.getItem(key), profile?.username)
    lastPrefs = shared
    Object.assign(sections, parts)
  } else {
    if (!profile || profile.kind !== 'bangumi') return
    const entry = Object.entries(profileKeys(profile.username)).find(([, k]) => k === key)
    if (!entry) return
    const raw = memory.getItem(key)
    if (!raw) return
    sections[entry[0]] = raw
  }
  schedule()
}

function schedule() {
  pending = true
  if (writes || !nativeApp) return
  set({ saving: true })
  // 同一个 JS 事件中修改的进度、基准、冲突及队列作为一批提交。
  writes = Promise.resolve().then(async () => {
    while (pending) {
      pending = false
      const prefs = lastPrefs !== committed.prefs ? lastPrefs : null
      const parts = Object.fromEntries(Object.entries(sections).filter(([k, v]) => v !== committed[k]))
      if (prefs === null && !Object.keys(parts).length) {
        if (state.failed) set({ failed: false })
        continue
      }
      await invoke('save_local', { owner: profile?.id ?? null, prefs, parts })
      Object.assign(committed, parts, prefs !== null ? { prefs } : {})
      set({ failed: false })
    }
  }).catch(() => {
    pending = true
    set({ failed: true })
  }).finally(() => {
    writes = undefined
    set({ saving: false })
    if (pending && !state.failed) schedule()
  })
}

export async function flushDisk() {
  if (!nativeApp) return
  if (state.unavailable) throw Error('Database unavailable')
  if (pending && !writes) schedule()
  while (writes) await writes
  if (state.failed) throw Error('Database write failed')
}

// 2.0.0 仅在上次同步快照中保留搁置。升级不产生编辑记录，也不能覆盖离线改动或恢复已隐藏的条目。
function restoreHolds(tracking: Tracking, raw: string) {
  const pull: RemotePull | undefined = parse(raw)?.v
  for (const [key, row] of Object.entries(pull?.rows ?? {})) {
    const id = Number(key)
    if (!Number.isSafeInteger(id) || id <= 0 || row?.type !== STATUS_TO_TYPE.hold) continue
    if (!tracking.status[id] && !tracking.cancelled[id] && tracking.edited[id]?.type === undefined) {
      tracking.status[id] = 'hold'
    }
  }
}

function hydrate(local: Local, token?: string) {
  const prefs = parse(local.prefs)
  const { parts, profile: account } = local
  const collections = parse(parts.collections)
  const saved = sanitizePersisted({
    ...prefs,
    settings: { ...prefs.settings, friends: account?.kind === 'bangumi' ? collections.friends ?? [] : [] },
    tracking: account ? { ...collections, watched: parse(parts.episodes), owner: account.username } : {},
  })
  if (account && !collections.format && parts.remote_pull) restoreHolds(saved.tracking, parts.remote_pull)
  memory.listen()
  memory.clear()
  profile = account
  sections = { ...parts }
  lastPrefs = local.prefs
  committed = { ...parts, prefs: lastPrefs }
  pending = false
  memory.setItem(DATA_KEY, JSON.stringify(saved))
  if (account) {
    for (const [section, key] of Object.entries(profileKeys(account.username))) {
      if (parts[section]) memory.setItem(key, parts[section])
    }
    const acc: BgmAccount = {
      ...account,
      kind: account.kind === 'local' ? 'local' : 'token',
      token: token ?? local.token ?? '',
      verifyOnUse: account.kind === 'bangumi' && !token,
    }
    memory.setItem('btt:bgm', JSON.stringify(acc))
  }
  memory.listen(prepare)
  set({ failed: false, locked: local.locked, unavailable: false })
  return saved.settings
}

export async function initPersistence() {
  if (!nativeApp) return
  let limit = DEFAULT_SETTINGS.imageLimit
  try {
    const settings = hydrate(await invoke<Local>('load_local'))
    limit = settings.imageLimit
    document.documentElement.setAttribute('data-theme', settings.theme)
  } catch {
    // 不允许用空白状态覆盖暂时不可读的数据库。
    set({ unavailable: true })
  }
  await setCoverPolicy(limit).catch(() => {})
}

export async function selectProfile(acc: BgmAccount) {
  await flushDisk()
  if (!nativeApp) return
  if (acc.kind === 'local') {
    const local = await invoke<Local>('select_local_profile', { remember: !!acc.remember })
    hydrate(local)
    return
  }
  if (!acc.id) throw Error('Missing account ID')
  const profile: Profile = { id: acc.id, username: acc.username, nickname: acc.nickname, avatar: acc.avatar, remember: !!acc.remember, kind: 'bangumi' }
  const local = await invoke<Local>('select_profile', { profile, token: acc.remember ? acc.token : null })
  hydrate(local, acc.token)
}

export async function readLocalProfile() {
  if (!nativeApp) return null
  return invoke<{ profile: Profile; parts: Record<string, string> } | null>('local_profile_data')
}

export async function setLocalAvatar(avatar: string | undefined) {
  if (!nativeApp || profile?.kind !== 'local') throw Error('No local account')
  await invoke('set_local_avatar', { avatar: avatar ?? null })
  profile = { ...profile, avatar }
  const raw = memory.getItem('btt:bgm')
  if (raw) memory.setItem('btt:bgm', JSON.stringify({ ...JSON.parse(raw), avatar }))
}

export async function leaveProfile(erase: boolean) {
  await flushDisk()
  if (!nativeApp || !profile) return
  await invoke('leave_profile', { owner: profile.id, erase })
  hydrate({ prefs: lastPrefs, parts: {}, profile: null, locked: false })
}

export interface DiskUsage { directory: string; personal: number; public: number; count: number; images: number }
export const diskUsage = () => invoke<DiskUsage>('disk_usage')
export const showDirectory = () => invoke('show_directory')
export const setCoverPolicy = (limit: number, clear = false) => nativeApp ? invoke('cover_policy', { limit, clear }) : Promise.resolve()
