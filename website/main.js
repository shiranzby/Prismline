const THEME_STORAGE_KEY = 'prismline-theme'
const LEGACY_THEME_KEY = 'sparklex-theme'
const RELEASE_DOWNLOAD_PREFIX = 'https://github.com/shiranzby/Prismline/releases/download/'
const reducedMotionMQ =
  typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
const REDUCED_MOTION = () => Boolean(reducedMotionMQ?.matches)

const isStickyViewport = () =>
  window.innerWidth >= 1120 && window.innerHeight >= 720 && !REDUCED_MOTION()

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)
const lerp = (a, b, t) => a + (b - a) * t
const easeOutCubic = (t) => 1 - (1 - t) ** 3
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2)

const sliderRecords = []
const fadeContainers = []

function updateScrollFades(container) {
  if (!container) return
  const overflow = container.scrollWidth - container.clientWidth
  if (overflow <= 2) {
    container.classList.remove('has-fade-left', 'has-fade-right')
    return
  }
  const left = container.scrollLeft
  container.classList.toggle('has-fade-left', left > 4)
  container.classList.toggle('has-fade-right', left < overflow - 4)
}

function registerFadeBar(container) {
  if (!container) return
  fadeContainers.push(container)
  container.addEventListener('scroll', () => updateScrollFades(container), { passive: true })
  updateScrollFades(container)
}

// Two-pass read/write batching to avoid forced synchronous layout thrash
function recalcAllSliders() {
  const reads = sliderRecords
    .map((rec) => {
      const activeEl = rec.getActive()
      if (!rec.container || !rec.slider || !activeEl) return null
      return {
        slider: rec.slider,
        width: activeEl.offsetWidth,
        left: activeEl.offsetLeft,
        container: rec.container
      }
    })
    .filter(Boolean)

  reads.forEach(({ slider, width, left, container }) => {
    if (width <= 0) {
      slider.style.opacity = '0'
    } else {
      slider.style.opacity = '1'
      slider.style.width = `${width}px`
      slider.style.transform = `translateX(${left}px)`
    }
    updateScrollFades(container)
  })
}

function syncSegSlider(container, slider, activeEl) {
  if (!container || !slider || !activeEl) return
  if (getComputedStyle(slider).display === 'none') return
  const width = activeEl.offsetWidth
  if (width <= 0) {
    slider.style.opacity = '0'
    return
  }
  slider.style.opacity = '1'
  slider.style.width = `${width}px`
  slider.style.transform = `translateX(${activeEl.offsetLeft}px)`
  updateScrollFades(container)
}

// Pure horizontal container scroll — never drags the vertical page viewport
function scrollPillIntoCenter(container, pill, isUserAction) {
  if (!isUserAction || !container || !pill) return
  const maxLeft = container.scrollWidth - container.clientWidth
  if (maxLeft <= 2) return
  const targetLeft = pill.offsetLeft - (container.clientWidth - pill.offsetWidth) / 2
  const clampedLeft = Math.max(0, Math.min(maxLeft, targetLeft))
  container.scrollTo({
    left: clampedLeft,
    behavior: REDUCED_MOTION() ? 'auto' : 'smooth'
  })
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

function syncGalleryImagesForTheme(mode) {
  const isLight = mode === 'light'
  document.querySelectorAll('.gallery-panel img[data-src-dark][data-src-light]').forEach((img) => {
    const nextSrc = isLight ? img.dataset.srcLight : img.dataset.srcDark
    if (nextSrc && img.getAttribute('src') !== nextSrc) {
      img.setAttribute('src', nextSrc)
    }
  })
  const lbImg = document.getElementById('lightbox-img')
  const lb = document.getElementById('gallery-lightbox')
  if (lbImg && lb?.open) {
    const activePanelImg = document.querySelector('.gallery-panel.is-active img[data-src-dark][data-src-light]')
    if (activePanelImg) {
      const nextSrc = isLight ? activePanelImg.dataset.srcLight : activePanelImg.dataset.srcDark
      if (nextSrc && lbImg.getAttribute('src') !== nextSrc) lbImg.setAttribute('src', nextSrc)
    }
  }
}

function setupThemeToggle() {
  const btn = document.getElementById('theme-toggle-btn')
  const root = document.documentElement

  const applyTheme = (mode, persist = false) => {
    const next = mode === 'light' ? 'light' : 'dark'
    root.dataset.skin = 'prism'
    root.dataset.mode = next
    root.dataset.theme = next
    root.style.colorScheme = next
    root.classList.toggle('dark', next === 'dark')
    syncGalleryImagesForTheme(next)
    if (persist) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next)
      } catch {
        // ignore storage quota errors
      }
    }
    if (btn) {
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
        btn.setAttribute('aria-label', current === 'dark' ? '切换至浅色主题' : '切换至深色主题')
      }
    })
    mo.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
  }
}

