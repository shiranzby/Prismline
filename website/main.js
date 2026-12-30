import { initThemeToggle } from './vendor/shiran-theme-v5.js'

const THEME_STORAGE_KEY = 'prismline-theme'
const REDUCED_MOTION = () => matchMedia('(prefers-reduced-motion: reduce)').matches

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

function syncSegSlider(container, slider, activeEl) {
  if (!container || !slider || !activeEl) return
  const width = activeEl.offsetWidth
  if (width <= 0) {
    slider.style.opacity = '0'
    return
  }
  slider.style.opacity = '1'
  slider.style.width = `${width}px`
  slider.style.transform = `translateX(${activeEl.offsetLeft}px)`
}

function setupPreviewTabs() {
  const container = document.getElementById('preview-tabs')
  const slider = document.getElementById('preview-tab-slider')
  const tabs = Array.from(document.querySelectorAll('.preview-tab'))
  const panels = Array.from(document.querySelectorAll('.preview-panel'))
  if (!container || !tabs.length || !panels.length) return

  const activate = (id) => {
    let activeBtn = tabs[0]
    tabs.forEach((btn) => {
      const on = btn.dataset.preview === id
      btn.classList.toggle('is-active', on)
      btn.setAttribute('aria-selected', on ? 'true' : 'false')
      if (on) activeBtn = btn
    })
    panels.forEach((panel) => {
      panel.classList.toggle('is-active', panel.dataset.panel === id)
    })
    syncSegSlider(container, slider, activeBtn)
  }

  tabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.preview
      if (id) activate(id)
    })
  })

  requestAnimationFrame(() => activate(tabs[0].dataset.preview || 'overview'))
  window.addEventListener('resize', () => {
    const current = tabs.find((b) => b.classList.contains('is-active')) || tabs[0]
    syncSegSlider(container, slider, current)
  }, { passive: true })
}

function setupCustomLab() {
  const lab = document.getElementById('custom-lab')
  if (!lab) return

  lab.querySelectorAll('[data-lab-accent]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const accent = btn.dataset.labAccent
      if (!accent) return
      lab.dataset.accent = accent
      lab.querySelectorAll('[data-lab-accent]').forEach((el) => {
        el.classList.toggle('is-active', el === btn)
      })
    })
  })

  lab.querySelectorAll('[data-lab-density]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const density = btn.dataset.labDensity
      if (!density) return
      lab.dataset.density = density
      lab.querySelectorAll('[data-lab-density]').forEach((el) => {
        el.classList.toggle('is-active', el === btn)
      })
    })
  })

  lab.querySelectorAll('[data-lab-glass]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const glass = btn.dataset.labGlass
      if (!glass) return
      lab.dataset.glass = glass
      lab.querySelectorAll('[data-lab-glass]').forEach((el) => {
        el.classList.toggle('is-active', el === btn)
      })
    })
  })
}

const STAGE_CAPTIONS = [
  'RuleInject · 按需 TUN · WinDivert',
  '双跳 dialer-proxy · 自建节点池 · 20101+',
  '品牌图标 · 强调色 · 毛玻璃 · CSS 注入',
  'EasyTier 多实例 · Tailscale 共存 · ICMP',
  '六层基线自愈 · 路由追踪 · ~15 MB 常驻'
]

