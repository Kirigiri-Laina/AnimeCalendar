/** 内存用于同步访问。持久化模块只订阅明确允许的键，令牌和临时请求不写入数据库。 */
export function createMemory() {
  const entries = new Map<string, string>()
  let notify: ((key: string) => void) | undefined
  return {
    listen: (fn?: (key: string) => void) => { notify = fn },
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); notify?.(key) },
    removeItem: (key: string) => { if (entries.delete(key)) notify?.(key) },
    keys: () => [...entries.keys()],
    clear: () => entries.clear(),
  }
}

export const memory = createMemory()
