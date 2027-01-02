import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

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

describe('Prismline website, product previews and distribution', () => {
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

  it('ships the display font and license, four themed console views and an OG cover', () => {
    const html = readRepoFile('website/index.html')
    const page = new DOMParser().parseFromString(html, 'text/html')
    expect(readFileSync(path.join(repoRoot, 'website/assets/instrument-sans.woff2')).toString('ascii', 0, 4)).toBe('wOF2')
    expect(readRepoFile('website/assets/instrument-sans-OFL.txt')).toContain('SIL OPEN FONT LICENSE')
    const assets: string[] = []
    for (const name of ['dashboard', 'apps', 'chains', 'mesh']) {
      assets.push('screens/screen-' + name, 'screens/screen-' + name + '-light')
    }
    for (const asset of assets) {
      const url = './assets/' + asset + '.webp'
      expect(html).toContain(url)
      assertValidWebp(path.join(repoRoot, 'website', url))
    }
    const previews = page.querySelectorAll('.screen img')
    expect(previews).toHaveLength(4)
    for (const img of previews) {
      expect(img.getAttribute('width')).toBe('1360')
      expect(img.getAttribute('height')).toBe('850')
      expect(img.getAttribute('alt')).toBeTruthy()
    }
    const ogPath = path.join(repoRoot, 'website', 'assets', 'og-cover.png')
    expect(readPngDimensions(ogPath)).toEqual({ width: 1200, height: 630 })
  })

  it('keeps SEO, product claims, license attribution and real demo destinations consistent', () => {
    const html = readRepoFile('website/index.html')
    const css = readRepoFile('website/styles.css')
    const js = readRepoFile('website/main.js')
    const page = new DOMParser().parseFromString(html, 'text/html')
    const app = readRepoFile('src/App.tsx')
    const links = page.querySelectorAll('a[href^="./demo/?page="]')
    expect(links).toHaveLength(11)
    expect(new Set([...links].map(link => link.getAttribute('href'))).size).toBe(10)
    for (const link of links) {
      const key = link.getAttribute('href')!.split('=')[1]
      expect(app).toContain("page === '" + key + "'")
    }
    expect(page.querySelectorAll('h1')).toHaveLength(1)
    expect(page.querySelectorAll('details[itemprop="mainEntity"]')).toHaveLength(11)
    expect(page.querySelectorAll('figure[hidden], figure[inert]')).toHaveLength(0)
    for (const anchor of page.querySelectorAll('a[href^="#"]')) {
      expect(page.querySelector(anchor.getAttribute('href')!)).toBeTruthy()
    }
    expect(html).not.toMatch(/WinDivert|三引擎|六层自愈|而非概念渲染图|无外层伪窗口包装|隔离端口采样/i)
    expect(html).not.toContain('双跳')
    expect(page.querySelectorAll('.process option[value="2"]')).toHaveLength(3)
    for (const option of page.querySelectorAll('.process option[value="2"]')) {
      expect(option.textContent).toBe('链式')
    }
    expect(html).toContain('五层六项')
    expect(html).toContain('ghfast.top')
    expect(css).toContain('PingFang SC')
    expect(css).toContain('prefers-reduced-motion')
    expect(css).toContain('object-fit: contain')
    expect(css).not.toContain('HarmonyOS_Sans_SC_Regular.woff2')
    expect(js).not.toContain("'wheel'")
    expect(js).toContain('AbortController')
    // SEO & legal attribution
    expect(html).toContain('rel="canonical" href="https://shyblog.cc.cd/Prismline/"')
    expect(html).toContain('property="og:image" content="https://shyblog.cc.cd/Prismline/assets/og-cover.png"')
    expect(html).toContain('name="twitter:card" content="summary_large_image"')
    expect(html).toContain('Copyright (C) 2026 shiranzby')
    expect(html).toContain('THIRD_PARTY_NOTICES.md')
    expect(html).toContain('README_EN.md')
    expect(html).toContain('Get-FileHash')
    expect(html).toContain('releases/download/v0.9.1/Prismline_0.9.1_x64-setup.exe')
    expect(html).toContain('releases/download/v0.9.1/SHA256SUMS.txt')

    // Doc precision
    const secDoc = readRepoFile('SECURITY.md')
    expect(secDoc).toContain('tar.exe')
    expect(secDoc).toContain('EasyTier updater')
    const tpDoc = readRepoFile('THIRD_PARTY_NOTICES.md')
    expect(tpDoc).toContain('EasyTier')
    expect(tpDoc).toContain('Tailscale')
    expect(tpDoc).toContain('Wintun')

    expect(html).toContain('application/ld+json')
    expect(html).toContain('property="og:image:alt"')
    expect(html).toContain('GPL-3.0-or-later')
    expect(html).toContain('CONTRIBUTING.md')
    expect(secDoc).toContain('ghfast.top')
    expect(existsSync(path.join(repoRoot, 'website', 'robots.txt'))).toBe(true)
    expect(existsSync(path.join(repoRoot, 'website', 'sitemap.xml'))).toBe(true)
  })

  function openWebsite(overrides = {}, canvas?: object) {
    const page = new DOMParser().parseFromString(readRepoFile('website/index.html'), 'text/html')
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const site = frame.contentDocument!
    const script = readRepoFile('website/main.js')
    const offline = vi.fn().mockRejectedValue(new Error('offline'))
    const events = { addEventListener: vi.fn(), innerHeight: 800, ...overrides }
    site.body.innerHTML = page.body.innerHTML
    if (canvas) Object.defineProperty(site.querySelector('canvas')!, 'getContext', { value: () => canvas })
    new Function('fetch', 'window', 'document', script)(offline, events, site)
    return { site, frame }
  }

  it('joins every light path at the prism faces and responds to simulated route changes', () => {
    const { site, frame } = openWebsite()
    try {
      const coords = (path: Element) => path.getAttribute('d')!.match(/-?[\d.]+/g)!.map(Number)
      const [top, tip, left, base] = coords(site.querySelector('#facet')!)
      const [, , backX, backY, rightX, rightY] = coords(site.querySelector('#side')!)
      const junction = coords(site.querySelector('#junction path')!)
      const [x1, y1, x2, y2] = junction
      expect(x1).toBeCloseTo(top + (left - top) * (y1 - tip) / (base - tip))
      expect(x2).toBeCloseTo(backX + (rightX - backX) * (y2 - backY) / (rightY - backY))
      const feeds = site.querySelectorAll('#feeds path')
      expect(feeds.length).toBeGreaterThanOrEqual(3)
      for (const path of feeds) expect(coords(path).slice(-2)).toEqual([x1, y1])
      const rays = site.querySelectorAll('#ribbons path')
      expect(rays.length).toBeGreaterThanOrEqual(3)
      for (const path of rays) expect(coords(path).slice(0, 2)).toEqual([x2, y2])

      const source = site.querySelector<HTMLSelectElement>('.process select')!
      source.value = '1'
      source.dispatchEvent(new Event('change'))
      expect(site.querySelector('.bundle.route-0')).toHaveClass('unused')
      expect(site.querySelector('#route-log')).toHaveTextContent('Chrome → 本地直连')
      source.value = '2'
      source.dispatchEvent(new Event('change'))
      expect(site.querySelector('.actions .secondary')).toHaveAttribute('href', './demo/?page=chains')
      const reset = site.querySelector<HTMLButtonElement>('#reset-routes')!
      reset.click()
      expect(source.value).toBe('0')
      expect(site.querySelector('.actions .secondary')).toHaveAttribute('href', './demo/?page=apps')
      expect(site.activeElement).toBe(site.querySelector('.process .cselect-btn'))
      expect(site.querySelector('.bundle.unused')).toBeNull()
      expect(reset).toBeDisabled()
    } finally {
      frame.remove()
    }
  })

  it('animates the strands without moving the junction and stops on pause', () => {
    const canvas = {
      clearRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
      bezierCurveTo: vi.fn(), stroke: vi.fn(), setLineDash: vi.fn(), setTransform: vi.fn(), translate: vi.fn()
    }
    const schedule = vi.fn((_callback: FrameRequestCallback) => 1)
    const cancel = vi.fn()
    const { site, frame } = openWebsite({
      CanvasRenderingContext2D: true,
      devicePixelRatio: 1,
      requestAnimationFrame: schedule,
      cancelAnimationFrame: cancel
    }, canvas)
    try {
      const motion = site.querySelector<HTMLButtonElement>('#motion')!
      const spine = site.querySelector('#ribbons .aura')!
      const initial = spine.getAttribute('d')!
      const nextFrame = schedule.mock.calls.at(-1)![0]
      nextFrame(performance.now() + 64)
      expect(spine.getAttribute('d')).not.toBe(initial)
      const origin = initial.match(/[\d.]+/g)!.slice(0, 2).map(Number)
      expect(canvas.moveTo).toHaveBeenCalled()
      expect(canvas.moveTo.mock.calls.every(([x, y]) => x === origin[0] && y === origin[1])).toBe(true)
      motion.click()
      expect(motion).toHaveAttribute('aria-label', '播放光路动画')
      expect(cancel).toHaveBeenCalled()
      schedule.mockClear()
      motion.click()
      expect(schedule).toHaveBeenCalledOnce()
    } finally {
      frame.remove()
    }
  })

  it('switches previews by keyboard and ties each checksum command to the chosen package', async () => {
    const { site, frame } = openWebsite()
    try {
      const tabs = site.querySelectorAll<HTMLAnchorElement>('[role="tab"]')
      expect(tabs).toHaveLength(4)
      tabs[0].focus()
      tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
      expect(site.activeElement).toBe(tabs[1])
      tabs[1].dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }))
      expect(tabs[1]).toHaveAttribute('aria-selected', 'true')
      expect(site.querySelectorAll('figure:not([hidden])')).toHaveLength(1)
      expect(site.querySelector('#view-chains')).not.toHaveAttribute('hidden')
      const select = site.querySelector<HTMLSelectElement>('#file')!
      expect(select.options).toHaveLength(4)
      for (const option of select.options) {
        select.value = option.value
        select.dispatchEvent(new Event('change'))
        expect(site.querySelector('#command')).toHaveTextContent(option.value)
        expect(site.querySelector('.packages a[href$="' + option.value + '"]')).toBeTruthy()
      }
      await Promise.resolve()
    } finally {
      frame.remove()
    }
  })

  it('uses blue liquid glass styling with zero legacy orange primary tokens and SVG displacement filters', () => {
    const html = readRepoFile('website/index.html')
    const css = readRepoFile('website/styles.css')
    expect(css).not.toMatch(/#ff955c|#ff5715|#fe6415|#a8390d|#c64616/i)
    expect(html).not.toMatch(/#ff955c|#ff5715|#fe6415|#a8390d|#c64616/i)
    expect(html).toContain('id="liquid-glass-card"')
    expect(html).toContain('id="liquid-glass-pill"')
    expect(html).toContain('feDisplacementMap')
  })

  it('auto-dismisses the hero outlet pill and drives interactive console and tool optics', () => {
    vi.useFakeTimers()
    const { site, frame } = openWebsite()
    try {
      const source = site.querySelector<HTMLSelectElement>('.process select')!
      const outlet = site.querySelector<HTMLElement>('.outlet')!
      source.value = '1'
      source.dispatchEvent(new Event('change'))
      expect(outlet.hidden).toBe(false)
      expect(outlet).toHaveClass('is-visible')
      expect(outlet.textContent).toContain('本地直连')

      vi.advanceTimersByTime(2750)
      expect(outlet).not.toHaveClass('is-visible')
      expect(outlet.hidden).toBe(true)

      // Console interactive apps policy switch
      const firstPolicy = site.querySelector<HTMLButtonElement>('[data-app-policy="0"]')!
      const initialLabel = firstPolicy.textContent
      firstPolicy.click()
      expect(site.querySelector<HTMLButtonElement>('[data-app-policy="0"]')!.textContent).not.toBe(initialLabel)

      // Console chain loop detection
      const entryHk = site.querySelector<HTMLButtonElement>('[data-hop="entry"][data-node="hk"]')!
      const exitHk = site.querySelector<HTMLButtonElement>('[data-hop="exit"][data-node="hk"]')!
      entryHk.click()
      exitHk.click()
      expect(site.querySelector('#chain-bridge')).toHaveClass('is-loop')
      expect(site.querySelector('#sim-chain-status')?.textContent).toContain('环路')

      // Tool optics cursor/focus switching
      const toolboxLink = site.querySelector<HTMLAnchorElement>('.directory a[data-tool="toolbox"]')!
      toolboxLink.dispatchEvent(new Event('focus'))
      expect(site.querySelector('#tool-optics')?.getAttribute('data-active-tool')).toBe('toolbox')
      expect(site.querySelector('#optics-title')?.textContent).toBe('网络工具箱')

      // Official brand icons inside hero and console apps simulator
      const html = readRepoFile('website/index.html')
      const css = readRepoFile('website/styles.css')
      const js = readRepoFile('website/main.js')
      for (const token of [
        '#EA4335', '#34A853', '#FBBC05', '#4285F4', '#07C160',
        'id="app-chatgpt"', '#10A37F', '#D97757', '#5865F2',
        'id="app-steam"', 'M11.979 0C5.678 0 .511 4.86', '#FF4655',
        'id="flag-hk"', 'id="flag-jp"', 'id="flag-sg"', 'id="flag-us"',
        '中国香港 BGP 01'
      ]) {
        expect(html).toContain(token)
      }
      expect(html).not.toMatch(/(?<!中国)香港 BGP/)
      expect(js).not.toMatch(/(?<!中国)香港 BGP/)
      expect(js).toContain('中国香港 BGP 01')
      expect(site.querySelector('.repo .i-external')).toBeNull()
      expect(css).toContain('scrollbar-width: none')
      const brandUses = Array.from(site.querySelectorAll('#sim-app-list .app-brand-icon use'))
      expect(brandUses).toHaveLength(5)
      expect(brandUses.map(u => u.getAttribute('href'))).toEqual([
        '#app-chatgpt',
        '#app-claude',
        '#app-discord',
        '#app-steam',
        '#app-valorant'
      ])
      expect(site.querySelector('#sim-app-list')?.textContent).not.toMatch(/\b(CR|CL|DC|ST|VL)\b/)
      const chainFlags = Array.from(site.querySelectorAll('#sim-chains .flag-icon use'))
      expect(chainFlags).toHaveLength(6)
      expect(chainFlags.map(u => u.getAttribute('href'))).toEqual([
        '#flag-hk', '#flag-jp', '#flag-sg', '#flag-hk', '#flag-us', '#flag-sg'
      ])

      // 10-page deck structure, polish fixes and deep customization playground
      expect(site.querySelectorAll('.stage-page')).toHaveLength(10)
      expect(site.querySelectorAll('#navigation a')).toHaveLength(10)
      expect(site.querySelectorAll('.rail-dot')).toHaveLength(10)
      expect(site.querySelector('#rail-counter')?.textContent).toBe('01 / 10')
      expect(site.querySelector('#security-arch .sec-core-hub')).toBeNull()
      expect(site.querySelector('[data-diag-node="hk"]')?.textContent?.trim()).toBe('HK')
      expect(site.querySelector('.actions .secondary span')?.textContent).toBe('在线体验')
      for (const token of ['id="diagnostics"', 'id="sandbox"', 'id="desktop"', 'id="customization"', 'id="security-arch"', 'id="app-gemini"', 'id="app-github-card"', 'id="app-cf"']) {
        expect(html).toContain(token)
      }

      // Diagnostics exit switch
      site.querySelector<HTMLButtonElement>('[data-diag-node="hk"]')!.click()
      expect(site.querySelector('#diag-exit-ip')?.textContent).toBe('192.0.2.55')
      expect(site.querySelector('#diag-ai-matrix .ai-row[data-svc="chatgpt"] .ai-status')?.textContent).toBe('区域受限')
      site.querySelector<HTMLButtonElement>('[data-diag-node="us"]')!.click()
      expect(site.querySelector('#diag-exit-ip')?.textContent).toBe('198.51.100.88')

      // Sandbox rule match simulator switch
      site.querySelector<HTMLButtonElement>('[data-sandbox-case="github"]')!.click()
      expect(site.querySelector('#sandbox-funnel [data-step="1"]')).toHaveClass('is-hit')
      expect(site.querySelector('#sandbox-result')?.textContent).toContain('新加坡专线 01')

      // Desktop lite mode switch
      site.querySelector<HTMLButtonElement>('[data-desktop-mode="lite"]')!.click()
      expect(site.querySelector('#desktop-mode-pill')?.textContent).toContain('轻量常驻')

      // Deep customization playground: preset, hide/restore, field toggles, reorder, reset
      site.querySelector<HTMLButtonElement>('[data-cust-preset="compact"]')!.click()
      expect(site.querySelector('#cust-canvas')?.getAttribute('data-cust-theme')).toBe('compact')
      expect(site.querySelector('#cust-preset-label')?.textContent).toBe('极简紧凑')
      site.querySelector<HTMLButtonElement>('[data-hide-widget="purity"]')!.click()
      expect(site.querySelector('#cust-visible-count')?.textContent).toBe('显示 3 / 4 模块')
      site.querySelector<HTMLButtonElement>('[data-restore-widget="purity"]')!.click()
      expect(site.querySelector('#cust-visible-count')?.textContent).toBe('显示 4 / 4 模块')
      site.querySelector<HTMLButtonElement>('[data-cust-field="latency"]')!.click()
      expect(site.querySelector('#cust-canvas')?.getAttribute('data-show-latency')).toBe('false')
      site.querySelector<HTMLButtonElement>('#cust-reset')!.click()
      expect(site.querySelector('#cust-canvas')?.getAttribute('data-cust-theme')).toBe('prism')
      expect(site.querySelector('#cust-canvas')?.getAttribute('data-show-latency')).toBe('true')

      // Security mirror policy switcher
      site.querySelector<HTMLButtonElement>('[data-mirror-policy="proxy_only"]')!.click()
      expect(site.querySelector('#sec-mirror-detail')?.textContent).toContain('回退到直连')
    } finally {
      vi.useRealTimers()
      frame.remove()
    }
  })
})