function setupStoryTheater() {
  const track = document.getElementById('story-track')
  const stepBtns = Array.from(document.querySelectorAll('.story-step'))
  const stagePanels = Array.from(document.querySelectorAll('.stage-panel'))
  const indicator = document.getElementById('stage-indicator')
  const caption = document.getElementById('stage-caption')
  if (!track || !stepBtns.length || !stagePanels.length) return

  let activeIdx = 0
  const total = stepBtns.length

  const setActiveStep = (idx, fillRatio = 1) => {
    const clamped = Math.max(0, Math.min(total - 1, idx))
    if (clamped !== activeIdx) {
      activeIdx = clamped
      stepBtns.forEach((btn, i) => {
        const on = i === clamped
        btn.classList.toggle('is-active', on)
        btn.setAttribute('aria-selected', on ? 'true' : 'false')
      })
      stagePanels.forEach((panel, i) => {
        panel.classList.toggle('is-active', i === clamped)
      })
      if (indicator) indicator.textContent = `场景 0${clamped + 1} / 0${total}`
      if (caption) caption.textContent = STAGE_CAPTIONS[clamped] || ''
    }
    const activeBtn = stepBtns[clamped]
    if (activeBtn) {
      activeBtn.style.setProperty('--step-fill', String(Math.max(0.08, Math.min(1, fillRatio))))
    }
  }

  stepBtns.forEach((btn, i) => {
    btn.addEventListener('click', () => {
      const stickyMode = window.innerWidth >= 1024 && !REDUCED_MOTION()
      if (stickyMode) {
        const rect = track.getBoundingClientRect()
        const trackTop = rect.top + window.scrollY
        const scrollable = Math.max(1, track.offsetHeight - window.innerHeight)
        const targetProgress = (i + 0.35) / total
        window.scrollTo({
          top: trackTop + scrollable * targetProgress,
          behavior: 'smooth'
        })
      }
      setActiveStep(i, 1)
    })
  })

  return {
    updateFromScroll() {
      const stickyMode = window.innerWidth >= 1024 && !REDUCED_MOTION()
      if (!stickyMode) return
      const rect = track.getBoundingClientRect()
      const scrollable = Math.max(1, track.offsetHeight - window.innerHeight)
      const progress = Math.max(0, Math.min(0.9999, -rect.top / scrollable))
      const raw = progress * total
      const idx = Math.floor(raw)
      const subFill = raw - idx
      setActiveStep(idx, subFill)
    }
  }
}

function setupCapabilityFilter() {
  const bar = document.getElementById('cap-filter-bar')
  const slider = document.getElementById('cap-filter-slider')
  const grid = document.getElementById('cap-grid')
  const btns = Array.from(document.querySelectorAll('.cap-filter-btn'))
  const cards = Array.from(document.querySelectorAll('.cap-card'))
  if (!bar || !btns.length || !cards.length) return

  const applyFilter = (cat) => {
    let activeBtn = btns[0]
    btns.forEach((btn) => {
      const on = btn.dataset.filter === cat
      btn.classList.toggle('is-active', on)
      btn.setAttribute('aria-selected', on ? 'true' : 'false')
      if (on) activeBtn = btn
    })
    if (grid) grid.classList.toggle('is-filtered', cat !== 'all')
    cards.forEach((card) => {
      const match = cat === 'all' || card.dataset.category === cat
      card.classList.toggle('is-filtered-out', !match)
      if (match) card.classList.add('is-visible')
    })
    syncSegSlider(bar, slider, activeBtn)
  }

  btns.forEach((btn) => {
    btn.addEventListener('click', () => {
      applyFilter(btn.dataset.filter || 'all')
    })
  })

  // Pointer spotlight tracking on capability cards
  if (!REDUCED_MOTION()) {
    cards.forEach((card) => {
      card.addEventListener('pointermove', (e) => {
        const rect = card.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) return
        card.style.setProperty('--mx', `${e.clientX - rect.left}px`)
        card.style.setProperty('--my', `${e.clientY - rect.top}px`)
      }, { passive: true })
    })
  }

  requestAnimationFrame(() => applyFilter('all'))
  window.addEventListener('resize', () => {
    const current = btns.find((b) => b.classList.contains('is-active')) || btns[0]
    syncSegSlider(bar, slider, current)
  }, { passive: true })
}

function setupScrollSpy() {
  const nav = document.getElementById('header-nav')
  const navIndicator = document.getElementById('nav-indicator')
  const navLinks = Array.from(document.querySelectorAll('[data-nav]'))
  const railDots = Array.from(document.querySelectorAll('[data-rail]'))
  const sections = Array.from(document.querySelectorAll('[data-section]'))
  if (!sections.length) return

  const setActive = (id) => {
    let activeNav = null
    navLinks.forEach((link) => {
      const on = link.dataset.nav === id
      link.classList.toggle('is-active', on)
      if (on) activeNav = link
    })
    if (nav && navIndicator) {
      if (activeNav) {
        syncSegSlider(nav, navIndicator, activeNav)
      } else {
        navIndicator.style.opacity = '0'
      }
    }
    railDots.forEach((dot) => {
      dot.classList.toggle('is-active', dot.dataset.rail === id)
    })
  }

  if (typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((en) => en.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)
        if (visible[0]) {
          const id = visible[0].target.dataset.section
          if (id) setActive(id)
        }
      },
      { rootMargin: '-28% 0px -45% 0px', threshold: [0.05, 0.25, 0.5] }
    )
    sections.forEach((sec) => io.observe(sec))
  }

  window.addEventListener('resize', () => {
    const active = navLinks.find((l) => l.classList.contains('is-active'))
    if (nav && navIndicator && active) syncSegSlider(nav, navIndicator, active)
  }, { passive: true })
}