function setupMobileDrawer() {
  const btn = document.getElementById('mobile-menu-btn')
  const drawer = document.getElementById('mobile-drawer')
  const drawerClose = document.getElementById('mobile-drawer-close')
  const backdrop = document.getElementById('mobile-backdrop')
  const siteHeader = document.getElementById('top')
  const mainEl = document.getElementById('main-content')
  const footerEl = document.getElementById('site-footer')
  const skipLink = document.querySelector('.skip-link')
  const brandLink = document.querySelector('.brand-link')
  if (!btn || !drawer || !backdrop) return

  const getTrapElements = () =>
    Array.from(drawer.querySelectorAll('a[href], button:not([disabled])')).filter(
      (el) => !el.hasAttribute('hidden')
    )

  const setBackgroundInert = (locked) => {
    if (siteHeader) siteHeader.inert = locked
    if (mainEl) mainEl.inert = locked
    if (footerEl) footerEl.inert = locked
    if (skipLink) skipLink.inert = locked
  }

  const setOpen = (open, restoreFocusTarget = null) => {
    btn.setAttribute('aria-expanded', open ? 'true' : 'false')
    btn.setAttribute('aria-label', open ? '关闭导航菜单' : '打开导航菜单')
    drawer.hidden = !open
    backdrop.hidden = !open
    document.body.style.overflow = open ? 'hidden' : ''
    setBackgroundInert(open)

    if (open) {
      requestAnimationFrame(() => {
        const firstLink = drawer.querySelector('a[href], button:not([disabled])')
        if (firstLink) firstLink.focus()
      })
    } else if (restoreFocusTarget && typeof restoreFocusTarget.focus === 'function') {
      requestAnimationFrame(() => {
        restoreFocusTarget.focus({ preventScroll: true })
      })
    }
  }

  btn.addEventListener('click', () => {
    const isOpen = btn.getAttribute('aria-expanded') === 'true'
    setOpen(!isOpen, isOpen ? btn : null)
  })
  if (drawerClose) {
    drawerClose.addEventListener('click', () => setOpen(false, btn))
  }
  backdrop.addEventListener('click', () => setOpen(false, btn))

  drawer.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => {
      const href = link.getAttribute('href') || ''
      if (href.startsWith('#') && href.length > 1) {
        const target = document.getElementById(href.slice(1))
        setOpen(false, target || brandLink)
      } else {
        setOpen(false, null)
      }
    })
  })

  document.addEventListener('keydown', (e) => {
    if (btn.getAttribute('aria-expanded') !== 'true') return
    if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false, btn)
      return
    }
    if (e.key === 'Tab') {
      const focusables = getTrapElements()
      if (!focusables.length) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey) {
        if (document.activeElement === first || !focusables.includes(document.activeElement)) {
          e.preventDefault()
          last.focus()
        }
      } else if (document.activeElement === last || !focusables.includes(document.activeElement)) {
        e.preventDefault()
        first.focus()
      }
    }
  })

  window.addEventListener('resize', () => {
    if (window.innerWidth > 960 && btn.getAttribute('aria-expanded') === 'true') {
      setOpen(false, brandLink)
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

  registerFadeBar(container)

  const activate = (id, isUserAction = false) => {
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
      panel.inert = !on
    })
    if (jumpLink && activeBtn.dataset.demoPage) {
      jumpLink.href = `./demo/?page=${activeBtn.dataset.demoPage}`
    }
    syncSegSlider(container, slider, activeBtn)
    scrollPillIntoCenter(container, activeBtn, isUserAction)
  }

  tabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.preview) activate(btn.dataset.preview, true)
    })
  })
  bindTabKeyboard(container, tabs, (btn) => {
    if (btn.dataset.preview) activate(btn.dataset.preview, true)
  }, false)

  sliderRecords.push({
    container,
    slider,
    getActive: () => tabs.find((b) => b.classList.contains('is-active')) || tabs[0]
  })
  requestAnimationFrame(() => activate(tabs[0].dataset.preview || 'overview', false))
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

  const labTablist = document.getElementById('lab-tablist')
  const navBtns = Array.from(lab.querySelectorAll('.lab-nav-item[data-lab-view]'))
  const panes = Array.from(lab.querySelectorAll('[data-lab-pane]'))
  const activateLabView = (view) => {
    if (!view) return
    lab.dataset.labView = view
    navBtns.forEach((el) => {
      const on = el.dataset.labView === view
      el.classList.toggle('is-active', on)
      el.setAttribute('aria-selected', on ? 'true' : 'false')
      el.tabIndex = on ? 0 : -1
    })
    panes.forEach((pane) => {
      const on = pane.dataset.labPane === view
      pane.classList.toggle('is-active', on)
      pane.hidden = !on
      pane.inert = !on
    })
  }

  navBtns.forEach((btn) => {
    btn.addEventListener('click', () => activateLabView(btn.dataset.labView))
  })
  bindTabKeyboard(labTablist, navBtns, (btn) => activateLabView(btn.dataset.labView), true)
  activateLabView(lab.dataset.labView || 'dashboard')
}

const STAGE_CAPTIONS = [
  'RuleInject 规则注入 · 按需 TUN · CLI 代理同步',
  '双跳 dialer-proxy · 独立节点池 · 20101+',
  '品牌图标 · 强调色 · 棱镜毛玻璃 · CSS 注入',
  'EasyTier 多实例 · Tailscale 共存 · ICMP',
  '五层六项基线自愈 · 快照回滚 · 后台托盘常驻 ~15 MB'
]

let onLayoutMetricsChange = () => {}

