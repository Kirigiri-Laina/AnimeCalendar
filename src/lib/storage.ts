import { memory } from './memory'
/** 本机存储的写入。空间不足时先清掉能重新拉取的缓存再试,仍失败就如实告诉调用方。 */
export const CACHE_PREFIX = 'btt:cache:'

export function clearCaches() {
  for (const k of memory.keys()) if (k.startsWith(CACHE_PREFIX)) memory.removeItem(k)
}

/** 返回是否真的写进去了 */
export function saveItem(key: string, value: string): boolean {
  try {
    memory.setItem(key, value)
    return true
  } catch {
    try {
      clearCaches()
      memory.setItem(key, value)
      return true
    } catch {
      return false
    }
  }
}

/** 按 JSON 读取;没有、读不到或格式不对时返回 fallback */
export const readJson = <T>(key: string, fallback: T): T => {
  try {
    const raw = memory.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

/** 按 JSON 写入,null 表示删除;写不进去时忽略 */
export const writeJson = (key: string, v: unknown) => {
  try {
    if (v === null) memory.removeItem(key)
    else memory.setItem(key, JSON.stringify(v))
  } catch {}
}
