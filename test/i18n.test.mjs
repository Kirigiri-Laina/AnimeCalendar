/** 词典与界面一致:界面用到的文字四种语言都有词条,词典里没有多余的词条 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { load } from './helper.mjs'

const sources = () => ['src', 'src/lib', 'src/components'].flatMap((d) => readdirSync(new URL(`../${d}/`, import.meta.url)).filter((f) => /\.tsx?$/.test(f) && f !== 'i18n.ts').map((f) => `${d}/${f}`))

test('t() 用到的文字都有繁中、日文、英文', async () => {
  const { setLang, t } = await load('/src/lib/i18n.ts')
  const missing = []
  setLang('en') // 词条是三种译文一组,英文没有就是整条没有
  for (const f of sources()) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
    for (const call of src.matchAll(/\bt\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g))
      for (const [, , text] of call[1].matchAll(/(['"])((?:(?!\1).)*\p{Script=Han}(?:(?!\1).)*)\1/gu))
        if (/\p{Script=Han}/u.test(t(text))) missing.push(`${f}: ${text}`)
  }
  setLang('zh-Hans')
  assert.deepEqual([...new Set(missing)], [])
})

test('长说明在简体中文中显示正文，不显示词条短名称', async () => {
  const { setLang, t } = await load('/src/lib/i18n.ts')
  setLang('zh-Hans')
  for (const key of [
    '本机账号说明', '本机账号同步说明', '本机账号统计说明',
    '切换账号时保留原账号', '登录 Bangumi 后使用说明', '使用说明开场',
    '使用说明公开数据', '使用说明筛选', '使用说明评分区间', '使用说明个人记录', '使用说明追番状态', '使用说明同步', '使用说明导入', '使用说明更新',
  ]) assert.notEqual(t(key), key, key)
  assert.match(t('本机账号说明'), /只保存在这台设备，不支持跨设备同步/)
  assert.match(t('使用说明追番状态'), /标记为「在看」.*「我的追番」/)
  assert.match(t('使用说明追番状态'), /Bangumi API 没有删除收藏的接口/)
  assert.notEqual(t('本机账号简短提示'), t('本机账号说明'))
  assert.ok(t('本机账号简短提示').length < t('本机账号说明').length)
})

/** 去掉注释:注释里引号括起来的文字不算引用 */
const code = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, '$1')

test('词典里没有界面已经不用的词条', async () => {
  const { dictKeys } = await load('/src/lib/i18n.ts')
  // 文字可能写在数组、对象里再交给 t(),所以按“源码里有没有这个字符串”判断
  const all = sources().map(code).join('\n')
  assert.deepEqual(dictKeys().filter((k) => !all.includes(`'${k}'`) && !all.includes(`"${k}"`)), [])
})
