// 顺序与 Bangumi 动画收藏页一致。接口编号和本机存储键均不随语言变化。
export const COLLECTION_STATES = [
  { k: 'wish', type: 1, label: '想看' },
  { k: 'done', type: 2, label: '看过' },
  { k: 'watching', type: 3, label: '在看' },
  { k: 'hold', type: 4, label: '搁置' },
  { k: 'dropped', type: 5, label: '抛弃' },
] as const

export type WatchStatus = (typeof COLLECTION_STATES)[number]['k']
export type CollType = (typeof COLLECTION_STATES)[number]['type']
export const TYPE_ORDER = COLLECTION_STATES.map((s) => s.type)
export const TYPE_LABEL = Object.fromEntries(COLLECTION_STATES.map((s) => [s.type, s.label])) as Record<CollType, string>
export const STATUS_TO_TYPE = Object.fromEntries(COLLECTION_STATES.map((s) => [s.k, s.type])) as Record<WatchStatus, CollType>
export const TYPE_TO_STATUS: Record<number, WatchStatus | undefined> = Object.fromEntries(COLLECTION_STATES.map((s) => [s.type, s.k]))
export const statusLabel = (st: WatchStatus) => TYPE_LABEL[STATUS_TO_TYPE[st]]
export const isWatchStatus = (v: unknown): v is WatchStatus => typeof v === 'string' && Object.hasOwn(STATUS_TO_TYPE, v)