function setupRevealObserver() {
  const els = Array.from(document.querySelectorAll('.reveal'))
  if (!els.length) return
  if (typeof IntersectionObserver === 'undefined' || REDUCED_MOTION()) {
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
    { threshold: 0.1 }
  )
  els.forEach((el) => io.observe(el))
}

function setupScrollDriver(storyCtrl) {
  const root = document.documentElement
  const hero = document.getElementById('hero')
  const archFlow = document.getElementById('arch-flow')
  let ticking = false

  const update = () => {
    ticking = false
    const scrollY = window.scrollY || 0
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight)
    const globalP = Math.max(0, Math.min(1, scrollY / maxScroll))
    root.style.setProperty('--scroll-p', globalP.toFixed(4))

    if (!REDUCED_MOTION()) {
      if (hero) {
        const heroH = Math.max(1, hero.offsetHeight)
        const heroP = Math.max(0, Math.min(1, scrollY / heroH))
        root.style.setProperty('--hero-p', heroP.toFixed(4))
      }
      if (archFlow) {
        const rect = archFlow.getBoundingClientRect()
        const vh = window.innerHeight || 800
        const raw = (vh - rect.top) / (vh * 0.72)
        const archP = Math.max(0, Math.min(1, raw))
        root.style.setProperty('--arch-p', archP.toFixed(4))
      }
    }

    if (storyCtrl) storyCtrl.updateFromScroll()
    return globalP
  }

  const onScroll = () => {
    if (!ticking) {
      ticking = true
      requestAnimationFrame(update)
    }
  }

  update()
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', onScroll, { passive: true })
}

function setupPrismCanvas() {
  const canvas = document.getElementById('prism-canvas')
  if (!canvas || REDUCED_MOTION()) return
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

  const drawBeam = (t, index, scrollShift) => {
    const isDark = document.documentElement.dataset.theme !== 'light'
    const alpha = isDark ? 0.11 : 0.08
    const colors = [
      `rgba(59, 130, 246, ${alpha})`,
      `rgba(139, 92, 246, ${alpha})`,
      `rgba(6, 182, 212, ${alpha})`
    ]
    const cx = width * (0.24 + index * 0.28 + Math.sin(t * 0.00024 + index) * 0.05 + (mouseX - 0.5) * 0.05)
    const cy = height * (0.18 + index * 0.14 + Math.cos(t * 0.00028 + index) * 0.04 + (mouseY - 0.5) * 0.04)
    const spread = Math.max(width, height) * 0.36
    const grad = ctx.createLinearGradient(cx - spread * 0.6, cy - spread * 0.4, cx + spread * 0.7, cy + spread * 0.5)
    grad.addColorStop(0, 'transparent')
    grad.addColorStop(0.5, colors[index % colors.length])
    grad.addColorStop(1, 'transparent')

    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(-0.42 + index * 0.16 + scrollShift * 0.32 + Math.sin(t * 0.00018 + index) * 0.04)
    ctx.fillStyle = grad
    ctx.fillRect(-spread, -90 - index * 24, spread * 2, 180 + index * 48)
    ctx.restore()
  }

  const render = (t) => {
    if (!active) return
    const scrollShift = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--scroll-p')) || 0
    ctx.clearRect(0, 0, width, height)
    for (let i = 0; i < 3; i += 1) {
      drawBeam(t, i, scrollShift)
    }
    rafId = requestAnimationFrame(render)
  }

  resize()
  rafId = requestAnimationFrame(render)

  window.addEventListener('resize', resize, { passive: true })
  window.addEventListener('pointermove', (e) => {
    if (width > 0 && height > 0) {
      mouseX = e.clientX / width
      mouseY = e.clientY / height
    }
  }, { passive: true })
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
setupCustomLab()
const storyCtrl = setupStoryTheater()
setupCapabilityFilter()
setupScrollSpy()
setupRevealObserver()
setupScrollDriver(storyCtrl)
setupPrismCanvas()
void hydrateLatestRelease()
