import { useCallback, useEffect, useRef, useState } from 'react'
import { nativeApp } from './native'
import { prepareExit } from './exit'
import { flushDisk } from './persistence'
import { cachedUpdate, checkLatestRelease, downloadUpdate, installUpdate, type Progress, type UpdateRelease } from './update'
import type { SyncEngine } from './sync'
import type { LocalStore } from './store'

type Status = 'idle' | 'checking' | 'current' | 'offline' | 'available' | 'downloading' | 'ready'
  | 'saving' | 'pending' | 'installing' | 'failed'

interface State {
  status: Status
  release?: UpdateRelease
  progress?: Progress
  error?: string
  visible?: boolean
}

export type AppUpdate = ReturnType<typeof useAppUpdate>

export function useAppUpdate(current: string, engine: SyncEngine, local: LocalStore) {
  const [state, setState] = useState<State>({ status: 'idle' })
  const active = useRef(state)
  const nextCheck = useRef(0)
  const deferInstall = useRef(false)
  const auto = local.get().settings.checkUpdates
  const set = useCallback((next: State) => {
    active.current = next
    setState(next)
  }, [])

  const run = useCallback(async (release: UpdateRelease, background: boolean, keepPending = false) => {
    const { version } = release
    deferInstall.current = background
    const show = (status: Status, error?: string) => set({ status, release, error, visible: active.current.visible })
    try {
      show('downloading')
      await downloadUpdate(version, (progress) => {
        if (active.current.status === 'downloading') set({ ...active.current, progress })
      })
      // 在下载时选「稍后」只保留已校验的安装包，不能再触发安装。
      if (deferInstall.current || !active.current.visible) return show('ready')
      show('saving')
      const mode = keepPending ? 'off' : local.get().settings.exitSync
      const result = await prepareExit(engine, mode)
      if (result === 'timeout' || result === 'pending') return show('pending')
      if (result !== 'ready') return show('failed', result)
      try { await flushDisk() } catch { return show('failed', 'disk') }
      if (engine.get().switching) return show('failed', 'switching')
      show('installing')
      await installUpdate(version)
      // 桌面版此时退出。Android 由系统安装器决定何时结束应用。
      show('ready')
    } catch (error) {
      show('failed', String(error))
    }
  }, [engine, local, set])

  const check = useCallback(async (manual = false) => {
    if (!nativeApp) return
    const previous = active.current
    if (['checking', 'saving', 'installing'].includes(previous.status)) return
    if (previous.status === 'downloading' || previous.visible) {
      if (manual) set({ ...previous, visible: true })
      return
    }
    if (!manual && (document.hidden || Date.now() < nextCheck.current || !local.get().settings.checkUpdates)) return
    set({ status: 'checking' })
    try {
      let release: UpdateRelease | null
      let cached = false
      try {
        release = await checkLatestRelease(current)
        nextCheck.current = Date.now() + 6 * 3600_000
      } catch {
        nextCheck.current = Date.now() + 5 * 60_000
        release = await cachedUpdate(current)
        if (!release) return set({ status: 'offline' })
        nextCheck.current = Date.now() + 6 * 3600_000
        cached = true
      }
      if (!release) return set({ status: 'current' })
      const ready = cached || (release.inApp && (await cachedUpdate(current).catch(() => null))?.version === release.version)
      const settings = local.get().settings
      if (!manual && (!settings.checkUpdates || release.version === settings.skippedVersion)) {
        return set({ status: 'idle' })
      }
      set({ status: ready ? 'ready' : 'available', release, visible: true })
      if (!manual && !ready && settings.autoDownload && release.inApp) void run(release, true)
    } catch {
      set({ status: 'offline' })
    }
  }, [current, local, run, set])

  useEffect(() => {
    if (!auto || !nativeApp) return
    const poll = () => void check()
    const reconnect = () => { nextCheck.current = 0; poll() }
    poll()
    const id = window.setInterval(poll, 60_000)
    window.addEventListener('online', reconnect)
    document.addEventListener('visibilitychange', poll)
    return () => {
      clearInterval(id)
      window.removeEventListener('online', reconnect)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [auto, check])

  const locked = state.status === 'saving' || state.status === 'installing'
  const dismiss = (skip: boolean) => {
    const { release, status } = active.current
    if (!release || status === 'saving' || status === 'installing') return
    deferInstall.current = true
    const settings = local.get().settings
    if (skip || settings.skippedVersion === release.version) {
      local.update({ settings: { ...settings, skippedVersion: skip ? release.version : '' } })
    }
    set({ ...active.current, visible: false })
  }
  const install = (keepPending = false) => {
    const { release, visible, status } = active.current
    if (release?.inApp && visible && ['available', 'ready', 'failed', 'pending'].includes(status)) {
      void run(release, false, keepPending)
    }
  }
  return { ...state, locked, check, dismiss, install }
}
