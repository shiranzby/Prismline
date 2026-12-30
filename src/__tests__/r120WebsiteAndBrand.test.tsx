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

describe('R120/R121 official website & commercial quality gates', () => {
  const emojiRegex = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/u

  it('contains zero emoji across website files and README documents', () => {
    for (const rel of [
      'website/index.html',
      'website/styles.css',
      'website/main.js',
      'README.md',
      'README_EN.md'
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

  it('renders 10 core capability cards with required features, 160x160 icons and 4 real console screenshots', () => {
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
      const dim = readPngDimensions(iconPath)
      expect(dim).toEqual({ width: 160, height: 160 })
    }

    for (const name of ['dashboard', 'apps', 'chains', 'mesh']) {
      expect(html).toContain(`./assets/screens/screen-${name}.webp`)
      const screenPath = path.join(repoRoot, 'website', 'assets', 'screens', `screen-${name}.webp`)
      expect(existsSync(screenPath), `Missing screenshot ${screenPath}`).toBe(true)
      assertValidWebp(screenPath)
    }

    for (const hydrationId of [
      'header-version',
      'release-tag',
      'hero-dl-primary',
      'dl-x64-setup',
      'dl-arm64-setup',
      'dl-x64-portable',
      'dl-arm64-portable',
      'dl-sha256'
    ]) {
      expect(html).toContain(`id="${hydrationId}"`)
    }
  })

  it('enforces R121 factual accuracy, minimal theme toggle, zero canvas thrash and accessibility gates', () => {
    const html = readRepoFile('website/index.html')
    const css = readRepoFile('website/styles.css')
    const js = readRepoFile('website/main.js')

    // Zero unimplemented engine claims across website
    for (const content of [html, css, js]) {
      expect(content).not.toMatch(/WinDivert/i)
      expect(content).not.toContain('三引擎')
    }

    // Minimal linear theme toggle (no shiran-theme-v5 cloud pill on landing site)
    expect(html).toContain('id="theme-toggle-btn"')
    expect(html).not.toContain('<theme-button')
    expect(html).not.toContain('shiran-theme-v5')
    expect(js).not.toContain('shiran-theme-v5')

    // Zero canvas beams / macOS window dots / per-frame root style reads
    expect(html).not.toContain('prism-canvas')
    expect(html).not.toContain('chrome-dots')
    expect(js).not.toContain('prism-canvas')
    expect(js).not.toContain('getComputedStyle(document.documentElement)')

    // Required commercial sections and mobile drawer
    for (const id of ['mobile-menu-btn', 'mobile-drawer', 'gallery', 'security', 'faq']) {
      expect(html).toContain(`id="${id}"`)
    }

    // Fluid layout, PingFang SC stack, sticky-safe overflow-x: clip, focus-visible ring
    expect(css).toContain('PingFang SC')
    expect(css).toContain('overflow-x: clip')
    expect(css).not.toMatch(/body\s*\{[^}]*overflow-x\s*:\s*hidden/s)
    expect(css).not.toContain('min(1160px')
    expect(css).toContain('position: sticky')
    expect(css).toContain('clamp(')
    expect(css).toContain(':focus-visible')
  })
})
