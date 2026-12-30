const THEME_STORAGE_KEY = 'prismline-theme'
const LEGACY_THEME_KEY = 'sparklex-theme'
const REDUCED_MOTION = () => matchMedia('(prefers-reduced-motion: reduce)').matches

const sliderUpdaters = []

function recalcAllSliders() {
  sliderUpdaters.forEach((fn) => fn())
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

function bindTabKeyboard(container, tabs, onActivate, vertical = false) {
  if (!container || !tabs.length) return
  container.addEventListener('keydown', (e) => {
    const idx = tabs.indexOf(document.activeElement)
    if (idx < 0) return
    let nextIdx = -1
    if ((!vertical && e.key === 'ArrowRight') || (vertical && e.key === 'ArrowDown')) {
      nextIdx = (idx + 1) % tabs.length
    } else if ((!vertical && e.key === 'ArrowLeft') || (vertical && e.key === 'ArrowUp')) {
      nextIdx = (idx - 1 + tabs.length) % tabs.length
    } else if (e.key === 'Home') {
      nextIdx = 0
    } else if (e.key === 'End') {
      nextIdx = tabs.length - 1
    }
    if (nextIdx >= 0) {
      e.preventDefault()
      const target = tabs[nextIdx]
      target.focus()
      onActivate(target, nextIdx)
    }
  })
}

function setupThemeToggle() {
  const btn = document.getElementById('theme-toggle-btn')
  const root = document.documentElement

  const applyTheme = (mode, persist = false) => {
    const next = mode === 'light' ? 'light' : 'dark'
    root.dataset.skin = 'sparkle'
    root.dataset.mode = next
    root.dataset.theme = next
    root.style.colorScheme = next
    root.classList.toggle('dark', next === 'dark')
    if (persist) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next)
        localStorage.setItem(LEGACY_THEME_KEY, next)
      } catch {
        // ignore storage quota errors
      }
    }
    if (btn) {
      btn.setAttribute('aria-pressed', next === 'light' ? 'true' : 'false')
      btn.setAttribute('aria-label', next === 'dark' ? '切换至浅色主题' : '切换至深色主题')
    }
  }

  let initial = root.dataset.theme === 'light' ? 'light' : 'dark'
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY) || localStorage.getItem(LEGACY_THEME_KEY)
    if (saved === 'light' || saved === 'dark') initial = saved
  } catch {
    // keep inline head default
  }
  applyTheme(initial, false)

  if (btn) {
    btn.addEventListener('click', () => {
      const current = root.dataset.theme === 'light' ? 'light' : 'dark'
      applyTheme(current === 'dark' ? 'light' : 'dark', true)
    })
  }

  if (typeof MutationObserver !== 'undefined') {
    const mo = new MutationObserver(() => {
      const current = root.dataset.theme === 'light' ? 'light' : 'dark'
      if (btn) {
        btn.setAttribute('aria-pressed', current === 'light' ? 'true' : 'false')
        btn.setAttribute('aria-label', current === 'dark' ? '切换至浅色主题' : '切换至深色主题')
      }
    })
    mo.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
  }
}

function setupMobileDrawer() {
  const btn = document.getElementById('mobile-menu-btn')
  const drawer = document.getElementById('mobile-drawer')
  const backdrop = document.getElementById('mobile-backdrop')
  if (!btn || !drawer || !backdrop) return

  const setOpen = (open, restoreFocus = false) => {
    btn.setAttribute('aria-expanded', open ? 'true' : 'false')
    btn.setAttribute('aria-label', open ? '关闭导航菜单' : '打开导航菜单')
    drawer.hidden = !open
    backdrop.hidden = !open
    document.body.style.overflow = open ? 'hidden' : ''
    if (!open && restoreFocus) btn.focus()
  }

  btn.addEventListener('click', () => {
    const isOpen = btn.getAttribute('aria-expanded') === 'true'
    setOpen(!isOpen, false)
  })
  backdrop.addEventListener('click', () => setOpen(false, true))
  drawer.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => setOpen(false, false))
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && btn.getAttribute('aria-expanded') === 'true') {
      setOpen(false, true)
    }
  })
  window.addEventListener('resize', () => {
    if (window.innerWidth > 960 && btn.getAttribute('aria-expanded') === 'true') {
      setOpen(false, false)
    }
  }, { passive: true })
}