function setupStoryTheater() {
  const section = document.getElementById('story')
  const track = document.getElementById('story-track')
  const stickyEl = document.getElementById('story-sticky')
  const stepsBox = document.getElementById('story-steps')
  const viewport = document.getElementById('stage-viewport')
  const chrome = document.getElementById('stage-chrome')
  const toggleBtn = document.getElementById('story-view-toggle')
  const stepBtns = Array.from(document.querySelectorAll('.story-step'))
  const stagePanels = Array.from(document.querySelectorAll('.stage-panel'))
  const indicator = document.getElementById('stage-indicator')
  const caption = document.getElementById('stage-caption')
  if (!track || !stickyEl || !stepBtns.length || !stagePanels.length) return null

  const CLICK_STEP_OFFSET = 0.45
  let activeIdx = 0
  let cachedStickyTop = 74
  let expanded = false
  const total = stepBtns.length

  const clearPanelTransforms = () => {
    stagePanels.forEach((p) => {
      p.style.transform = ''
      p.style.opacity = ''
      p.style.visibility = ''
    })
    if (chrome) {
      chrome.style.setProperty('--sheen-x', '-140%')
      chrome.style.setProperty('--sheen-o', '0')
    }
  }

  const syncPanelsAndTabs = (clamped) => {
    stepBtns.forEach((btn, i) => {
      const on = i === clamped
      btn.classList.toggle('is-active', on)
      btn.setAttribute('aria-selected', on ? 'true' : 'false')
      btn.tabIndex = on ? 0 : -1
    })
    stagePanels.forEach((panel, i) => {
      if (expanded) {
        panel.classList.add('is-active')
        panel.inert = false
        panel.setAttribute('aria-hidden', 'false')
        return
      }
      const on = i === clamped
      panel.classList.toggle('is-active', on)
      panel.inert = !on
      panel.setAttribute('aria-hidden', on ? 'false' : 'true')
    })
    if (indicator) indicator.textContent = `场景 0${clamped + 1} / 0${total}`
    if (caption) caption.textContent = STAGE_CAPTIONS[clamped] || ''
  }

  const setExpanded = (next) => {
    expanded = next
    if (section) section.classList.toggle('is-expanded', expanded)
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-pressed', expanded ? 'true' : 'false')
      toggleBtn.textContent = expanded ? '收起为步进剧场' : '展开全览 5 大链路'
    }
    clearPanelTransforms()
    syncPanelsAndTabs(activeIdx)
    onLayoutMetricsChange()
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => setExpanded(!expanded))
  }

  const refreshMetrics = () => {
    if (!expanded && isStickyViewport()) {
      cachedStickyTop = parseFloat(getComputedStyle(stickyEl).top) || 74
    } else {
      cachedStickyTop = 0
      clearPanelTransforms()
      stepBtns.forEach((btn, i) => {
        btn.style.setProperty('--step-fill', expanded || i === activeIdx ? '1' : '0')
      })
    }
  }

  // Pause SVG line animations when chapter leaves viewport
  if (section && typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((en) => section.classList.toggle('is-inview', en.isIntersecting))
      },
      { threshold: 0.04 }
    )
    io.observe(section)
  } else if (section) {
    section.classList.add('is-inview')
  }

  syncPanelsAndTabs(0)
  refreshMetrics()
  window.addEventListener('resize', refreshMetrics, { passive: true })

  const setActiveStep = (idx, fillRatio = 1) => {
    const clamped = Math.max(0, Math.min(total - 1, idx))
    if (clamped !== activeIdx) {
      if (viewport) viewport.dataset.dir = clamped > activeIdx ? 'down' : 'up'
      activeIdx = clamped
      syncPanelsAndTabs(clamped)
    }
    const clampedFill = String(Math.max(0.08, Math.min(1, fillRatio)))
    stepBtns.forEach((btn, i) => {
      if (i < clamped) btn.style.setProperty('--step-fill', '1')
      else if (i === clamped) btn.style.setProperty('--step-fill', clampedFill)
      else btn.style.setProperty('--step-fill', '0')
    })
  }

  const applyDeckTransforms = (s) => {
    // Strictly C0/C1 continuous curve centered on each stage with dynamic visibility
    const frac = s - Math.floor(s)
    const activeDist = Math.abs(frac - 0.5) * 2
    if (chrome) {
      const sheenX = lerp(-120, 420, easeInOutCubic(frac))
      const sheenO = Math.sin(frac * Math.PI) * activeDist * 0.22
      chrome.style.setProperty('--sheen-x', `${sheenX.toFixed(1)}%`)
      chrome.style.setProperty('--sheen-o', sheenO.toFixed(3))
    }
    const maxS = total - 1
    const sc = Math.max(0, Math.min(maxS, s - 0.5))
    stagePanels.forEach((panel, i) => {
      const d = i - sc
      const ad = Math.abs(d)
      if (ad <= 0.24) {
        panel.style.transform = 'translate3d(0, 0, 0) rotateX(0deg) scale(1)'
        panel.style.opacity = '1'
        panel.style.visibility = 'visible'
      } else if (ad <= 1.0) {
        const e = easeInOutCubic((ad - 0.24) / 0.76)
        const op = clamp01(1 - 1.25 * e)
        if (d > 0) {
          panel.style.transform = `translate3d(0, ${(38 * e).toFixed(1)}px, ${(-95 * e).toFixed(1)}px) rotateX(${(-7.5 * e).toFixed(2)}deg) scale(${(1 - 0.065 * e).toFixed(3)})`
        } else {
          panel.style.transform = `translate3d(0, ${(-32 * e).toFixed(1)}px, ${(-120 * e).toFixed(1)}px) rotateX(${(6.5 * e).toFixed(2)}deg) scale(${(1 - 0.09 * e).toFixed(3)})`
        }
        panel.style.opacity = op.toFixed(3)
        panel.style.visibility = op > 0.01 ? 'visible' : 'hidden'
      } else {
        panel.style.transform = d > 0 ? 'translate3d(0, 38px, -95px) rotateX(-7.5deg) scale(0.935)' : 'translate3d(0, -32px, -120px) rotateX(6.5deg) scale(0.91)'
        panel.style.opacity = '0'
        panel.style.visibility = 'hidden'
      }
    })
  }

  const activateByUser = (i) => {
    const stickyMode = !expanded && isStickyViewport()
    if (stickyMode) {
      const rect = track.getBoundingClientRect()
      const trackTopDoc = rect.top + window.scrollY
      const scrollable = Math.max(1, track.offsetHeight - stickyEl.offsetHeight)
      const targetProgress = (i + CLICK_STEP_OFFSET) / total
      const destY = trackTopDoc - cachedStickyTop + scrollable * targetProgress
      const distance = Math.abs(destY - window.scrollY)
      if (distance < 4) {
        setActiveStep(i, CLICK_STEP_OFFSET)
        applyDeckTransforms(i + CLICK_STEP_OFFSET)
        return
      }
      window.scrollTo({ top: destY, behavior: REDUCED_MOTION() ? 'auto' : 'smooth' })
    } else {
      setActiveStep(i, 1)
      clearPanelTransforms()
    }
  }

  stepBtns.forEach((btn, i) => {
    btn.addEventListener('click', () => activateByUser(i))
  })
  bindTabKeyboard(stepsBox, stepBtns, (_btn, i) => activateByUser(i), true)

  return {
    refreshMetrics,
    clearPanelTransforms,
    updateFromScroll() {
      if (expanded || !isStickyViewport()) return
      const rect = track.getBoundingClientRect()
      const elapsed = cachedStickyTop - rect.top
      const scrollable = Math.max(1, track.offsetHeight - stickyEl.offsetHeight)
      const progress = clamp01(elapsed / scrollable)
      const raw = Math.min(total - 0.0001, progress * total)
      const idx = Math.floor(raw)
      const subFill = raw - idx
      setActiveStep(idx, subFill)
      applyDeckTransforms(raw)
    }
  }
}

