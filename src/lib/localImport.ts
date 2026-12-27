import type { BgmAccount, Tracking } from '../types'
import { TYPE_LABEL, TYPE_TO_STATUS } from './collection'
import { localRow, type Field, type RemoteRow, type Row } from './reconcile'
import type { PushPatch } from './outbox'

export interface LocalProfileData {
  profile: { id: string; username: string; nickname: string; avatar?: string; remember: boolean; kind: 'local' | 'bangumi' }
  parts: Record<string, string>
}

export interface ImportCandidate {
  id: number
  name: string
  remote: RemoteRow | null
  patch: PushPatch
  fields: Field[]
}

const parse = (value?: string) => {
  try { return value ? JSON.parse(value) : {} } catch { return {} }
}

/** 只导入有明确本机值的收藏字段。空值不会被解释成远端删除请求。 */
function sourcePatch(row: Row): PushPatch {
  return {
    ...(row.type ? { type: row.type } : {}),
    ...(row.ep > 0 ? { ep: row.ep } : {}),
    ...(row.rate > 0 ? { rate: row.rate } : {}),
    ...(row.tags.length ? { tags: row.tags } : {}),
    ...(row.comment ? { comment: row.comment } : {}),
    ...(row.private ? { private: true } : {}),
  }
}

export function prepareLocalImport(data: LocalProfileData, remote: Record<number, RemoteRow>, complete: boolean, nameOf: (id: number) => string): { items: ImportCandidate[]; unresolved: number } {
  if (data.profile.kind !== 'local') throw Error('Invalid local profile')
  const collections = parse(data.parts.collections)
  const tracking: Tracking = {
    ...collections,
    status: collections.status ?? {},
    watched: parse(data.parts.episodes),
    rates: collections.rates ?? {},
    memos: collections.memos ?? {},
    edited: collections.edited ?? {},
    cancelled: collections.cancelled ?? {},
  }
  const ids = Object.keys(tracking.status).map(Number).filter((id) => Number.isSafeInteger(id) && id > 0)
  const items: ImportCandidate[] = []
  let unresolved = 0
  for (const id of ids) {
    const current = remote[id]
    if (!current && !complete) { unresolved++; continue }
    const patch = sourcePatch(localRow(tracking, id))
    const baseline: Row = current ?? { type: 0, ep: 0, rate: 0, tags: [], comment: '', private: false }
    const fields = (Object.keys(patch) as Field[]).filter((field) => JSON.stringify(patch[field]) !== JSON.stringify(baseline[field]))
    if (fields.length) items.push({ id, name: nameOf(id), remote: current ?? null, patch, fields })
  }
  return { items, unresolved }
}

export function importFieldLabel(field: Field) {
  return ({ type: '收藏状态', ep: '观看进度', rate: '评分', tags: '标签', comment: '吐槽', private: '仅自己可见' } as const)[field]
}

export function importFieldValue(field: Field, value: PushPatch[Field]) {
  if (field === 'type') return TYPE_LABEL[Number(value) as keyof typeof TYPE_LABEL] ?? String(value)
  if (field === 'ep') return `${Number(value)} 话`
  if (field === 'rate') return `${Number(value)} / 10`
  if (field === 'tags') return (value as string[]).join('、')
  if (field === 'comment') return String(value)
  return value ? '是' : '否'
}

export function selectedImportPatch(item: ImportCandidate, selected: Set<Field>): PushPatch {
  const result: PushPatch = {}
  for (const field of item.fields) if (selected.has(field)) Object.assign(result, { [field]: item.patch[field] })
  return result
}

export function canImportItem(item: ImportCandidate, selected: Set<Field>) {
  const patch = selectedImportPatch(item, selected)
  return Object.keys(patch).length > 0 && (item.remote !== null || patch.type !== undefined)
}

export function importIdentityMatches(account: BgmAccount, identity: { id?: string; username?: string }) {
  return !!account.id && identity.id === account.id && identity.username === account.username
}

export function toStatus(type: number) {
  return TYPE_TO_STATUS[type]
}
