/** 账号、收藏和接口结果只属于当前窗口。关闭窗口后由运行时释放。 */
export function createMemory() {
  const entries = new Map<string, string>()
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value) },
    removeItem: (key: string) => { entries.delete(key) },
    keys: () => [...entries.keys()],
    clear: () => entries.clear(),
  }
}

export const memory = createMemory()
