import { initThemeToggle } from './vendor/shiran-theme-v5.js'

const THEME_STORAGE_KEY = 'prismline-theme'

function setupTheme() {
  try {
    initThemeToggle({
      storageKey: THEME_STORAGE_KEY,
      attribute: 'data-theme',
      extraAttributes: ['data-mode'],
      darkClassTarget: 'html',
      pageSize: 'long'
    })
  } catch {
    // Graceful fallback if custom element fails in restricted contexts
  }
}

function setupPreviewTabs() {
  const tabs = Array.from(document.querySelectorAll('.preview-tab'))
  const panels = Array.from(document.querySelectorAll('.preview-panel'))
  if (!tabs.length || !panels.length) return

  const activate = (id) => {
    tabs.forEach((btn) => {
      const on = btn.dataset.preview === id
      btn.classList.toggle('is-active', on)
      btn.setAttribute('aria-selected', on ? 'true' : 'false')
    })
    panels.forEach((panel) => {
      panel.classList.toggle('is-active', panel.dataset.panel === id)
    })
  }

  tabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.preview
      if (id) activate(id)
    })
  })
}

function setupRevealObserver() {
  const els = Array.from(document.querySelectorAll('.reveal'))
  if (!els.length) return
  if (typeof IntersectionObserver === 'undefined' || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    els.forEach((el) => el.classList.add('is-visible'))
    return
  }
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible')
          io.unobserve(entry.target)
        }
      })
    },
    { threshold: 0.12 }
  )
  els.forEach((el) => io.observe(el))
}

function setupPrismCanvas() {
  const canvas = document.getElementById('prism-canvas')
  if (!canvas || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  let width = 0
  let height = 0
  let rafId = 0
  let mouseX = 0.5
  let mouseY = 0.3
  let active = true

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75)
    width = window.innerWidth
    height = window.innerHeight
    canvas.width = Math.floor(width * dpr)
    canvas.height = Math.floor(height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }

  const drawBeam = (t, index) => {
    const isDark = document.documentElement.dataset.theme !== 'light'
    const alpha = isDark ? 0.11 : 0.08
    const colors = [
      `rgba(59, 130, 246, ${alpha})`,
      `rgba(139, 92, 246, ${alpha})`,
      `rgba(6, 182, 212, ${alpha})`
    ]
    const cx = width * (0.25 + index * 0.28 + Math.sin(t * 0.00025 + index) * 0.06 + (mouseX - 0.5) * 0.05)
    const cy = height * (0.2 + index * 0.12 + Math.cos(t * 0.0003 + index) * 0.05 + (mouseY - 0.5) * 0.04)
    const spread = Math.max(width, height) * 0.34
    const grad = ctx.createLinearGradient(cx - spread * 0.6, cy - spread * 0.4, cx + spread * 0.7, cy + spread * 0.5)
    grad.addColorStop(0, 'transparent')
    grad.addColorStop(0.5, colors[index % colors.length])
    grad.addColorStop(1, 'transparent')

    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(-0.42 + index * 0.16 + Math.sin(t * 0.00018 + index) * 0.05)
    ctx.fillStyle = grad
    ctx.fillRect(-spread, -90 - index * 24, spread * 2, 180 + index * 48)
    ctx.restore()
  }

  const render = (t) => {
    if (!active) return
    ctx.clearRect(0, 0, width, height)
    for (let i = 0; i < 3; i += 1) {
      drawBeam(t, i)
    }
    rafId = requestAnimationFrame(render)
  }

  resize()
  rafId = requestAnimationFrame(render)

  window.addEventListener('resize', resize, { passive: true })
  window.addEventListener(
    'pointermove',
    (e) => {
      if (width > 0 && height > 0) {
        mouseX = e.clientX / width
        mouseY = e.clientY / height
      }
    },
    { passive: true }
  )
  document.addEventListener('visibilitychange', () => {
    active = !document.hidden
    if (active) {
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(render)
    } else {
      cancelAnimationFrame(rafId)
    }
  })
}

async function hydrateLatestRelease() {
  const tagEl = document.getElementById('release-tag')
  const headerVerEl = document.getElementById('header-version')
  const x64Setup = document.getElementById('dl-x64-setup')
  const arm64Setup = document.getElementById('dl-arm64-setup')
  const x64Portable = document.getElementById('dl-x64-portable')
  if (!x64Setup || !x64Portable) return

  try {
    const resp = await fetch('https://api.github.com/repos/shiranzby/Prismline/releases/latest', {
      headers: { Accept: 'application/vnd.github+json' }
    })
    if (!resp.ok) return
    const data = await resp.json()
    if (!data || typeof data.tag_name !== 'string') return
    if (tagEl) tagEl.textContent = data.tag_name
    if (headerVerEl) headerVerEl.textContent = data.tag_name
    const assets = Array.isArray(data.assets) ? data.assets : []
    const findAsset = (re) =>
      assets.find((a) => a && typeof a.name === 'string' && re.test(a.name) && typeof a.browser_download_url === 'string')
    const setupX64 = findAsset(/x64-setup\.exe$/i)
    const setupArm64 = findAsset(/arm64-setup\.exe$/i)
    const portX64 = findAsset(/x64-portable\.zip$/i)
    if (setupX64) x64Setup.href = setupX64.browser_download_url
    if (setupArm64 && arm64Setup) arm64Setup.href = setupArm64.browser_download_url
    if (portX64) x64Portable.href = portX64.browser_download_url
  } catch {
    // Graceful fallback to static /releases/latest links
  }
}

setupTheme()
setupPreviewTabs()
setupRevealObserver()
setupPrismCanvas()
void hydrateLatestRelease()