function setupPreviewTabs() {
  const container = document.getElementById('preview-tabs')
  const slider = document.getElementById('preview-tab-slider')
  const jumpLink = document.getElementById('hero-preview-jump')
  const tabs = Array.from(document.querySelectorAll('.preview-tab'))
  const panels = Array.from(document.querySelectorAll('.preview-panel'))
  if (!container || !tabs.length || !panels.length) return

  const activate = (id) => {
    let activeBtn = tabs[0]
    tabs.forEach((btn) => {
      const on = btn.dataset.preview === id
      btn.classList.toggle('is-active', on)
      btn.setAttribute('aria-selected', on ? 'true' : 'false')
      btn.tabIndex = on ? 0 : -1
      if (on) activeBtn = btn
    })
    panels.forEach((panel) => {
      const on = panel.dataset.panel === id
      panel.classList.toggle('is-active', on)
      panel.hidden = !on
    })
    if (jumpLink && activeBtn.dataset.demoPage) {
      jumpLink.href = `./demo/?page=${activeBtn.dataset.demoPage}`
    }
    syncSegSlider(container, slider, activeBtn)
  }

  tabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.preview) activate(btn.dataset.preview)
    })
  })
  bindTabKeyboard(container, tabs, (btn) => {
    if (btn.dataset.preview) activate(btn.dataset.preview)
  }, false)

  sliderUpdaters.push(() => {
    const current = tabs.find((b) => b.classList.contains('is-active')) || tabs[0]
    syncSegSlider(container, slider, current)
  })
  requestAnimationFrame(() => activate(tabs[0].dataset.preview || 'overview'))
}

function setupCustomLab() {
  const lab = document.getElementById('custom-lab')
  if (!lab) return

  const bindGroup = (attr, selector, apply) => {
    const buttons = Array.from(lab.querySelectorAll(selector))
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset[attr]
        if (!val) return
        apply(val)
        buttons.forEach((el) => {
          const on = el === btn
          el.classList.toggle('is-active', on)
          if (el.hasAttribute('aria-pressed')) {
            el.setAttribute('aria-pressed', on ? 'true' : 'false')
          }
        })
      })
    })
  }

  bindGroup('labAccent', '[data-lab-accent]', (val) => { lab.dataset.accent = val })
  bindGroup('labDensity', '[data-lab-density]', (val) => { lab.dataset.density = val })
  bindGroup('labGlass', '[data-lab-glass]', (val) => { lab.dataset.glass = val })

  const navBtns = Array.from(lab.querySelectorAll('.lab-nav-item[data-lab-view]'))
  const panes = Array.from(lab.querySelectorAll('[data-lab-pane]'))
  navBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const view = btn.dataset.labView
      if (!view) return
      lab.dataset.labView = view
      navBtns.forEach((el) => el.classList.toggle('is-active', el === btn))
      panes.forEach((pane) => {
        const on = pane.dataset.labPane === view
        pane.classList.toggle('is-active', on)
        pane.hidden = !on
      })
    })
  })
}

const STAGE_CAPTIONS = [
  'RuleInject 规则注入 · 按需 TUN',
  '双跳 dialer-proxy · 自建节点池 · 20101+',
  '品牌图标 · 强调色 · 壁纸毛玻璃 · CSS 注入',
  'EasyTier 多实例 · Tailscale 共存 · ICMP',
  '六层基线自愈 · 路由追踪 · ~15 MB 壳体'
]

