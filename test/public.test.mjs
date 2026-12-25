import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { fresh } from './helper.mjs'

test('只切换到完整的公开快照，校验失败或远端回退时继续使用上一次数据', async () => {
  const { checkPublicData, publicFile, getPublicState } = await fresh('/src/lib/publicData.ts')
  const live = { generated_at: '2027-01-04T02:00:00Z', items: [{ bgmId: 619074 }], calendar: [{ id: 619074 }] }
  const files = {
    'live.json': live,
    'enhance.json': { entries: { 619074: { tags: ['历史'] } } },
    'seasons.json': { seasons: ['202610'] },
    'season-202610.json': { season: '202610', shows: [{ id: 1 }] },
  }
  const hashes = Object.fromEntries(Object.entries(files).map(([name, d]) => [name, createHash('sha256').update(JSON.stringify(d)).digest('hex')]))
  const catalog = { version: 1, generated: live.generated_at, files: hashes, report: { season: '202704', pending: [], conflicts: [] } }
  let bad = false
  globalThis.fetch = async (url, options) => {
    if (!url.startsWith('https://')) return new Response(null, { status: 404 })
    assert.equal(options.credentials, 'omit')
    assert.equal(options.headers, undefined)
    const name = url.split('/').pop()
    if (name === 'catalog.json') return Response.json(catalog)
    return Response.json(bad && name === 'live.json' ? {} : files[name])
  }
  assert.equal(await checkPublicData(), true)
  assert.deepEqual(await publicFile('season-202610.json'), files['season-202610.json'])
  bad = true
  catalog.generated = '2027-02-01T02:00:00Z'
  catalog.files['live.json'] = 'a'.repeat(64)
  assert.equal(await checkPublicData(), false)
  assert.deepEqual(await publicFile('live.json'), live)
  assert.equal(getPublicState().phase, 'offline')
  catalog.generated = '2026-04-01T00:00:00Z'
  assert.equal(await checkPublicData(), false)
  assert.deepEqual(await publicFile('live.json'), live)
})
