import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load } from './helper.mjs'

const { COLLECTION_STATES, cancellationDetails, pendingCancellations } = await load('/src/lib/collection.ts')
const base = { status: { 1: 'watching' }, watched: {}, rates: {}, memos: {} }
const check = (patch = {}, draft = false, conflicts = []) =>
  cancellationDetails({ ...base, ...patch }, 1, draft, conflicts)

test('五种状态单独存在时也返回确认摘要，不受其他作品或空值影响', () => {
  for (const { k } of COLLECTION_STATES) {
    assert.deepEqual(check({ status: { 1: k }, watched: { 1: 0, 2: 5 }, rates: { 1: 0, 2: 8 },
      memos: { 1: { tags: [' '], comment: '  ', private: false }, 2: { comment: 'other' } }
    }, false, [{ id: 2 }]),
    { watched: 0, rate: 0, tags: 0, comment: false, privateOnly: false, draft: false, conflict: false })
  }
})

test('任一有效记录、草稿或本作品的同步冲突都需要确认', () => {
  assert.equal(check({ watched: { 1: 3 } }).watched, 3)
  assert.equal(check({ rates: { 1: 9 } }).rate, 9)
  assert.equal(check({ memos: { 1: { private: true } } }).privateOnly, true)
  assert.equal(check({ memos: { 1: { tags: ['a', ' ', 'b'] } } }).tags, 2)
  assert.equal(check({ memos: { 1: { comment: 'hello' } } }).comment, true)
  assert.equal(check({}, true).draft, true)
  assert.equal(check({}, false, [{ id: 1 }]).conflict, true)
})

test('确认摘要只返回记录类型和数量，不包含标签或吐槽原文', () => {
  assert.deepEqual(check({ watched: { 1: 1 }, rates: { 1: 7 },
    memos: { 1: { tags: ['secret'], comment: 'private text', private: true } } }, true),
    { watched: 1, rate: 7, tags: 1, comment: true, privateOnly: true, draft: true, conflict: false })
})

test('待取消列表只列出当前 Bangumi 账号的条目，按最近操作排序并兼容旧版记录', () => {
  const tracking = { ...base, owner: 'a', cancelled: { 1: { at: 5 }, 3: { at: 20 }, 5: { at: 30, changed: true } } }
  for (const acc of [null, { username: 'b' }, { username: 'a', kind: 'local' }])
    assert.deepEqual(pendingCancellations(tracking, acc), [])
  assert.deepEqual(pendingCancellations(tracking, { username: 'a' }),
    [{ id: 5, at: 30, changed: true }, { id: 3, at: 20 }])
})