function setupStoryTheater() {
  const track = document.getElementById('story-track')
  const stickyEl = document.getElementById('story-sticky')
  const stepsBox = document.getElementById('story-steps')
  const viewport = document.getElementById('stage-viewport')
  const stepBtns = Array.from(document.querySelectorAll('.story-step'))
  const stagePanels = Array.from(document.querySelectorAll('.stage-panel'))
  const indicator = document.getElementById('stage-indicator')
  const caption = document.getElementById('stage-caption')
  if (!track || !stickyEl || !stepBtns.length || !stagePanels.length) return null

  let activeIdx = 0
  let cachedStickyTop = 74
  let programmaticLockUntil = 0
  let scrollTargetY = null
  const total = stepBtns.length

  const refreshMetrics = () => {
    if (window.innerWidth >= 1120 && !REDUCED_MOTION()) {
      cachedStickyTop = parseFloat(getComputedStyle(stickyEl).top) || 74
    } else {
      cachedStickyTop = 0
    }
  }
  refreshMetrics()
  window.addEventListener('resize', refreshMetrics, { passive: true })

  if ('onscrollend' in window) {
    window.addEventListener('scrollend', () => {
      programmaticLockUntil = 0
      scrollTargetY = null
    }, { passive: true })
  }

  const setActiveStep = (idx, fillRatio = 1) => {
    const clamped = Math.max(0, Math.min(total - 1, idx))
    if (clamped !== activeIdx) {
      if (viewport) {
        viewport.dataset.dir = clamped > activeIdx ? 'down' : 'up'
      }
      activeIdx = clamped
      stepBtns.forEach((btn, i) => {
        const on = i === clamped
        btn.classList.toggle('is-active', on)
        btn.setAttribute('aria-selected', on ? 'true' : 'false')
        btn.tabIndex = on ? 0 : -1
      })
      stagePanels.forEach((panel, i) => {
        const on = i === clamped
        panel.classList.toggle('is-active', on)
        panel.setAttribute('aria-hidden', on ? 'false' : 'true')
      })
      if (indicator) indicator.textContent = `场景 0${clamped + 1} / 0${total}`
      if (caption) caption.textContent = STAGE_CAPTIONS[clamped] || ''
    }
    const activeBtn = stepBtns[clamped]
    if (activeBtn) {
      activeBtn.style.setProperty('--step-fill', String(Math.max(0.08, Math.min(1, fillRatio))))
    }
  }

  const activateByUser = (i) => {
    const stickyMode = window.innerWidth >= 1120 && !REDUCED_MOTION()
    setActiveStep(i, 1)
    if (stickyMode) {
      const rect = track.getBoundingClientRect()
      const trackTopDoc = rect.top + window.scrollY
      const scrollable = Math.max(1, track.offsetHeight - stickyEl.offsetHeight)
      const targetProgress = (i + 0.45) / total
      const destY = trackTopDoc - cachedStickyTop + scrollable * targetProgress
      scrollTargetY = destY
      programmaticLockUntil = performance.now() + 720
      window.scrollTo({ top: destY, behavior: 'smooth' })
    }
  }

  stepBtns.forEach((btn, i) => {
    btn.addEventListener('click', () => activateByUser(i))
  })
  bindTabKeyboard(stepsBox, stepBtns, (_btn, i) => activateByUser(i), true)

  return {
    updateFromScroll() {
      const stickyMode = window.innerWidth >= 1120 && !REDUCED_MOTION()
      if (!stickyMode) return
      if (performance.now() < programmaticLockUntil) {
        if (scrollTargetY !== null && Math.abs(window.scrollY - scrollTargetY) < 4) {
          programmaticLockUntil = 0
          scrollTargetY = null
        } else {
          return
        }
      }
      const rect = track.getBoundingClientRect()
      const elapsed = cachedStickyTop - rect.top
      const scrollable = Math.max(1, track.offsetHeight - stickyEl.offsetHeight)
      const progress = Math.max(0, Math.min(0.9999, elapsed / scrollable))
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
  const btns = Array.from(document.querySelectorAll('.cap-filter-btn'))
  const cards = Array.from(document.querySelectorAll('.cap-card'))
  if (!bar || !btns.length || !cards.length) return

  // Note: markVisible=false on initial boot so scroll Reveal still animates cleanly!
  const applyFilter = (cat, markVisible = true) => {
    let activeBtn = btns[0]
    btns.forEach((btn) => {
      const on = btn.dataset.filter === cat
      btn.classList.toggle('is-active', on)
      btn.setAttribute('aria-selected', on ? 'true' : 'false')
      btn.tabIndex = on ? 0 : -1
      if (on) activeBtn = btn
    })
    cards.forEach((card) => {
      const match = cat === 'all' || card.dataset.category === cat
      card.classList.toggle('is-filtered-out', !match)
      if (match && markVisible) card.classList.add('is-visible')
    })
    syncSegSlider(bar, slider, activeBtn)
  }

  btns.forEach((btn) => {
    btn.addEventListener('click', () => applyFilter(btn.dataset.filter || 'all', true))
  })
  bindTabKeyboard(bar, btns, (btn) => applyFilter(btn.dataset.filter || 'all', true), false)

  sliderUpdaters.push(() => {
    const current = btns.find((b) => b.classList.contains('is-active')) || btns[0]
    syncSegSlider(bar, slider, current)
  })
  requestAnimationFrame(() => applyFilter('all', false))
}

const GALLERY_META = {
  dashboard: { title: 'Prismline — 概览仪表盘', page: 'dashboard' },
  apps: { title: 'Prismline — 应用分流', page: 'apps' },
  chains: { title: 'Prismline — 链式代理', page: 'chains' },
  mesh: { title: 'Prismline — 异地组网', page: 'overlay_mesh' }
}

function setupGallery() {
  const bar = document.getElementById('gallery-tabs')
  const slider = document.getElementById('gallery-slider')
  const titleEl = document.getElementById('gallery-title-text')
  const demoLink = document.getElementById('gallery-demo-link')
  const tabs = Array.from(document.querySelectorAll('.gallery-tab'))
  const panels = Array.from(document.querySelectorAll('.gallery-panel'))
  if (!bar || !tabs.length || !panels.length) return

  const activate = (key) => {
    let activeBtn = tabs[0]
    tabs.forEach((btn) => {
      const on = btn.dataset.gallery === key
      btn.classList.toggle('is-active', on)
      btn.setAttribute('aria-selected', on ? 'true' : 'false')
      btn.tabIndex = on ? 0 : -1
      if (on) activeBtn = btn
    })
    panels.forEach((panel) => {
      const on = panel.dataset.galleryPanel === key
      panel.classList.toggle('is-active', on)
      panel.setAttribute('aria-hidden', on ? 'false' : 'true')
    })
    const meta = GALLERY_META[key]
    if (meta) {
      if (titleEl) titleEl.textContent = meta.title
      if (demoLink) demoLink.href = `./demo/?page=${meta.page}`
    }
    syncSegSlider(bar, slider, activeBtn)
  }

  tabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.gallery) activate(btn.dataset.gallery)
    })
  })
  bindTabKeyboard(bar, tabs, (btn) => {
    if (btn.dataset.gallery) activate(btn.dataset.gallery)
  }, false)

  sliderUpdaters.push(() => {
    const current = tabs.find((b) => b.classList.contains('is-active')) || tabs[0]
    syncSegSlider(bar, slider, current)
  })
  requestAnimationFrame(() => activate(tabs[0].dataset.gallery || 'dashboard'))
}

