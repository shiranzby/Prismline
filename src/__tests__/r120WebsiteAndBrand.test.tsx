import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const repoRoot = path.resolve(__dirname, '../..')

function readRepoFile(relPath: string): string {
  return readFileSync(path.join(repoRoot, relPath), 'utf8')
}

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = readFileSync(filePath)
  const signature = buf.subarray(0, 8)
  expect(signature.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true)
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20)
  }
}

function assertValidWebp(filePath: string): void {
  const buf = readFileSync(filePath)
  expect(buf.length).toBeGreaterThan(1024)
  expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF')
  expect(buf.subarray(8, 12).toString('ascii')).toBe('WEBP')
}

describe('R123 official website, spatial motion & commercial quality gates', () => {
  const emojiRegex = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/u

  it('contains zero emoji across website files and core docs', () => {
    for (const rel of [
      'website/index.html',
      'website/styles.css',
      'website/main.js',
      'README.md',
      'README_EN.md',
      'SECURITY.md',
      'THIRD_PARTY_NOTICES.md',
      'CHANGELOG.md'
    ]) {
      const text = readRepoFile(rel)
      const hit = text.match(emojiRegex)
      expect(hit, `Found forbidden emoji in ${rel}: ${hit?.[0] ?? ''}`).toBeNull()
    }
  })

  it('has valid website JS syntax and zero missing DOM IDs', () => {
    const html = readRepoFile('website/index.html')
    const rawJs = readRepoFile('website/main.js')
    const strippedJs = rawJs.replace(/^import\s.+$/gm, '')

    expect(() => new Function(strippedJs)).not.toThrow()

    const refs = new Set<string>()
    for (const m of rawJs.matchAll(/getElementById\(\s*['"]([a-zA-Z0-9_-]+)['"]\s*\)/g)) {
      refs.add(m[1])
    }
    for (const m of rawJs.matchAll(/querySelector\(\s*['"]#([a-zA-Z0-9_-]+)['"]\s*\)/g)) {
      refs.add(m[1])
    }

    const defined = new Set<string>()
    for (const m of html.matchAll(/\bid=['"]([a-zA-Z0-9_-]+)['"]/g)) {
      defined.add(m[1])
    }

    const missing = [...refs].filter((id) => !defined.has(id))
    expect(missing).toEqual([])
  })

  it('ships 10 normalized 160x160 icons, 4 uniform console screenshots, and 1200x630 OG cover', () => {
    const html = readRepoFile('website/index.html')
    const cards = html.match(/<article\s+class="cap-card\b/g) ?? []
    expect(cards.length).toBe(10)

    for (const keyword of [
      '十大核心能力',
      '高度自定义',
      '应用分流',
      '进程级',
      '链式代理',
      '节点池',
      'EasyTier',
      'Tailscale',
      '网络工具箱'
    ]) {
      expect(html).toContain(keyword)
    }

    for (let i = 1; i <= 10; i += 1) {
      const code = String(i).padStart(2, '0')
      expect(html).toContain(`./assets/icons/cap-${code}.png`)
      const iconPath = path.join(repoRoot, 'website', 'assets', 'icons', `cap-${code}.png`)
      expect(existsSync(iconPath), `Missing icon ${iconPath}`).toBe(true)
      expect(readPngDimensions(iconPath)).toEqual({ width: 160, height: 160 })
    }

    for (const name of ['dashboard', 'apps', 'chains', 'mesh']) {
      expect(html).toContain(`./assets/screens/screen-${name}.webp`)
      expect(html).toContain(`./assets/screens/screen-${name}-light.webp`)
      for (const suffix of ['', '-light']) {
        const screenPath = path.join(repoRoot, 'website', 'assets', 'screens', `screen-${name}${suffix}.webp`)
        expect(existsSync(screenPath), `Missing screenshot ${screenPath}`).toBe(true)
        assertValidWebp(screenPath)
      }
    }

    const ogPath = path.join(repoRoot, 'website', 'assets', 'og-cover.png')
    expect(existsSync(ogPath), 'Missing og-cover.png').toBe(true)
    expect(readPngDimensions(ogPath)).toEqual({ width: 1200, height: 630 })
  })

  it('enforces factual accuracy, confident non-defensive copy, SEO/OG, compliance and zero canvas thrash', () => {
    const html = readRepoFile('website/index.html')
    const css = readRepoFile('website/styles.css')
    const js = readRepoFile('website/main.js')

    for (const content of [html, css, js]) {
      expect(content).not.toMatch(/WinDivert/i)
      expect(content).not.toContain('三引擎')
      expect(content).not.toContain('壳体')
    }

    // No self-defensive showcase phrasing
    expect(html).not.toContain('而非概念渲染图')
    expect(html).not.toContain('无外层伪窗口包装')
    expect(html).not.toContain('隔离端口采样')
    expect(html).not.toContain('data-skin="sparkle"')
    expect(html).toContain('data-skin="prism"')

    // Minimal linear theme toggle without conflicting aria-pressed
    expect(html).toContain('id="theme-toggle-btn"')
    expect(html).not.toMatch(/id="theme-toggle-btn"[^>]*aria-pressed/)
    expect(html).not.toContain('<theme-button')
    expect(html).not.toContain('shiran-theme-v5')
    expect(html).not.toContain('prism-canvas')
    expect(html).not.toContain('chrome-dots')
    expect(js).not.toContain('getComputedStyle(document.documentElement)')

    // SEO & legal attribution
    expect(html).toContain('rel="canonical" href="https://shyblog.cc.cd/Prismline/"')
    expect(html).toContain('property="og:image" content="https://shyblog.cc.cd/Prismline/assets/og-cover.png"')
    expect(html).toContain('name="twitter:card" content="summary_large_image"')
    expect(html).toContain('Copyright (C) 2026 shiranzby')
    expect(html).toContain('THIRD_PARTY_NOTICES.md')
    expect(html).toContain('README_EN.md')
    expect(html).toContain('Get-FileHash')
    expect(html).toContain('releases/download/v0.8.0/Prismline_0.8.0_x64-setup.exe')
    expect(html).toContain('releases/download/v0.8.0/SHA256SUMS.txt')

    // Doc precision
    const secDoc = readRepoFile('SECURITY.md')
    expect(secDoc).toContain('tar.exe')
    expect(secDoc).toContain('EasyTier updater')
    const tpDoc = readRepoFile('THIRD_PARTY_NOTICES.md')
    expect(tpDoc).toContain('EasyTier')
    expect(tpDoc).toContain('Tailscale')
    expect(tpDoc).toContain('Wintun')

    // Fluid layout, PingFang SC, sticky-safe overflow, zero 8.3MB landing font download
    expect(css).toContain('PingFang SC')
    expect(css).toContain('overflow-x: clip')
    expect(css).not.toContain('win-caption-btns')
    expect(css).not.toContain('--icon-scale: 1.22')
    expect(html).toContain('id="story-view-toggle"')
    expect(html).toContain('五层六项')
    expect(html).not.toContain('六层自愈')
    expect(html).toContain('ghfast.top')
    expect(css).toContain('html[data-theme="light"] .gallery-panel:not(.is-active)')
    expect(css).toContain('html[data-theme="light"] .gallery-panel.is-active')
    expect(js).not.toContain('programmaticLockUntil')
    expect(css).not.toContain('HarmonyOS_Sans_SC_Regular.woff2')
    expect(css).not.toContain('scrollbar-gutter: stable')
    expect(html).toContain('application/ld+json')
    expect(html).toContain('property="og:image:alt"')
    expect(html).toContain('GPL-3.0-or-later')
    expect(html).toContain('CONTRIBUTING.md')
    expect(html).not.toContain('绑定低位端口')
    expect(html).not.toContain('额外自建节点池')
    expect(html).not.toContain('原子回滚恢复')
    expect(html).toContain('id="mobile-drawer-close"')
    expect(css).toContain('.js .story-track')
    expect(css).toContain('.js .gallery-track')
    expect(css).toContain('.cap-grid.is-converging .cap-card')
    const storyFn = js.slice(js.indexOf('function setupStoryTheater()'), js.indexOf('function setupCapabilityFilter()'))
    expect(storyFn).not.toContain('GALLERY_INTERRUPT_KEYS')
    expect(secDoc).toContain('ghfast.top')
    expect(existsSync(path.join(repoRoot, 'website', 'robots.txt'))).toBe(true)
    expect(existsSync(path.join(repoRoot, 'website', 'sitemap.xml'))).toBe(true)
  })

  it('enforces R123 5-mode scroll choreography, horizontal filmstrip, lightbox and WCAG 2.2 AA gates', () => {
    const html = readRepoFile('website/index.html')
    const css = readRepoFile('website/styles.css')
    const js = readRepoFile('website/main.js')

    // Static inert on stacked overlapping Story & Hero panels (NOT horizontal peek gallery panels)
    for (const id of [
      'spanel-1', 'spanel-2', 'spanel-3', 'spanel-4',
      'ppanel-apps', 'ppanel-chain', 'ppanel-mesh', 'ppanel-toolbox'
    ]) {
      expect(html.match(new RegExp(`id="${id}"[^>]*\\binert\\b`)), `Missing inert on #${id}`).not.toBeNull()
    }

    // Horizontal filmstrip + iris aperture + accessible lightbox + dialog mobile drawer
    for (const id of ['gallery-track', 'gallery-sticky', 'gallery-aperture', 'gallery-rail', 'gallery-lightbox', 'copy-hash-btn']) {
      expect(html).toContain(`id="${id}"`)
    }
    expect(html).toMatch(/id="story-steps"[^>]*aria-orientation="vertical"/)
    expect(html).toMatch(/id="mobile-drawer"[^>]*role="dialog"[^>]*aria-modal="true"/)

    // CSS gates: scroll-snap fallback, rotate(45deg) FAQ toggle, animation-play-state pause, no mobile slider hide
    expect(css).toContain('scroll-snap-type: x mandatory')
    expect(css).toContain('overscroll-behavior: contain')
    expect(css).toContain('rotate(45deg)')
    expect(css).toContain('animation-play-state: paused')
    expect(css).toContain('has-fade-right')
    expect(css).toContain('flex-wrap: wrap;')
    expect(css).not.toMatch(/\.preview-tabs\s+\.seg-slider\s*\{\s*display:\s*none/)
    expect(css).not.toMatch(/\.gallery-tabs\s+\.seg-slider\s*\{\s*display:\s*none/)

    // JS gates: zero scrollIntoView/preventDefault wheel hijack, full lock release, ResizeObserver, AbortController
    expect(js).not.toContain('scrollIntoView')
    expect(js).toContain('.scrollTo(')
    expect(js).not.toMatch(/wheel[\s\S]{0,80}preventDefault/)
    expect(js).toContain('syncGalleryImagesForTheme')
    expect(js).toContain('AbortController')
    expect(js).toContain('ResizeObserver')
    expect(js).toContain("aria-current', 'location'")
    expect(js).toContain("faq: 'faq'")
    expect(js).toContain('isStickyViewport')
  })
})