function setupCapabilityFilter() {
  const bar = document.getElementById('cap-filter-bar')
  const slider = document.getElementById('cap-filter-slider')
  const statusEl = document.getElementById('cap-filter-status')
  const grid = document.getElementById('cap-grid')
  const btns = Array.from(document.querySelectorAll('.cap-filter-btn'))
  const cards = Array.from(document.querySelectorAll('.cap-card'))
  if (!bar || !btns.length || !cards.length) return

  registerFadeBar(bar)

  let hasConverged = false
  let filterLock = false

  const clearCardInline = () => {
    if (grid) grid.classList.remove('is-converging')
    cards.forEach((card) => {
      card.style.transform = ''
      card.style.opacity = ''
    })
  }

  const applyFilter = (cat, isUserAction = false) => {
    if (isUserAction) {
      filterLock = true
      hasConverged = true
      // Cancel any in-flight WAAPI animations and clear scroll tilt before measuring FLIP rects
      cards.forEach((card) => {
        if (typeof card.getAnimations === 'function') {
          card.getAnimations().forEach((a) => a.cancel())
        }
      })
      clearCardInline()
    }

    const firstRects = new Map()
    if (isUserAction && !REDUCED_MOTION()) {
      cards.forEach((card) => {
        if (!card.hidden) firstRects.set(card, card.getBoundingClientRect())
      })
    }

    let activeBtn = btns[0]
    btns.forEach((btn) => {
      const on = btn.dataset.filter === cat
      btn.classList.toggle('is-active', on)
      btn.setAttribute('aria-pressed', on ? 'true' : 'false')
      btn.tabIndex = on ? 0 : -1
      if (on) activeBtn = btn
    })

    let matchedCount = 0
    cards.forEach((card) => {
      const match = cat === 'all' || card.dataset.category === cat
      card.classList.toggle('is-filtered-out', !match)
      card.hidden = !match
      if (match) matchedCount += 1
    })

    if (isUserAction) {
      clearCardInline()
      if (!REDUCED_MOTION() && typeof Element.prototype.animate === 'function') {
        cards.forEach((card) => {
          if (card.hidden) return
          const prev = firstRects.get(card)
          if (prev) {
            const next = card.getBoundingClientRect()
            const dx = prev.left - next.left
            const dy = prev.top - next.top
            if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
              card.animate(
                [
                  { transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.97)`, opacity: 0.72 },
                  { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 }
                ],
                { duration: 280, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
              )
            }
          } else {
            card.animate(
              [
                { transform: 'translate3d(0, 10px, 0) scale(0.95)', opacity: 0 },
                { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 }
              ],
              { duration: 240, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
            )
          }
        })
      }
    }

    if (statusEl && isUserAction) {
      const label = (activeBtn.textContent || '').trim()
      statusEl.textContent =
        cat === 'all'
          ? `已显示全部 ${matchedCount} 项核心能力`
          : `已筛选「${label}」，共显示 ${matchedCount} 项核心能力`
    }
    syncSegSlider(bar, slider, activeBtn)
    scrollPillIntoCenter(bar, activeBtn, isUserAction)
    if (isUserAction) onLayoutMetricsChange()
  }

  btns.forEach((btn) => {
    btn.addEventListener('click', () => applyFilter(btn.dataset.filter || 'all', true))
  })
  bindTabKeyboard(bar, btns, (btn) => applyFilter(btn.dataset.filter || 'all', true), false)

  sliderRecords.push({
    container: bar,
    slider,
    getActive: () => btns.find((b) => b.classList.contains('is-active')) || btns[0]
  })
  requestAnimationFrame(() => applyFilter('all', false))

  return {
    clearCardInline,
    updateFromScroll() {
      if (!grid || filterLock || !isStickyViewport()) {
        if (!isStickyViewport()) clearCardInline()
        return
      }
      if (hasConverged) return
      const rect = grid.getBoundingClientRect()
      const vh = window.innerHeight || 900
      const p = clamp01((vh * 0.94 - rect.top) / (vh * 0.52))
      if (p >= 0.99) {
        hasConverged = true
        clearCardInline()
        return
      }
      grid.classList.add('is-converging')
      cards.forEach((card, idx) => {
        if (card.hidden) return
        const row = Math.floor(idx / 2)
        const dir = idx % 2 === 0 ? -1 : 1
        const lag = row * 0.08
        const e = easeOutCubic(clamp01((p - lag) / 0.62))
        const tx = 40 * dir * (1 - e)
        const ty = 18 * (1 - e)
        const rot = 1.1 * dir * (1 - e)
        card.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) rotate(${rot.toFixed(2)}deg)`
        card.style.opacity = lerp(0.24, 1, e).toFixed(3)
      })
    }
  }
}

const GALLERY_META = [
  {
    key: 'dashboard',
    title: '概览仪表盘',
    summary: ':17890 代理入口、实时吞吐与双轨出口同屏呈现',
    src: './assets/screens/screen-dashboard.webp',
    alt: 'Prismline 概览仪表盘界面放大预览',
    page: 'dashboard'
  },
  {
    key: 'apps',
    title: '应用分流',
    summary: 'RuleInject 规则置顶与按需 TUN 协同，支持父进程链继承',
    src: './assets/screens/screen-apps.webp',
    alt: 'Prismline 应用分流界面放大预览',
    page: 'apps'
  },
  {
    key: 'chains',
    title: '链式代理',
    summary: '可视化双跳编排与静态防环校验，独立节点库不随订阅覆写',
    src: './assets/screens/screen-chains.webp',
    alt: 'Prismline 链式代理界面放大预览',
    page: 'chains'
  },
  {
    key: 'mesh',
    title: '异地组网',
    summary: 'EasyTier 多实例独立管控与 Tailscale 双协议共存',
    src: './assets/screens/screen-mesh.webp',
    alt: 'Prismline 异地组网界面放大预览',
    page: 'overlay_mesh'
  }
]

function setupGallery() {
  const track = document.getElementById('gallery-track')
  const stickyEl = document.getElementById('gallery-sticky')
  const aperture = document.getElementById('gallery-aperture')
  const rail = document.getElementById('gallery-rail')
  const bar = document.getElementById('gallery-tabs')
  const slider = document.getElementById('gallery-slider')
  const titleEl = document.getElementById('gallery-title-text')
  const summaryEl = document.getElementById('gallery-summary-text')
  const liveStatusEl = document.getElementById('gallery-live-status')
  const demoLink = document.getElementById('gallery-demo-link')
  const zoomBtn = document.getElementById('gallery-zoom-btn')
  const tabs = Array.from(document.querySelectorAll('.gallery-tab'))
  const panels = Array.from(document.querySelectorAll('.gallery-panel'))
  const cardBtns = Array.from(document.querySelectorAll('.gallery-card-btn'))

  const lightbox = document.getElementById('gallery-lightbox')
  const lbImg = document.getElementById('lightbox-img')
  const lbTitle = document.getElementById('lightbox-title')
  const lbIndex = document.getElementById('lightbox-index')
  const lbSummary = document.getElementById('lightbox-summary')
  const lbStatus = document.getElementById('lightbox-status')
  const lbDemoLink = document.getElementById('lightbox-demo-link')
  const lbClose = document.getElementById('lightbox-close')
  const lbPrev = document.getElementById('lightbox-prev')
  const lbNext = document.getElementById('lightbox-next')

  if (!bar || !rail || !tabs.length || !panels.length) return null

  registerFadeBar(bar)

  const total = GALLERY_META.length
  let activeIdx = 0
  let cachedStickyTop = 62
  let cachedStride = 0
  let lbTriggerEl = null
  let lbIdx = 0

  const getThemeSrc = (meta) => {
    if (!meta) return ''
    return document.documentElement.dataset.theme === 'light'
      ? meta.src.replace(/\.webp$/, '-light.webp')
      : meta.src
  }

  const measureStride = () => {
    if (panels.length >= 2) {
      cachedStride = Math.max(0, panels[1].offsetLeft - panels[0].offsetLeft)
    } else {
      cachedStride = 0
    }
  }

  const updateMeta = (idx, isUserAction = false) => {
    const clamped = Math.max(0, Math.min(total - 1, idx))
    activeIdx = clamped
    const meta = GALLERY_META[clamped]

    let activeBtn = tabs[0]
    tabs.forEach((btn, i) => {
      const on = i === clamped
      btn.classList.toggle('is-active', on)
      btn.setAttribute('aria-pressed', on ? 'true' : 'false')
      btn.tabIndex = on ? 0 : -1
      if (on) activeBtn = btn
    })

    panels.forEach((panel, i) => {
      panel.classList.toggle('is-active', i === clamped)
    })

    cardBtns.forEach((btn, i) => {
      const on = i === clamped
      const item = GALLERY_META[i]
      btn.tabIndex = on ? 0 : -1
      btn.setAttribute('aria-label', on ? `放大查看：${item.title}` : `切换至：${item.title}`)
    })

    if (meta) {
      if (titleEl) titleEl.textContent = meta.title
      if (summaryEl) summaryEl.textContent = meta.summary
      if (liveStatusEl && isUserAction) {
        liveStatusEl.textContent = `已切换至 ${clamped + 1} / ${total}：${meta.title}，${meta.summary}`
      }
      if (demoLink) demoLink.href = `./demo/?page=${meta.page}`
    }

    syncSegSlider(bar, slider, activeBtn)
    scrollPillIntoCenter(bar, activeBtn, isUserAction)
    if (isUserAction) onLayoutMetricsChange()
  }

  const clearFilmstripInline = () => {
    if (aperture) aperture.style.clipPath = ''
    rail.style.transform = ''
  }

  const refreshMetrics = () => {
    measureStride()
    if (isStickyViewport() && stickyEl) {
      cachedStickyTop = parseFloat(getComputedStyle(stickyEl).top) || 62
    } else {
      cachedStickyTop = 0
      clearFilmstripInline()
    }
  }

  const renderLightbox = (idx) => {
    lbIdx = (idx + total) % total
    const meta = GALLERY_META[lbIdx]
    if (!meta) return
    if (lbImg) {
      lbImg.src = getThemeSrc(meta)
      lbImg.alt = meta.alt
    }
    if (lbTitle) lbTitle.textContent = meta.title
    if (lbIndex) lbIndex.textContent = `0${lbIdx + 1} / 0${total}`
    if (lbSummary) lbSummary.textContent = meta.summary
    if (lbStatus) lbStatus.textContent = `0${lbIdx + 1} / 0${total} ${meta.title}：${meta.summary}`
    if (lbDemoLink) lbDemoLink.href = `./demo/?page=${meta.page}`
  }

  const openLightbox = (idx, trigger) => {
    const meta = GALLERY_META[(idx + total) % total]
    if (!lightbox || typeof lightbox.showModal !== 'function') {
      if (meta) window.open(getThemeSrc(meta), '_blank', 'noopener,noreferrer')
      return
    }
    lbTriggerEl = trigger || document.activeElement
    renderLightbox(idx)
    if (!lightbox.open) {
      document.body.style.overflow = 'hidden'
      lightbox.showModal()
      if (lbClose) lbClose.focus({ preventScroll: true })
    }
  }

  const closeLightbox = () => {
    if (lightbox && lightbox.open) lightbox.close()
  }

  if (lightbox) {
    if (lbClose) lbClose.addEventListener('click', closeLightbox)
    if (lbPrev) lbPrev.addEventListener('click', () => renderLightbox(lbIdx - 1))
    if (lbNext) lbNext.addEventListener('click', () => renderLightbox(lbIdx + 1))
    lightbox.addEventListener('click', (e) => {
      if (e.target === lightbox) closeLightbox()
    })
    lightbox.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        renderLightbox(lbIdx - 1)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        renderLightbox(lbIdx + 1)
      } else if (e.key === 'Home') {
        e.preventDefault()
        renderLightbox(0)
      } else if (e.key === 'End') {
        e.preventDefault()
        renderLightbox(total - 1)
      }
    })
    lightbox.addEventListener('close', () => {
      document.body.style.overflow = ''
      if (lbTriggerEl && typeof lbTriggerEl.focus === 'function') {
        lbTriggerEl.focus({ preventScroll: true })
      }
    })
  }

  const applyFilmstrip = (g) => {
    // 0..0.18: Iris aperture clip-path expansion; 0.18..0.92: X-axis pan; 0.92..1: hold
    const a = easeOutCubic(clamp01(g / 0.18))
    if (aperture) {
      const vy = lerp(7, 0, a)
      const vx = lerp(10, 0, a)
      const rad = lerp(28, 0, a)
      aperture.style.clipPath = `inset(${vy.toFixed(2)}% ${vx.toFixed(2)}% ${vy.toFixed(2)}% ${vx.toFixed(2)}% round ${rad.toFixed(1)}px)`
    }
    const h = clamp01((g - 0.18) / 0.74)
    const tx = -(h * (total - 1) * cachedStride)
    rail.style.transform = `translate3d(${tx.toFixed(1)}px, 0, 0)`
    const targetIdx = Math.min(total - 1, Math.round(h * (total - 1)))
    if (targetIdx !== activeIdx) updateMeta(targetIdx, false)
  }

  const goToIndex = (i, isUserAction = true) => {
    const clamped = Math.max(0, Math.min(total - 1, i))
    if (isStickyViewport() && track && stickyEl) {
      measureStride()
      const progress = clamped === 0 ? 0.18 : 0.18 + (clamped / (total - 1)) * 0.74
      const rect = track.getBoundingClientRect()
      const trackTopDoc = rect.top + window.scrollY
      const scrollable = Math.max(1, track.offsetHeight - stickyEl.offsetHeight)
      const destY = trackTopDoc - cachedStickyTop + scrollable * progress
      const distance = Math.abs(destY - window.scrollY)
      if (distance < 4) {
        updateMeta(clamped, isUserAction)
        applyFilmstrip(progress)
        return
      }
      window.scrollTo({ top: destY, behavior: REDUCED_MOTION() ? 'auto' : 'smooth' })
    } else if (panels[clamped]) {
      updateMeta(clamped, isUserAction)
      // Mobile/tablet native scroll-snap horizontal swipe alignment
      const panel = panels[clamped]
      const targetLeft = panel.offsetLeft - (rail.clientWidth - panel.offsetWidth) / 2
      rail.scrollTo({
        left: Math.max(0, targetLeft),
        behavior: REDUCED_MOTION() ? 'auto' : 'smooth'
      })
    }
  }

  tabs.forEach((btn, i) => {
    btn.addEventListener('click', () => goToIndex(i, true))
  })
  bindTabKeyboard(bar, tabs, (_btn, i) => goToIndex(i, true), false)

  cardBtns.forEach((btn, i) => {
    btn.addEventListener('click', () => {
      if (i === activeIdx) {
        openLightbox(i, btn)
      } else {
        goToIndex(i, true)
      }
    })
  })
  if (zoomBtn) {
    zoomBtn.addEventListener('click', () => openLightbox(activeIdx, zoomBtn))
  }

  // Keep active metadata synced during native touch swipe on <1120px
  let swipeTick = false
  rail.addEventListener('scroll', () => {
    if (isStickyViewport() || swipeTick) return
    swipeTick = true
    requestAnimationFrame(() => {
      swipeTick = false
      const center = rail.scrollLeft + rail.clientWidth / 2
      let bestIdx = activeIdx
      let bestDist = Infinity
      panels.forEach((panel, i) => {
        const pCenter = panel.offsetLeft + panel.offsetWidth / 2
        const dist = Math.abs(pCenter - center)
        if (dist < bestDist) {
          bestDist = dist
          bestIdx = i
        }
      })
      if (bestIdx !== activeIdx) updateMeta(bestIdx, false)
    })
  }, { passive: true })

  sliderRecords.push({
    container: bar,
    slider,
    getActive: () => tabs[activeIdx] || tabs[0]
  })

  refreshMetrics()
  requestAnimationFrame(() => {
    measureStride()
    updateMeta(0, false)
    if (isStickyViewport()) applyFilmstrip(0)
  })

  return {
    refreshMetrics,
    clearFilmstripInline,
    updateFromScroll() {
      if (!isStickyViewport() || !track || !stickyEl) return
      if (cachedStride <= 0) measureStride()
      const rect = track.getBoundingClientRect()
      const elapsed = cachedStickyTop - rect.top
      const scrollable = Math.max(1, track.offsetHeight - stickyEl.offsetHeight)
      const g = clamp01(elapsed / scrollable)
      applyFilmstrip(g)
    }
  }
}

function setupArchFlow() {
  const container = document.getElementById('arch-flow')
  if (!container) return null
  const nodes = Array.from(container.querySelectorAll('.arch-node'))
  const lines = Array.from(container.querySelectorAll('.arch-signal-line'))
  const dots = Array.from(container.querySelectorAll('.arch-signal-dot'))

  const reset = () => {
    nodes.forEach((n) => { n.style.opacity = ''; n.style.transform = '' })
    lines.forEach((l) => { l.style.strokeDashoffset = '0' })
    dots.forEach((d) => { d.style.opacity = '0'; d.setAttribute('cx', '2') })
  }

  return {
    reset,
    updateFromScroll() {
      if (!isStickyViewport()) {
        reset()
        return
      }
      const rect = container.getBoundingClientRect()
      const vh = window.innerHeight || 900
      const q = clamp01((vh * 0.98 - rect.top) / (vh * 0.34))

      const nodeRanges = [[0, 0.24], [0.32, 0.6], [0.68, 1.0]]
      nodes.forEach((node, i) => {
        const [start, end] = nodeRanges[i]
        const e = easeOutCubic(clamp01((q - start) / (end - start)))
        node.style.opacity = lerp(0.62, 1, e).toFixed(3)
        node.style.transform = `translate3d(0, ${lerp(10, 0, e).toFixed(1)}px, 0)`
      })

      const linkRanges = [[0.18, 0.44], [0.58, 0.84]]
      lines.forEach((line, i) => {
        const [start, end] = linkRanges[i]
        const e = easeInOutCubic(clamp01((q - start) / (end - start)))
        line.style.strokeDashoffset = String(((1 - e) * 100).toFixed(1))
        const dot = dots[i]
        if (dot) {
          dot.setAttribute('cx', (2 + e * 54).toFixed(1))
          dot.style.opacity = (e > 0.02 && e < 0.99 ? 1 : 0).toString()
        }
      })
    }
  }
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
    faq: 'faq',
    download: 'download'
  }

  const setActive = (sectionId) => {
    const navKey = SECTION_TO_NAV[sectionId] || ''
    let activeNav = null
    navLinks.forEach((link) => {
      const on = link.dataset.nav === navKey
      link.classList.toggle('is-active', on)
      if (on) {
        link.setAttribute('aria-current', 'location')
        activeNav = link
      } else {
        link.removeAttribute('aria-current')
      }
    })
    if (nav && navIndicator) {
      if (activeNav) syncSegSlider(nav, navIndicator, activeNav)
      else navIndicator.style.opacity = '0'
    }
  }

  let currentId = ''
  let spyTicking = false
  const evaluateSpy = () => {
    spyTicking = false
    const anchorY = (window.innerHeight || 900) * 0.34
    let hit = ''
    for (let i = 0; i < sections.length; i += 1) {
      const r = sections[i].getBoundingClientRect()
      if (r.top <= anchorY && r.bottom >= anchorY) {
        hit = sections[i].dataset.section || ''
        break
      }
    }
    if (!hit && sections.length) {
      if (window.scrollY < 160) hit = sections[0].dataset.section || ''
      else if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 24) {
        hit = sections[sections.length - 1].dataset.section || ''
      }
    }
    if (hit && hit !== currentId) {
      currentId = hit
      setActive(hit)
    }
  }
  const scheduleSpy = () => {
    if (!spyTicking) {
      spyTicking = true
      requestAnimationFrame(evaluateSpy)
    }
  }
  window.addEventListener('scroll', scheduleSpy, { passive: true })
  window.addEventListener('resize', scheduleSpy, { passive: true })
  evaluateSpy()

  sliderRecords.push({
    container: nav,
    slider: navIndicator,
    getActive: () => navLinks.find((l) => l.classList.contains('is-active')) || null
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

function setupHashCopy() {
  const btn = document.getElementById('copy-hash-btn')
  const cmdEl = document.getElementById('hash-cmd-text')
  const statusEl = document.getElementById('copy-hash-status')
  if (!btn || !cmdEl) return

  let timer = null
  btn.addEventListener('click', async () => {
    const text = (cmdEl.textContent || '').trim()
    if (!text) return
    let copied = false
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text)
        copied = true
      }
    } catch {
      copied = false
    }
    if (!copied) {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', '')
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      try {
        copied = document.execCommand('copy')
      } catch {
        copied = false
      }
      ta.remove()
    }
    btn.textContent = copied ? '已复制' : '请手动复制'
    btn.classList.toggle('is-copied', copied)
    if (statusEl) statusEl.textContent = copied ? '已复制 SHA256 校验命令' : '复制失败，请手动选中命令复制'
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      btn.textContent = '复制'
      btn.classList.remove('is-copied')
      if (statusEl) statusEl.textContent = ''
    }, 2000)
  })
}

