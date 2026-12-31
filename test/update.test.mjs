import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fresh } from './helper.mjs'

const root = 'https://github.com/Kirigiri-Laina/AnimeCalendar/releases'
const targets = [
  ['windows', 'x86_64', 'AnimeCalendar-Windows-x64.zip'],
  ['macos', 'aarch64', 'AnimeCalendar-macOS-arm64.dmg'],
  ['macos', 'x86_64', 'AnimeCalendar-macOS-x64.dmg'],
  ['android', 'aarch64', 'AnimeCalendar-Android-arm64.apk'],
]

async function setup(t) {
  const state = {
    target: { os: 'windows', arch: 'x86_64' }, cached: null,
    release: {
      tag_name: 'v2.10.0', body: '**新版** 改进下载。\r\n\r\n## 其他',
      assets: [...targets.map((row) => row[2]), 'latest.json'].map(name => ({
        name, size: 100, browser_download_url: root + '/download/v2.10.0/' + name,
      })),
    },
  }
  const saved = { fetch: globalThis.fetch, window: globalThis.window, isTauri: globalThis.isTauri }
  t.after(() => Object.assign(globalThis, saved))
  globalThis.isTauri = true
  globalThis.window = { __TAURI_INTERNALS__: {
    invoke: async command => command === 'native_info' ? state.target : state.cached,
  } }
  globalThis.fetch = async (url, opts) => {
    assert.equal(url, 'https://api.github.com/repos/Kirigiri-Laina/AnimeCalendar/releases/latest')
    assert.equal(opts.credentials, 'omit')
    return Response.json(state.release)
  }
  const update = await fresh('/src/lib/update.ts')
  return { state, update }
}

test('按架构配对同一正式版本的包和签名清单，摘要只展示第一段', async t => {
  const { state, update } = await setup(t)
  for (const [os, arch, name] of targets) {
    state.target = { os, arch }
    const result = await update.checkLatestRelease('2.9.9')
    assert.equal(result.downloadName, name)
    assert.equal(result.inApp, true)
    assert.equal(result.notes, '新版 改进下载。')
    assert.equal(result.size, 100)
    assert.equal(result.releaseUrl, root + '/tag/v2.10.0')
  }
  state.target = { os: 'android', arch: 'x86_64' }
  const fallback = await update.checkLatestRelease('2.9.9')
  assert.equal(fallback.inApp, false)
  assert.equal(fallback.downloadUrl, fallback.releaseUrl)
})

test('签名清单缺失、跨版本或链接不匹配时只允许手动下载', async t => {
  const { state, update } = await setup(t)
  const { assets } = state.release
  const signed = assets.pop()
  assert.equal((await update.checkLatestRelease('2.6.0')).inApp, false)
  assets.push({ ...signed, browser_download_url: signed.browser_download_url.replace('v2.10.0', 'v2.9.0') })
  assert.equal((await update.checkLatestRelease('2.6.0')).inApp, false)
  assets.pop()
  assets.push(signed)
  assets[0].browser_download_url = root + '/download/v2.10.0/bad.exe'
  const result = await update.checkLatestRelease('2.6.0')
  assert.equal(result.inApp, false)
  assert.equal(result.downloadUrl, result.releaseUrl)
})

test('忽略草稿、预发布、同版和较旧版本，拒绝异常标签', async t => {
  const { state, update } = await setup(t)
  assert.equal(await update.checkLatestRelease('2.10.0'), null)
  assert.equal(await update.checkLatestRelease('3.0.0'), null)
  for (const flag of ['draft', 'prerelease']) {
    state.release[flag] = true
    assert.equal(await update.checkLatestRelease('2.6.0'), null)
    state.release[flag] = false
  }
  for (const tag of ['v2.10.0-rc.1', 'v2.10.0/../../other', 'v2.10.0?x', 'v2.10', '2.010.0']) {
    state.release.tag_name = tag
    await assert.rejects(update.checkLatestRelease('2.6.0'), /Invalid release tag/)
  }
})

test('离线只显示已校验且较新的包', async t => {
  const { state, update } = await setup(t)
  for (const v of [null, '2.4.0', '2.6.0', '3.0.0-dev']) {
    state.cached = v
    assert.equal(await update.cachedUpdate('2.6.0'), null)
  }
  state.cached = '2.6.1'
  const cached = await update.cachedUpdate('2.6.0')
  assert.equal(cached.inApp, true)
  assert.equal(cached.releaseUrl, root + '/tag/v2.6.1')
})

test('升级后保留跳过记录，自动下载默认关闭，公开数据开关独立', async () => {
  const { sanitizePersisted } = await fresh('/src/lib/store.ts')
  const original = { checkUpdates: false, publicUpdates: true, skippedVersion: '2.5.0' }
  const { settings } = sanitizePersisted({ settings: original })
  assert.deepEqual({ ...settings, ...original }, settings)
  assert.equal(settings.autoDownload, false)
  assert.equal(sanitizePersisted({ settings: { autoDownload: 'true' } }).settings.autoDownload, false)
  assert.equal(sanitizePersisted({ settings: { autoDownload: true } }).settings.autoDownload, true)
  assert.equal(sanitizePersisted({}).settings.checkUpdates, true)
})
