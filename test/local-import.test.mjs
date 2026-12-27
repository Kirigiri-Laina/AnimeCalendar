import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fresh } from './helper.mjs'

const local = {
  profile: { id: 'local:default', username: 'local', nickname: '本机账号', remember: true, kind: 'local' },
  parts: {
    collections: JSON.stringify({ status: { 11: 'watching', 12: 'wish' }, rates: { 11: 8 }, memos: { 11: { tags: ['local-tag'], comment: '本机记录' } } }),
    episodes: JSON.stringify({ 11: 4 }),
  },
}

test('导入预览只列有值且与 Bangumi 不同的字段，不把空值当删除', async () => {
  const mod = await fresh('/src/lib/localImport.ts')
  const remote = { 11: { type: 3, ep: 2, rate: 7, tags: ['remote-tag'], comment: '', private: false, at: 1 } }
  const result = mod.prepareLocalImport(local, remote, true, (id) => `Show ${id}`)
  assert.equal(result.unresolved, 0)
  assert.deepEqual(result.items.map(({ id, fields }) => [id, fields]), [
    [11, ['ep', 'rate', 'tags', 'comment']],
    [12, ['type']],
  ])
  const source = JSON.parse(local.parts.collections)
  assert.deepEqual(source.status, { 11: 'watching', 12: 'wish' })
  assert.equal(JSON.parse(local.parts.episodes)[11], 4)
})

test('远端读取不完整时不将未出现的条目判定为不存在', async () => {
  const mod = await fresh('/src/lib/localImport.ts')
  const result = mod.prepareLocalImport(local, {}, false, String)
  assert.deepEqual(result, { items: [], unresolved: 2 })
})

test('新收藏必须选择状态，逐字段选择只返回勾选值', async () => {
  const mod = await fresh('/src/lib/localImport.ts')
  const result = mod.prepareLocalImport(local, {}, true, String)
  const existing = result.items.find((item) => item.id === 11)
  const missing = result.items.find((item) => item.id === 12)
  assert.equal(mod.canImportItem(missing, new Set()), false)
  assert.equal(mod.canImportItem(missing, new Set(['type'])), true)
  assert.deepEqual(mod.selectedImportPatch(existing, new Set(['ep'])), { ep: 4 })
  assert.deepEqual(mod.selectedImportPatch(missing, new Set(['type'])), { type: 1 })
})

test('版本比较使用三段数字，不因标签 v 或前导零误判', async () => {
  const mod = await fresh('/src/lib/update.ts')
  assert.equal(mod.compareVersions('v2.10.0', '2.9.9'), 1)
  assert.equal(mod.compareVersions('2.4.0', 'v2.4.0'), 0)
  assert.equal(mod.compareVersions('2.3.9', '2.4.0'), -1)
})

test('更新检查按设备架构选择安装包，并拒绝非本仓库 Release 链接', async () => {
  const oldFetch = globalThis.fetch
  const oldWindow = globalThis.window
  const oldTauri = globalThis.isTauri
  globalThis.isTauri = true
  globalThis.window = { __TAURI_INTERNALS__: { invoke: async () => ({ os: 'macos', arch: 'aarch64' }) } }
  globalThis.fetch = async () => new Response(JSON.stringify({
    tag_name: 'v2.5.0', draft: false, prerelease: false,
    html_url: 'https://github.com/Kirigiri-Laina/AnimeCalendar/releases/tag/v2.5.0',
    assets: [
      { name: 'AnimeCalendar-macOS-arm64.dmg', browser_download_url: 'https://example.com/bad.dmg' },
      { name: 'AnimeCalendar-macOS-x64.dmg', browser_download_url: 'https://github.com/Kirigiri-Laina/AnimeCalendar/releases/download/v2.5.0/AnimeCalendar-macOS-x64.dmg' },
    ],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  try {
    const mod = await fresh('/src/lib/update.ts')
    const update = await mod.checkLatestRelease('2.4.0')
    assert.equal(update.version, '2.5.0')
    assert.equal(update.downloadName, undefined)
    assert.equal(update.downloadUrl, update.releaseUrl)
  } finally {
    globalThis.fetch = oldFetch
    globalThis.window = oldWindow
    globalThis.isTauri = oldTauri
  }
})
