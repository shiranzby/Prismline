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

describe('R120 official website & 3D capability icon pipeline', () => {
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

  it('renders 10 core capability cards with required features and valid 160x160 PNG icons', () => {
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

    for (const hydrationId of [
      'header-version',
      'release-tag',
      'dl-x64-setup',
      'dl-arm64-setup',
      'dl-x64-portable'
    ]) {
      expect(html).toContain(`id="${hydrationId}"`)
    }
  })

  it('uses fluid responsive layout, PingFang SC font stack, and sticky-safe overflow-x: clip', () => {
    const css = readRepoFile('website/styles.css')
    expect(css).toContain('PingFang SC')
    expect(css).toContain('overflow-x: clip')
    expect(css).not.toMatch(/body\s*\{[^}]*overflow-x\s*:\s*hidden/s)
    expect(css).not.toContain('min(1160px')
    expect(css).toContain('position: sticky')
    expect(css).toContain('clamp(')
  })
})
