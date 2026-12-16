#!/usr/bin/env node
/**
 * 第十八批：三棵独立界面树（desktop / tablet / mobile）静态验收。
 *
 * 口径：
 * - compact ≤639 → mobile；640–1199 → tablet；≥1200 → desktop。
 * - AppTree 三值；treeForTier 三分支；medium density 按横竖屏。
 * - AppRoot 互斥挂载，tablet/mobile 仅按需懒加载，不做跨树空闲预取。
 * - data-lp-tree 只写在 <html>；壳层根使用 data-lp-tree-root。
 * - tablet 独立组件、不 import features/mobile 或 features/pages。
 * - tablet 样式全部挂 html[data-lp-tree='tablet']，无 !important / vh / dvh。
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const postcss = require('postcss')

const root = path.resolve(__dirname, '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')
const exists = (rel) => fs.existsSync(path.join(root, rel))

const responsive = read('apps/desktop/src/shared/responsive.ts')
const appTree = read('apps/desktop/src/renderer/src/lib/appTree.ts')
const useLayoutTier = read('apps/desktop/src/renderer/src/lib/useLayoutTier.ts')
const appRoot = read('apps/desktop/src/renderer/src/AppRoot.tsx')
const main = read('apps/desktop/src/renderer/src/main.tsx')
const mobileShell = read('apps/desktop/src/renderer/src/features/mobile/shell/MobileShell.tsx')
const tabletShell = read('apps/desktop/src/renderer/src/features/tablet/shell/TabletShell.tsx')
const tabletRail = read('apps/desktop/src/renderer/src/features/tablet/shell/TabletRail.tsx')
const tabletSubTabs = read('apps/desktop/src/renderer/src/features/tablet/shell/TabletSubTabs.tsx')
const tabletLibrary = read('apps/desktop/src/renderer/src/features/tablet/screens/library/TabletLibraryScreen.tsx')
const tabletContinue = read('apps/desktop/src/renderer/src/features/tablet/screens/continue/TabletContinueScreen.tsx')
const tabletNotes = read('apps/desktop/src/renderer/src/features/tablet/screens/notes/TabletNotesScreen.tsx')
const tabletOrganize = read('apps/desktop/src/renderer/src/features/tablet/screens/organize/TabletOrganizeScreen.tsx')
const tabletOrganizeHome = read('apps/desktop/src/renderer/src/features/tablet/screens/organize/OrganizeHome.tsx')
const tabletOrganizeTags = read('apps/desktop/src/renderer/src/features/tablet/screens/organize/OrganizeTags.tsx')
const tabletOrganizeHealth = read('apps/desktop/src/renderer/src/features/tablet/screens/organize/OrganizeCheckup.tsx')
const tabletStats = read('apps/desktop/src/renderer/src/features/tablet/screens/stats/TabletStatsScreen.tsx')
const tabletSettings = read('apps/desktop/src/renderer/src/features/tablet/screens/settings/TabletSettingsScreen.tsx')

function check(name, fn) {
  try {
    fn()
    console.log(`  ✓ ${name}`)
  } catch (error) {
    console.error(`  ✗ ${name}`)
    console.error(`    ${error.message}`)
    process.exitCode = 1
  }
}

console.log('响应式三树口径')

check('断点常量为 639 / 1199', () => {
  assert.match(responsive, /BREAKPOINT_COMPACT_MAX\s*=\s*639/)
  assert.match(responsive, /BREAKPOINT_MEDIUM_MAX\s*=\s*1199/)
  assert.doesNotMatch(responsive, /BREAKPOINT_MEDIUM_MAX\s*=\s*1023/)
  assert.match(responsive, /type LayoutTier\s*=\s*'compact'\s*\|\s*'medium'\s*\|\s*'expanded'/)
})

check('LAYOUT_TIER_QUERY 覆盖三档', () => {
  assert.match(responsive, /LAYOUT_TIER_QUERY/)
  assert.match(responsive, /compact:[\s\S]*BREAKPOINT_COMPACT_MAX/)
  assert.match(responsive, /medium:[\s\S]*BREAKPOINT_COMPACT_MAX \+ 1[\s\S]*BREAKPOINT_MEDIUM_MAX/)
  assert.match(responsive, /expanded:[\s\S]*BREAKPOINT_MEDIUM_MAX \+ 1/)
})

check('AppTree 与 treeForTier 为三分支', () => {
  assert.match(appTree, /type AppTree\s*=\s*'desktop'\s*\|\s*'tablet'\s*\|\s*'mobile'/)
  assert.match(appTree, /tier === 'expanded'[\s\S]*return 'desktop'/)
  assert.match(appTree, /tier === 'medium'[\s\S]*return 'tablet'/)
  assert.match(appTree, /return 'mobile'/)
})

check('medium density 按横竖屏写入，expanded 删除', () => {
  assert.match(appTree, /tier === 'compact'[\s\S]*root\.dataset\.lpDensity\s*=\s*'compact'/)
  assert.match(appTree, /innerWidth\s*>=\s*(?:window\.)?innerHeight[\s\S]*'landscape'[\s\S]*'portrait'/)
  assert.match(appTree, /tier === 'expanded'[\s\S]*delete root\.dataset\.lpDensity/)
})

check('useAppTree / useTouchLayout / useCompactLayout 语义正确', () => {
  assert.match(useLayoutTier, /treeForTier\(useLayoutTier\(\)\)/)
  assert.match(useLayoutTier, /tier === 'compact' \|\| tier === 'medium'/)
  assert.match(useLayoutTier, /tier === 'compact'/)
})

check('AppRoot 静态 desktop、懒加载 tablet/mobile、互斥渲染且无 key 复用', () => {
  assert.match(appRoot, /import\s*\{\s*AppShell\s*\}\s*from\s*'(?:@\/features\/shell|.\/features\/shell)\/AppShell'/)
  assert.match(appRoot, /lazy\(\(\)\s*=>\s*import\('@\/features\/tablet\/shell\/TabletShell'\)/)
  assert.match(appRoot, /lazy\(\(\)\s*=>\s*import\('@\/features\/mobile\/shell\/MobileShell'\)/)
  assert.match(appRoot, /if \(tree === 'desktop'\) return <AppShell\s*\/>/)
  assert.match(appRoot, /if \(tree === 'tablet'\)[\s\S]*<TabletShell\s*\/>/)
  assert.match(appRoot, /<MobileShell\s*\/>/)
  assert.doesNotMatch(appRoot, /<AppShell[^>]*key=/)
  assert.doesNotMatch(appRoot, /<TabletShell[^>]*key=/)
  assert.doesNotMatch(appRoot, /<MobileShell[^>]*key=/)
  assert.doesNotMatch(appRoot, /prefetchTree|requestIdleCallback|cancelIdleCallback/)
})

check('AppRoot 骨架带独立 testid，且不写 data-lp-tree', () => {
  assert.match(appRoot, /data-testid="tablet-shell-skeleton"/)
  assert.match(appRoot, /data-testid="mobile-shell-skeleton"/)
  assert.doesNotMatch(appRoot, /data-lp-tree=/)
})

check('data-lp-tree 只出现在 html 根属性写入与 CSS 作用域，壳层根使用 root 属性', () => {
  assert.doesNotMatch(mobileShell, /data-lp-tree=/)
  assert.match(mobileShell, /data-lp-tree-root="mobile"/)
  assert.doesNotMatch(tabletShell, /data-lp-tree=/)
  assert.match(tabletShell, /data-lp-tree-root="tablet"/)
  assert.match(tabletShell, /className="lp-t-shell[^"]*"/)
})

check('TabletShell 导轨、屏宿主与阅读器契约完整', () => {
  assert.match(tabletRail, /data-testid="tablet-rail"/)
  assert.match(tabletRail, /data-testid=\{`tablet-rail-\$\{item\.key\}`\}/)
  for (const key of ['library', 'continue', 'notes', 'organize', 'stats', 'settings']) {
    assert.match(tabletRail, new RegExp(`key: '${key}'`))
  }
  assert.match(tabletShell, /data-lp-screen-host=\{screenKey\}/)
  assert.match(tabletShell, /data-lp-screen-host="reader"/)
  assert.match(tabletShell, /data-lp-screen="reader"/)
  assert.match(tabletShell, /<TabletLibraryScreen\s*\/>/)
  assert.match(tabletShell, /<TabletContinueScreen\s*\/>/)
  assert.match(tabletShell, /<TabletNotesScreen\s*\/>/)
  assert.match(tabletShell, /<TabletOrganizeScreen/)
  assert.match(tabletShell, /<TabletStatsScreen/)
  assert.match(tabletShell, /<TabletSettingsScreen\s*\/>/)
})

check('平板屏不依赖 mobile/pages 屏幕组件', () => {
  const tabletDir = path.join(root, 'apps/desktop/src/renderer/src/features/tablet')
  const files = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.(tsx?|css)$/.test(entry.name)) files.push(full)
    }
  }
  walk(tabletDir)
  assert.ok(files.length >= 16, `tablet 文件数异常：${files.length}`)
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8')
    assert.doesNotMatch(
      text,
      /from\s+['"](?:@\/)?features\/mobile\//,
      `${path.relative(root, file)} 仍 import features/mobile`
    )
    assert.doesNotMatch(
      text,
      /from\s+['"](?:@\/)?features\/pages\//,
      `${path.relative(root, file)} 仍 import features/pages`
    )
  }
})

check('平板各屏 testid / 子页 / 数据契约存在', () => {
  assert.match(tabletLibrary, /data-testid="library-scroller"/)
  assert.match(tabletContinue, /data-testid="continue-page"/)
  assert.match(tabletContinue, /tablet-continue-tabs/)
  assert.match(tabletNotes, /data-testid="notes-page"/)
  assert.match(tabletNotes, /tablet-notes-tabs/)
  assert.match(tabletStats, /data-testid="stats-page"/)
  assert.match(tabletStats, /tablet-stats-tabs/)
  assert.match(tabletSettings, /data-testid="settings-page"/)
  assert.match(tabletSettings, /data-testid="settings-groups"/)
  assert.match(tabletSettings, /data-testid="settings-intro"/)
  assert.match(tabletSettings, /data-settings-group-id=\{item\.key\}/)
  assert.equal((tabletSettings.match(/data-settings-group-id=\{item\.key\}/g) || []).length, 1)
  assert.match(tabletSubTabs, /data-subtab=\{option\.value\}/)
  assert.match(tabletOrganizeHome, /tablet-organize-health/)
  assert.match(tabletOrganizeHome, /tablet-organize-tags/)
  assert.match(tabletOrganizeHome, /tablet-organize-collections/)
  assert.match(tabletOrganizeHome, /organize-landing-page/)
  assert.match(tabletOrganizeHealth, /organize-health-page/)
  assert.match(tabletOrganizeTags, /organize-tags-page/)
  assert.match(tabletOrganizeTags, /organize-collections-page/)
})

check('触控树九份 CSS 随各自 lazy 壳层加载，main 不静态引入', () => {
  const mobileStyles = [
    'v17-shell.css',
    'v17-library.css',
    'v17-continue.css',
    'v17-notes.css',
    'v17-stats.css',
    'v17-workbench.css',
    'v17-settings.css',
    'v17-reader.css',
    'v17-ui.css'
  ]
  const tabletStyles = [
    'v18-shell.css',
    'v18-library.css',
    'v18-continue.css',
    'v18-notes.css',
    'v18-stats.css',
    'v18-workbench.css',
    'v18-settings.css',
    'v18-reader.css',
    'v18-ui.css'
  ]
  const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const importIndex = (source, specifier) => {
    const match = source.match(new RegExp(`import\\s+['"]${escapeRegExp(specifier)}['"]`))
    return match ? match.index : -1
  }

  assert.doesNotMatch(main, /styles\/mobile\/v17-/)
  assert.doesNotMatch(main, /styles\/tablet\/v18-/)
  assert.match(main, /import\s+['"]\.\/styles\/responsive\.css['"]/)
  assert.match(main, /import\s+['"]\.\/styles\/button-scale\.css['"]/)

  let previousMobileIndex = -1
  for (const name of mobileStyles) {
    const rel = `apps/desktop/src/renderer/src/styles/mobile/${name}`
    assert.ok(exists(rel), `缺少 ${rel}`)
    const specifier = `../../../styles/mobile/${name}`
    const index = importIndex(mobileShell, specifier)
    assert.ok(index >= 0, `MobileShell 未按顺序引入 ${specifier}`)
    assert.ok(index > previousMobileIndex, `MobileShell CSS 顺序错误：${name}`)
    previousMobileIndex = index
  }

  let previousTabletIndex = -1
  for (const name of tabletStyles) {
    const rel = `apps/desktop/src/renderer/src/styles/tablet/${name}`
    assert.ok(exists(rel), `缺少 ${rel}`)
    const specifier = `../../../styles/tablet/${name}`
    const index = importIndex(tabletShell, specifier)
    assert.ok(index >= 0, `TabletShell 未按顺序引入 ${specifier}`)
    assert.ok(index > previousTabletIndex, `TabletShell CSS 顺序错误：${name}`)
    previousTabletIndex = index
  }

  const rendererRoot = path.join(root, 'apps/desktop/src/renderer/src')
  const cssImporters = []
  const walkForCssImports = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walkForCssImports(full)
        continue
      }
      if (!/\.(tsx?|jsx?)$/.test(entry.name)) continue
      const source = fs.readFileSync(full, 'utf8')
      const importsMobile = /import\s+['"][^'"]*styles\/mobile\/v17-/.test(source)
      const importsTablet = /import\s+['"][^'"]*styles\/tablet\/v18-/.test(source)
      if (importsMobile || importsTablet) {
        cssImporters.push(path.relative(root, full).split(path.sep).join('/'))
      }
    }
  }
  walkForCssImports(rendererRoot)
  assert.deepEqual(
    cssImporters.sort(),
    [
      'apps/desktop/src/renderer/src/features/mobile/shell/MobileShell.tsx',
      'apps/desktop/src/renderer/src/features/tablet/shell/TabletShell.tsx'
    ],
    `触控树 CSS 只能由各自壳层引入，实际：${cssImporters.join(', ')}`
  )

  for (const name of tabletStyles) {
    const css = read(`apps/desktop/src/renderer/src/styles/tablet/${name}`)
    const rootNode = postcss.parse(css)
    rootNode.walkRules((rule) => {
      if (rule.parent && rule.parent.type === 'atrule' && /keyframes$/i.test(rule.parent.name)) return
      for (const selector of rule.selectors) {
        assert.ok(
          selector.includes("html[data-lp-tree='tablet']"),
          `${name} 选择器未限定 tablet：${selector}`
        )
      }
      rule.walkDecls((decl) => {
        assert.notEqual(decl.important, true, `${name} 出现 !important`)
        assert.doesNotMatch(
          decl.value,
          /(?<![\w-])(?:\d+(?:\.\d+)?|\.\d+)v(?:h|dvh)\b/,
          `${name} 出现 vh/dvh：${decl.prop}: ${decl.value}`
        )
      })
    })
  }
})

if (process.exitCode) {
  console.error('\n响应式三树验收未通过。')
  process.exit(process.exitCode)
} else {
  console.log('\n响应式三树验收通过。')
}
