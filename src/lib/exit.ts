import type { Settings } from '../types'
import type { SyncEngine, SyncState } from './sync'
import { flushDisk, getDisk } from './persistence'

export const hasPending = (s: SyncState) => !!(s.waiting || s.failed.length || s.conflicts.length)

export type ExitResult = 'ready' | 'pending' | 'timeout' | 'disk' | 'switching'

/** 上传超时不影响离线退出。已经确认的写回与剩余队列须在离开前一起落盘。 */
export async function prepareExit(engine: SyncEngine, mode: Settings['exitSync'], timeout = 12_000): Promise<ExitResult> {
  if (engine.get().switching) return 'switching'
  // 只读降级模式未加载个人库，也不接受账号写入。
  if (getDisk().unavailable && !engine.get().account) return 'ready'
  try {
    await flushDisk()
    const first = engine.get()
    if (mode === 'off' || !first.account || first.account.kind === 'local' || (mode === 'auto' && !hasPending(first) && !first.busy)) return 'ready'
    if (!first.account.token || first.account.invalid || navigator.onLine === false)
      return mode === 'auto' && !hasPending(first) ? 'ready' : 'pending'
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const result = await Promise.race([
        engine.sync(mode === 'required').then(() => true, () => false),
        new Promise<null>((done) => { timer = setTimeout(() => done(null), timeout) }),
      ])
      await flushDisk()
      if (result === null) return 'timeout'
      const last = engine.get()
      return result && !last.error && !last.account?.invalid && !(mode === 'required' && last.partial) && !hasPending(last) ? 'ready' : 'pending'
    } finally {
      clearTimeout(timer)
    }
  } catch {
    return 'disk'
  }
}