function setupScrollDriver(controllers) {
  const { storyCtrl, capCtrl, galleryCtrl, archCtrl } = controllers
  const progressBar = document.getElementById('scroll-progress')
  const hero = document.getElementById('hero')
  const heroCopy = document.getElementById('hero-copy')
  const previewShell = document.getElementById('hero-preview-shell')
  const heroBeam = document.getElementById('hero-beam')
  let ticking = false
  let resizeTicking = false

  const clearHeroInline = () => {
    if (heroCopy) { heroCopy.style.transform = ''; heroCopy.style.opacity = '' }
    if (previewShell) { previewShell.style.transform = ''; previewShell.style.opacity = '' }
    if (heroBeam) { heroBeam.style.transform = ''; heroBeam.style.opacity = '' }
  }

  const update = () => {
    ticking = false
    const scrollY = window.scrollY || 0
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight)
    const globalP = clamp01(scrollY / maxScroll)
    if (progressBar) {
      progressBar.style.transform = `scaleX(${globalP.toFixed(4)})`
    }

    // Chapter 1: Hero 3D depth recession + sweeping refraction beam
    if (isStickyViewport() && hero) {
      const heroH = Math.max(1, hero.offsetHeight)
      const p = clamp01(scrollY / (heroH * 0.94))
      if (heroCopy) {
        const y = lerp(0, -42, easeOutCubic(p))
        const z = lerp(0, -76, p)
        const sc = lerp(1, 0.95, p)
        const op = p <= 0.15 ? 1 : lerp(1, 0.25, (p - 0.15) / 0.85)
        heroCopy.style.transform = `translate3d(0, ${y.toFixed(1)}px, ${z.toFixed(1)}px) scale(${sc.toFixed(3)})`
        heroCopy.style.opacity = op.toFixed(3)
      }
      if (previewShell) {
        const y = lerp(0, -28, p)
        const z = lerp(0, -120, p)
        const rx = lerp(0, 6.2, easeOutCubic(p))
        const sc = lerp(1, 0.925, p)
        const op = p <= 0.22 ? 1 : lerp(1, 0.34, (p - 0.22) / 0.78)
        previewShell.style.transform = `translate3d(0, ${y.toFixed(1)}px, ${z.toFixed(1)}px) rotateX(${rx.toFixed(2)}deg) scale(${sc.toFixed(3)})`
        previewShell.style.opacity = op.toFixed(3)
      }
      if (heroBeam) {
        const bx = lerp(-28, 28, p)
        const by = lerp(-6, 16, p)
        const sy = lerp(0.88, 1.28, p)
        const bo = Math.sin(p * Math.PI) * 0.36
        heroBeam.style.transform = `translate3d(${bx.toFixed(1)}%, ${by.toFixed(1)}%, 0) scaleY(${sy.toFixed(2)})`
        heroBeam.style.opacity = bo.toFixed(3)
      }
    } else {
      clearHeroInline()
    }

    if (storyCtrl) storyCtrl.updateFromScroll()
    if (capCtrl) capCtrl.updateFromScroll()
    if (galleryCtrl) galleryCtrl.updateFromScroll()
    if (archCtrl) archCtrl.updateFromScroll()
  }

  const onScroll = () => {
    if (!ticking) {
      ticking = true
      requestAnimationFrame(update)
    }
  }

  const onResize = () => {
    if (!resizeTicking) {
      resizeTicking = true
      requestAnimationFrame(() => {
        resizeTicking = false
        recalcAllSliders()
        if (storyCtrl) storyCtrl.refreshMetrics()
        if (galleryCtrl) galleryCtrl.refreshMetrics()
        update()
      })
    }
  }
  onLayoutMetricsChange = onResize

  update()
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', onResize, { passive: true })

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => onResize())
    fadeContainers.forEach((el) => ro.observe(el))
    sliderRecords.forEach((r) => {
      if (r.container) ro.observe(r.container)
    })
  }

  if (reducedMotionMQ && typeof reducedMotionMQ.addEventListener === 'function') {
    reducedMotionMQ.addEventListener('change', () => {
      clearHeroInline()
      if (storyCtrl) storyCtrl.refreshMetrics()
      if (capCtrl) capCtrl.clearCardInline()
      if (galleryCtrl) {
        galleryCtrl.refreshMetrics()
        galleryCtrl.clearFilmstripInline()
      }
      if (archCtrl) archCtrl.reset()
      onResize()
    })
  }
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
  const faqSizeEl = document.getElementById('faq-setup-size')
  const noticeSizeEl = document.getElementById('dl-notice-size')
  const hashCmdEl = document.getElementById('hash-cmd-text')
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

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), 5000) : null

  try {
    const resp = await fetch('https://api.github.com/repos/shiranzby/Prismline/releases/latest', {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller?.signal
    })
    if (!resp.ok) return
    const data = await resp.json()
    if (!data || typeof data.tag_name !== 'string') return

    const assets = Array.isArray(data.assets) ? data.assets : []
    const isSafeUrl = (url) =>
      typeof url === 'string' && url.startsWith(RELEASE_DOWNLOAD_PREFIX)
    const findAsset = (re) =>
      assets.find((a) => a && typeof a.name === 'string' && re.test(a.name) && isSafeUrl(a.browser_download_url))

    const setupX64 = findAsset(/x64-setup\.exe$/i)
    const setupArm64 = findAsset(/arm64-setup\.exe$/i)
    const portX64 = findAsset(/x64-portable\.zip$/i)
    const portArm64 = findAsset(/arm64-portable\.zip$/i)
    const shaAsset = findAsset(/^SHA256SUMS\.txt$/i)
    // Full atomic gate: abort hydration unless all 4 release binaries and SHA256SUMS.txt exist
    if (!setupX64 || !setupArm64 || !portX64 || !portArm64 || !shaAsset) return

    if (tagEl) tagEl.textContent = data.tag_name
    if (headerVerEl) headerVerEl.textContent = data.tag_name
    if (heroTagEl) heroTagEl.textContent = data.tag_name
    if (dateEl && typeof data.published_at === 'string' && data.published_at.length >= 10) {
      dateEl.textContent = data.published_at.slice(0, 10)
    }

    const bindAsset = (asset, linkEl, sizeEl) => {
      if (!asset) return ''
      if (linkEl) linkEl.href = asset.browser_download_url
      const formatted = formatBytesMb(asset.size)
      if (formatted && sizeEl) sizeEl.textContent = formatted
      return formatted
    }

    const setupSize = bindAsset(setupX64, x64Setup, sizeX64Setup)
    if (heroDl) heroDl.href = setupX64.browser_download_url
    if (setupSize) {
      if (heroSizeEl) heroSizeEl.textContent = `安装包约 ${setupSize}（外置内核）`
      if (faqSizeEl) faqSizeEl.textContent = `安装包约 ${setupSize}`
      if (noticeSizeEl) noticeSizeEl.textContent = `安装包约 ${setupSize}`
    }
    if (hashCmdEl) {
      hashCmdEl.textContent = `Get-FileHash .\\${setupX64.name} -Algorithm SHA256`
    }

    bindAsset(setupArm64, arm64Setup, sizeArm64Setup)
    bindAsset(portX64, x64Portable, sizeX64Port)
    bindAsset(portArm64, arm64Portable, sizeArm64Port)

    const shaTopLink = document.getElementById('dl-sha256-top')
    if (shaLink) shaLink.href = shaAsset.browser_download_url
    if (shaTopLink) shaTopLink.href = shaAsset.browser_download_url
  } catch {
    // Graceful fallback to static v0.8.0 release asset links
  } finally {
    if (timer) clearTimeout(timer)
  }
}

setupThemeToggle()
setupMobileDrawer()
setupPreviewTabs()
setupCustomLab()
const storyCtrl = setupStoryTheater()
const capCtrl = setupCapabilityFilter()
const galleryCtrl = setupGallery()
const archCtrl = setupArchFlow()
setupScrollSpy()
setupRevealObserver()
setupHashCopy()
setupScrollDriver({ storyCtrl, capCtrl, galleryCtrl, archCtrl })

if (document.fonts?.ready) {
  document.fonts.ready.then(() => {
    recalcAllSliders()
    if (galleryCtrl) galleryCtrl.refreshMetrics()
  })
}

void hydrateLatestRelease()