function setupScrollSpy() {
  const nav = document.getElementById('header-nav')
  const navIndicator = document.getElementById('nav-indicator')
  const navLinks = Array.from(document.querySelectorAll('[data-nav]'))
  const sections = Array.from(document.querySelectorAll('[data-section]'))
  if (!sections.length) return

  const SECTION_TO_NAV = {
    story: 'story',
    capabilities: 'capabilities',
    gallery: 'gallery',
    security: 'security',
    compare: 'security',
    download: 'download'
  }

  const setActive = (sectionId) => {
    const navKey = SECTION_TO_NAV[sectionId] || ''
    let activeNav = null
    navLinks.forEach((link) => {
      const on = link.dataset.nav === navKey
      link.classList.toggle('is-active', on)
      if (on) activeNav = link
    })
    if (nav && navIndicator) {
      if (activeNav) syncSegSlider(nav, navIndicator, activeNav)
      else navIndicator.style.opacity = '0'
    }
  }

  if (typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((en) => en.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)
        if (visible[0]?.target?.dataset?.section) {
          setActive(visible[0].target.dataset.section)
        }
      },
      { rootMargin: '-28% 0px -46% 0px', threshold: [0.05, 0.25, 0.5] }
    )
    sections.forEach((sec) => io.observe(sec))
  }

  sliderUpdaters.push(() => {
    const active = navLinks.find((l) => l.classList.contains('is-active'))
    if (nav && navIndicator && active) syncSegSlider(nav, navIndicator, active)
  })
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
    { threshold: 0.08 }
  )
  els.forEach((el) => io.observe(el))
}

