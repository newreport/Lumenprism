/**
 * 订阅源插件声明复核：官方 5 个 catalog 清单必须通过校验，且非法声明被拒。
 * 协议适配器仍在宿主，这里只验证“来源由插件声明”这一层契约。
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import { validateManifest } from '../apps/desktop/src/main/plugins/manifest'

function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
  if (!ok) process.exitCode = 1
}

const root = path.join(process.cwd(), 'apps', 'desktop', 'resources', 'plugins')
const expected = ['catalog-opds', 'catalog-komga', 'catalog-kavita', 'catalog-lanraragi', 'catalog-suwayomi']

for (const id of expected) {
  const file = path.join(root, id, 'plugin.json')
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
  const result = validateManifest(raw, id)
  check(`P1 ${id} 清单通过`, result.ok, result.ok ? '' : result.reason)
  if (result.ok) {
    const catalogs = result.manifest.contributes?.catalogs ?? []
    check(`P2 ${id} 至少声明一个来源`, catalogs.length >= 1 && catalogs[0]?.kind === id.replace('catalog-', ''))
  }
}

const badKind = validateManifest(
  {
    id: 'catalog-bad',
    name: { 'zh-Hans': '坏订阅源' },
    version: '1.0.0',
    apiVersion: 1,
    type: 'catalog',
    main: 'index.cjs',
    permissions: [],
    contributes: { catalogs: [{ kind: 'ftp', title: { 'zh-Hans': 'FTP' } }] }
  },
  'catalog-bad'
)
check('P3 未知协议 kind 被拒', !badKind.ok && badKind.reason.includes('kind'))

const empty = validateManifest(
  {
    id: 'catalog-empty',
    name: { 'zh-Hans': '空订阅源' },
    version: '1.0.0',
    apiVersion: 1,
    type: 'catalog',
    main: 'index.cjs',
    permissions: [],
    contributes: { catalogs: [] }
  },
  'catalog-empty'
)
check('P4 catalog 类型没有来源时拒绝加载', !empty.ok && empty.reason.includes('catalogs'))

const missing = validateManifest(
  {
    id: 'catalog-missing',
    name: { 'zh-Hans': '缺省订阅源' },
    version: '1.0.0',
    apiVersion: 1,
    type: 'catalog',
    main: 'index.cjs',
    permissions: []
  },
  'catalog-missing'
)
check('P4b catalog 类型完全缺 contributes 时拒绝加载', !missing.ok && missing.reason.includes('catalogs'))

const sameKey = validateManifest(
  {
    id: 'catalog-same-key',
    name: { 'zh-Hans': '同名单' },
    version: '1.0.0',
    apiVersion: 1,
    type: 'catalog',
    main: 'index.cjs',
    permissions: [],
    contributes: {
      settings: [
        {
          key: 'komga',
          title: { 'zh-Hans': 'Komga 开关' },
          group: 'general',
          default: false,
          type: 'boolean'
        }
      ],
      catalogs: [{ kind: 'komga', title: { 'zh-Hans': 'Komga' }, auth: 'api-key' }]
    }
  },
  'catalog-same-key'
)
check('P4c 设置 key 与订阅源 kind 同名不算冲突', sameKey.ok, sameKey.ok ? '' : sameKey.reason)

const duplicate = validateManifest(
  {
    id: 'catalog-dup',
    name: { 'zh-Hans': '重复' },
    version: '1.0.0',
    apiVersion: 1,
    type: 'catalog',
    main: 'index.cjs',
    permissions: [],
    contributes: {
      catalogs: [
        { kind: 'opds', title: { 'zh-Hans': 'OPDS' } },
        { kind: 'opds', title: { 'zh-Hans': 'OPDS 2' } }
      ]
    }
  },
  'catalog-dup'
)
check('P5 同一插件重复 kind 被拒', !duplicate.ok)

console.log('verify-catalog-plugins done')