function setupScrollDriver(storyCtrl) {
  const progressBar = document.getElementById('scroll-progress')
  const hero = document.getElementById('hero')
  const heroCopy = document.getElementById('hero-copy')
  const previewShell = document.getElementById('hero-preview-shell')
  let ticking = false

  // Direct transform writes only — zero :root CSS variable churn
  const update = () => {
    ticking = false
    const scrollY = window.scrollY || 0
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight)
    const globalP = Math.max(0, Math.min(1, scrollY / maxScroll))
    if (progressBar) {
      progressBar.style.transform = `scaleX(${globalP.toFixed(4)})`
    }

    if (!REDUCED_MOTION() && hero && window.innerWidth >= 1120) {
      const heroH = Math.max(1, hero.offsetHeight)
      const heroP = Math.max(0, Math.min(1, scrollY / heroH))
      if (heroCopy) {
        heroCopy.style.transform = `translate3d(0, ${(-heroP * 18).toFixed(1)}px, 0)`
      }
      if (previewShell) {
        previewShell.style.transform = `translate3d(0, ${(-heroP * 10).toFixed(1)}px, 0)`
      }
    }

    if (storyCtrl) storyCtrl.updateFromScroll()
  }

  const onScroll = () => {
    if (!ticking) {
      ticking = true
      requestAnimationFrame(update)
    }
  }

  update()
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', () => {
    recalcAllSliders()
    onScroll()
  }, { passive: true })
}

function formatBytesMb(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

async function hydrateLatestRelease() {
  const tagEl = document.getElementById('release-tag')
  const dateEl = document.getElementById('release-date')
  const headerVerEl = document.getElementById('header-version')
  const heroTagEl = document.getElementById('hero-release-tag')
  const heroSizeEl = document.getElementById('hero-release-size')
  const heroDl = document.getElementById('hero-dl-primary')
  const x64Setup = document.getElementById('dl-x64-setup')
  const arm64Setup = document.getElementById('dl-arm64-setup')
  const x64Portable = document.getElementById('dl-x64-portable')
  const arm64Portable = document.getElementById('dl-arm64-portable')
  const shaLink = document.getElementById('dl-sha256')
  const sizeX64Setup = document.getElementById('size-x64-setup')
  const sizeArm64Setup = document.getElementById('size-arm64-setup')
  const sizeX64Port = document.getElementById('size-x64-portable')
  const sizeArm64Port = document.getElementById('size-arm64-portable')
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
    if (heroTagEl) heroTagEl.textContent = data.tag_name
    if (dateEl && typeof data.published_at === 'string' && data.published_at.length >= 10) {
      dateEl.textContent = data.published_at.slice(0, 10)
    }

    const assets = Array.isArray(data.assets) ? data.assets : []
    const findAsset = (re) =>
      assets.find((a) => a && typeof a.name === 'string' && re.test(a.name) && typeof a.browser_download_url === 'string')

    const bindAsset = (asset, linkEl, sizeEl, mirrorEl) => {
      if (!asset) return
      if (linkEl) linkEl.href = asset.browser_download_url
      const formatted = formatBytesMb(asset.size)
      if (formatted && sizeEl) sizeEl.textContent = formatted
      if (formatted && mirrorEl) mirrorEl.textContent = `约 ${formatted}`
    }

    const setupX64 = findAsset(/x64-setup\.exe$/i)
    bindAsset(setupX64, x64Setup, sizeX64Setup, heroSizeEl)
    if (setupX64 && heroDl) heroDl.href = setupX64.browser_download_url
    bindAsset(findAsset(/arm64-setup\.exe$/i), arm64Setup, sizeArm64Setup, null)
    bindAsset(findAsset(/x64-portable\.zip$/i), x64Portable, sizeX64Port, null)
    bindAsset(findAsset(/arm64-portable\.zip$/i), arm64Portable, sizeArm64Port, null)

    const shaAsset = findAsset(/^SHA256SUMS\.txt$/i)
    if (shaAsset && shaLink) shaLink.href = shaAsset.browser_download_url
  } catch {
    // Graceful fallback to static /releases/latest links
  }
}

setupThemeToggle()
setupMobileDrawer()
setupPreviewTabs()
setupCustomLab()
const storyCtrl = setupStoryTheater()
setupCapabilityFilter()
setupGallery()
setupScrollSpy()
setupRevealObserver()
setupScrollDriver(storyCtrl)

if (document.fonts?.ready) {
  document.fonts.ready.then(() => {
    recalcAllSliders()
  })
}

void hydrateLatestRelease()
