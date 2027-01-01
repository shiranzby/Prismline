'use strict'

const root = document.documentElement
const reducedMotion = typeof matchMedia === 'function'
  ? matchMedia('(prefers-reduced-motion: reduce)')
  : { matches: false, addEventListener() {} }

root.classList.add('js-ready')

function safeMatch(query) {
  if (typeof matchMedia === 'function') return matchMedia(query)
  return { matches: false, addEventListener() {} }
}

function setupTheme() {
  const button = document.querySelector('#theme')
  const sources = document.querySelectorAll('picture source')

  function applyTheme(theme) {
    const dark = theme !== 'light'
    root.dataset.theme = dark ? 'dark' : 'light'
    button.setAttribute('aria-label', dark ? '切换浅色主题' : '切换深色主题')
    for (const source of sources) {
      source.media = dark ? 'all' : 'not all'
      const screen = source.closest('.screen')
      if (screen) screen.href = dark ? source.srcset : source.nextElementSibling.src
    }
    document.dispatchEvent(new Event('prismline-theme-change'))
  }

  applyTheme(root.dataset.theme)
  window.addEventListener('pageshow', () => {
    try {
      const stored = localStorage.getItem('prismline-theme') || localStorage.getItem('sparklex-theme')
      if (stored === 'dark' || stored === 'light') applyTheme(stored)
    } catch {}
  })
  button.hidden = false
  button.addEventListener('click', () => {
    applyTheme(root.dataset.theme === 'light' ? 'dark' : 'light')
    try {
      localStorage.setItem('prismline-theme', root.dataset.theme)
    } catch {}
  })
}

// Generate SDF rounded-rect Snell-law displacement maps for Liquid Glass refraction.
function buildDisplacementMap(size, radiusRatio, bevelRatio) {
  const canvas = document.createElement('canvas')
  if (!canvas.getContext) return null
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx || !ctx.createImageData) return null
  const img = ctx.createImageData(size, size)
  const data = img.data
  const half = size * 0.5
  const radius = size * radiusRatio
  const bevel = size * bevelRatio
  const ior = 1.5

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5 - half
      const py = y + 0.5 - half
      const ax = Math.abs(px) - (half - radius)
      const ay = Math.abs(py) - (half - radius)
      const ox = Math.max(ax, 0)
      const oy = Math.max(ay, 0)
      const outside = Math.hypot(ox, oy)
      const inside = Math.min(Math.max(ax, ay), 0)
      const sd = outside + inside - radius
      const idx = (y * size + x) * 4

      if (sd < -bevel || sd > 1) {
        data[idx] = 128
        data[idx + 1] = 128
        data[idx + 2] = 128
        data[idx + 3] = 255
        continue
      }

      const t = Math.max(0, Math.min(1, 1 + sd / bevel))
      const slope = Math.sin(t * Math.PI * 0.5)
      const sinTheta = Math.min(0.95, slope * 0.85)
      const bend = Math.asin(sinTheta / ior) / (Math.PI * 0.5)
      let nx = 0
      let ny = 0
      if (outside > 0.0001) {
        nx = (ox / outside) * Math.sign(px)
        ny = (oy / outside) * Math.sign(py)
      } else if (ax > ay) {
        nx = Math.sign(px)
      } else {
        ny = Math.sign(py)
      }
      data[idx] = Math.round(128 - nx * bend * 116)
      data[idx + 1] = Math.round(128 - ny * bend * 116)
      data[idx + 2] = 128
      data[idx + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  return typeof canvas.toDataURL === 'function' ? canvas.toDataURL('image/png') : null
}

function setupLiquidGlass() {
  const cardMap = document.querySelector('#lg-map-card')
  const pillMap = document.querySelector('#lg-map-pill')
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const isChromium = /Chrome|Chromium|Edg\//.test(ua) && !/Firefox\//.test(ua)
  const supportsBackdrop = typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
    && CSS.supports('backdrop-filter', 'blur(2px)')

  function syncLiquidClass() {
    if (isChromium && supportsBackdrop && !reducedMotion.matches) {
      try {
        if (!cardMap.getAttribute('href')) {
          const cardData = buildDisplacementMap(160, 0.12, 0.16)
          const pillData = buildDisplacementMap(128, 0.42, 0.24)
          if (cardData && pillData) {
            cardMap.setAttribute('href', cardData)
            pillMap.setAttribute('href', pillData)
          }
        }
        if (cardMap.getAttribute('href')) root.classList.add('lg-svg-ready')
      } catch {}
    } else {
      root.classList.remove('lg-svg-ready')
    }
  }
  syncLiquidClass()
  reducedMotion.addEventListener('change', syncLiquidClass)

  let rafPending = false
  let lastEvent = null
  document.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch') return
    lastEvent = event
    if (rafPending || typeof requestAnimationFrame !== 'function') return
    rafPending = true
    requestAnimationFrame(() => {
      rafPending = false
      if (!lastEvent) return
      const target = lastEvent.target?.closest?.('.liquid-card, .liquid-pill')
      if (!target) return
      const rect = target.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      target.style.setProperty('--mx', (lastEvent.clientX - rect.left).toFixed(1) + 'px')
      target.style.setProperty('--my', (lastEvent.clientY - rect.top).toFixed(1) + 'px')
    })
  }, { passive: true })
}

// Custom Liquid Glass combobox preserving native select value/events & full WCAG keyboard access.
let cselectCounter = 0
function enhanceSelect(select, options = {}) {
  if (!select || select._cselectWrap) return select?._syncCselect
  const uid = 'csel-' + (++cselectCounter)
  const wrap = document.createElement('div')
  wrap.className = 'cselect' + (options.wide ? ' is-wide' : '')
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'cselect-btn'
  btn.setAttribute('role', 'combobox')
  btn.setAttribute('aria-haspopup', 'listbox')
  btn.setAttribute('aria-expanded', 'false')
  btn.setAttribute('aria-controls', uid + '-list')
  const label = document.createElement('span')
  label.className = 'cselect-label'
  const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  arrow.setAttribute('class', 'cselect-arrow')
  arrow.setAttribute('viewBox', '0 0 24 24')
  arrow.setAttribute('aria-hidden', 'true')
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
  use.setAttribute('href', '#chevron-down')
  arrow.append(use)
  btn.append(label, arrow)

  const menu = document.createElement('div')
  menu.id = uid + '-list'
  menu.className = 'cselect-menu'
  menu.setAttribute('role', 'listbox')

  select.parentNode.insertBefore(wrap, select)
  wrap.append(select, btn, menu)
  select.classList.add('cselect-native')
  select.tabIndex = -1
  select.setAttribute('aria-hidden', 'true')
  select._cselectWrap = wrap

  let activeIdx = Math.max(0, select.selectedIndex)

  function updateHostOpen(isOpen) {
    const proc = wrap.closest('.process')
    if (proc) {
      proc.classList.toggle('is-open', isOpen)
      const patch = proc.closest('.patch')
      if (patch) patch.classList.toggle('has-open', Boolean(patch.querySelector('.cselect.open')))
    }
  }

  function close(restoreFocus = false) {
    wrap.classList.remove('open', 'is-up')
    btn.setAttribute('aria-expanded', 'false')
    btn.removeAttribute('aria-activedescendant')
    updateHostOpen(false)
    if (restoreFocus) btn.focus()
  }

  function setActiveOption(index) {
    const items = Array.from(menu.querySelectorAll('.cselect-opt'))
    if (!items.length) return
    activeIdx = (index + items.length) % items.length
    items.forEach((el, i) => el.classList.toggle('is-focused', i === activeIdx))
    btn.setAttribute('aria-activedescendant', items[activeIdx].id)
  }

  function openMenu() {
    document.querySelectorAll('.cselect.open').forEach(node => {
      if (node !== wrap && node._closeCselect) node._closeCselect(false)
    })
    const rect = btn.getBoundingClientRect()
    const spaceBelow = (window.innerHeight || 800) - rect.bottom
    wrap.classList.toggle('is-up', spaceBelow < 210)
    wrap.classList.add('open')
    btn.setAttribute('aria-expanded', 'true')
    updateHostOpen(true)
    setActiveOption(Math.max(0, select.selectedIndex))
  }
  wrap._closeCselect = close

  function sync() {
    const items = Array.from(select.options)
    const active = items.find(opt => opt.value === select.value) || items[0]
    label.textContent = active ? active.textContent : ''
    btn.disabled = select.disabled
    btn.setAttribute('aria-label', (select.getAttribute('aria-label') || '选择项') + '：' + (active ? active.textContent : ''))
    menu.replaceChildren(...items.map((opt, idx) => {
      const item = document.createElement('button')
      item.type = 'button'
      item.id = uid + '-opt-' + idx
      item.tabIndex = -1
      item.className = 'cselect-opt' + (opt.value === select.value ? ' active' : '')
      item.setAttribute('role', 'option')
      item.setAttribute('aria-selected', String(opt.value === select.value))
      item.dataset.value = opt.value
      const text = document.createElement('span')
      text.textContent = opt.textContent
      item.append(text)
      if (opt.value === select.value) {
        const mark = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        mark.setAttribute('class', 'cselect-check')
        mark.setAttribute('viewBox', '0 0 24 24')
        mark.setAttribute('aria-hidden', 'true')
        const checkUse = document.createElementNS('http://www.w3.org/2000/svg', 'use')
        checkUse.setAttribute('href', '#check')
        mark.append(checkUse)
        item.append(mark)
      }
      return item
    }))
  }
  select._syncCselect = sync

  btn.addEventListener('click', event => {
    event.preventDefault()
    if (select.disabled) return
    if (wrap.classList.contains('open')) close(false)
    else openMenu()
  })
  btn.addEventListener('keydown', event => {
    if (select.disabled) return
    const open = wrap.classList.contains('open')
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) openMenu()
      else setActiveOption(activeIdx + 1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) openMenu()
      else setActiveOption(activeIdx - 1)
    } else if (event.key === 'Home' && open) {
      event.preventDefault()
      setActiveOption(0)
    } else if (event.key === 'End' && open) {
      event.preventDefault()
      setActiveOption(select.options.length - 1)
    } else if ((event.key === 'Enter' || event.key === ' ') && open) {
      event.preventDefault()
      const optEl = menu.querySelectorAll('.cselect-opt')[activeIdx]
      if (optEl) {
        const changed = select.value !== optEl.dataset.value
        select.value = optEl.dataset.value
        sync()
        close(true)
        if (changed) select.dispatchEvent(new Event('change', { bubbles: true }))
      }
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      close(true)
    }
  })
  menu.addEventListener('click', event => {
    const item = event.target.closest('[data-value]')
    if (!item) return
    const changed = select.value !== item.dataset.value
    select.value = item.dataset.value
    sync()
    close(true)
    if (changed) select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  wrap.addEventListener('focusout', event => {
    if (!wrap.contains(event.relatedTarget) && wrap.classList.contains('open')) close(false)
  })
  select.addEventListener('change', sync)
  sync()
  return sync
}

document.addEventListener('click', event => {
  document.querySelectorAll('.cselect.open').forEach(node => {
    if (!node.contains(event.target) && node._closeCselect) node._closeCselect(false)
  })
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    document.querySelectorAll('.cselect.open').forEach(node => {
      if (node._closeCselect) node._closeCselect(true)
    })
  }
})

// Optical diagram in one 1440 x 440 space. The beam crosses the full depth of the crystal.
function setupSpectrum() {
  const stage = document.querySelector('.instrument')
  const surface = stage.querySelector('.spectrum')
  const feeds = surface.querySelector('#feeds')
  const ribbons = surface.querySelector('#ribbons')
  const selectors = Array.from(stage.querySelectorAll('select'))
  const reset = stage.querySelector('#reset-routes')
  const log = document.querySelector('#route-log')
  const legend = ['代理节点', '本地直连', '入口节点 → 落地节点']
  const demo = document.querySelector('.actions .secondary')
  const outlet = stage.querySelector('.outlet')
  const entry = [700 - 190 * (218 - 40) / 314, 218]
  const exit = [748 + 182 * (208 - 51) / 278, 208]
  const svgNS = 'http://www.w3.org/2000/svg'

  let outletTimer = null
  let outletHideTimer = null

  function hideOutlet(immediate) {
    if (outletTimer) { clearTimeout(outletTimer); outletTimer = null }
    if (outletHideTimer) { clearTimeout(outletHideTimer); outletHideTimer = null }
    outlet.classList.remove('is-visible')
    if (immediate) {
      outlet.hidden = true
      return
    }
    outletHideTimer = setTimeout(() => {
      outlet.hidden = true
      outletHideTimer = null
    }, 260)
  }

  function showOutlet(route, text) {
    if (outletTimer) { clearTimeout(outletTimer); outletTimer = null }
    if (outletHideTimer) { clearTimeout(outletHideTimer); outletHideTimer = null }
    outlet.dataset.route = route
    outlet.textContent = text
    const wasHidden = outlet.hidden
    outlet.hidden = false
    if (wasHidden) void outlet.offsetWidth
    outlet.classList.add('is-visible')
    outletTimer = setTimeout(() => {
      hideOutlet(false)
    }, 2400)
  }

  function shape(parent, type, attributes) {
    const element = document.createElementNS(svgNS, type)
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value)
    parent.append(element)
    return element
  }

  for (const path of surface.querySelectorAll('#junction path')) {
    path.setAttribute('d', 'M' + entry + ' L' + exit)
  }
  surface.querySelector('.entry').setAttribute('transform', 'translate(' + entry + ')')
  surface.querySelector('.exit').setAttribute('transform', 'translate(' + exit + ')')
  surface.querySelector('#junction').removeAttribute('visibility')

  const compact = safeMatch('(max-width: 760px)')
  const canvas = stage.querySelector('canvas')
  const context = window.CanvasRenderingContext2D && canvas.getContext && canvas.getContext('2d')
  const viewport = canvas.parentElement
  const layer = {
    x: Number(viewport.getAttribute('x')),
    y: Number(viewport.getAttribute('y')),
    width: Number(viewport.getAttribute('width')),
    height: Number(viewport.getAttribute('height'))
  }
  const motion = stage.querySelector('#motion')
  const hero = stage.closest('.hero')
  let paused = reducedMotion.matches
  let visible = true
  let elapsed = 0
  let lastTime = 0
  let frame
  let pointer = 0
  let target = 0

  // Blue prism optical bands: ice blue, prism teal, optical indigo.
  const bands = [
    { hue: 194, turn: 28, rise: -46, control: 205, end: -8, spread: -237, speed: 1.45 },
    { hue: 162, turn: 26, rise: 1, control: 128, end: 248, spread: 205, speed: 1.12 },
    { hue: 232, turn: 40, rise: 46, control: 397, end: 343, spread: -214, speed: 1.67 }
  ]
  const bundles = bands.map((_, index) => {
    const group = shape(ribbons, 'g', { class: 'bundle route-' + index })
    const aura = shape(group, 'path', { class: 'aura' })
    const packet = shape(group, 'path', { class: 'packet', pathLength: 1 })
    if (!context) aura.classList.add('fallback')
    return { group, aura, packet, intensity: 1, target: 1 }
  })

  function strand(band, t, phase) {
    const bend = t * band.spread
    const dy = band.rise + bend * .16
    const wave = Math.sin(7 * t - phase)
    const twist = band.control + bend * .87 + 48 * wave + 21 * Math.sin(phase * .73 + t * 12)
    const tail = band.end - bend * .87 + 51 * Math.sin(phase - 4 * t) + pointer * 74
    return [
      exit[0] + 92, exit[1] + dy,
      exit[0] + 207, exit[1] + dy * 2.25,
      exit[0] + 303 + bend + 32 * wave, twist + pointer * 130,
      1660, tail
    ]
  }

  function drawSpectrum() {
    const light = root.dataset.theme === 'light'
    const count = compact.matches ? 32 : 64
    if (context) context.clearRect(layer.x, layer.y, layer.width, layer.height)
    bands.forEach((band, index) => {
      const bundle = bundles[index]
      const phase = elapsed * band.speed + index * 2.09
      const [x, y, ...curve] = strand(band, 0, phase)
      const spine = `M${exit} L${x} ${y} C${curve}`
      bundle.aura.setAttribute('d', spine)
      bundle.packet.setAttribute('d', spine)
      if (!context) return
      bundle.intensity += (bundle.target - bundle.intensity) * .12
      if (bundle.intensity < .01) return
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1) - .5
        const [fanX, fanY, ...points] = strand(band, t, phase)
        const shimmer = Math.pow(Math.max(0, Math.sin(7 * t - elapsed * 2.1 + index)), 5)
        const hue = band.hue + (t + .5) * band.turn
        const level = light ? 42 - 10 * shimmer : 62 + 24 * shimmer
        context.beginPath()
        context.moveTo(...exit)
        context.lineTo(fanX, fanY)
        context.bezierCurveTo(...points)
        context.globalAlpha = Math.min(1, bundle.intensity * (.38 + .52 * Math.cos(t * Math.PI)))
        context.strokeStyle = `hsl(${hue} 96% ${level}%)`
        context.lineWidth = (compact.matches ? 1.7 : .96) + shimmer * .65
        context.stroke()
        if (i % 9 === 3) {
          context.lineWidth = 2.2
          context.strokeStyle = light ? `hsl(${hue} 96% 26%)` : '#f0f9ff'
          context.setLineDash(index === 2 ? [8, 8, 8, 706] : [10, 720])
          context.lineDashOffset = -((elapsed * (188 + i) + i * 47 + index * 169) % 730)
          context.stroke()
          context.setLineDash([])
        }
      }
    })
  }

  function tick(now) {
    const delta = now - lastTime
    if (delta >= (compact.matches ? 32 : 16)) {
      elapsed += Math.min(delta, 64) / 1000
      lastTime = now
      pointer += (target - pointer) * .09
      drawSpectrum()
    }
    frame = window.requestAnimationFrame(tick)
  }

  function updatePlayback() {
    const running = !paused && visible && !document.hidden
    hero.classList.toggle('playing', running)
    motion.setAttribute('aria-label', paused ? '播放光路动画' : '暂停光路动画')
    motion.classList.toggle('paused', paused)
    if (frame && window.cancelAnimationFrame) window.cancelAnimationFrame(frame)
    if (!running) {
      stopPackets()
      for (const bundle of bundles) bundle.intensity = bundle.target
      drawSpectrum()
    }
    if (running && context && window.requestAnimationFrame) {
      lastTime = performance.now()
      frame = window.requestAnimationFrame(tick)
    }
  }

  const sockets = selectors.map((_, index) => ({ x: 342, y: 218 + (index - 1) * 88, radius: 34 }))
  const inputs = selectors.map((select, index) => {
    select.disabled = false
    const group = shape(feeds, 'g', {})
    shape(group, 'path', { stroke: 'currentColor', 'stroke-width': 2, opacity: .88 })
    shape(group, 'path', { class: 'pulse', pathLength: 1 })
    shape(group, 'path', { class: 'packet', pathLength: 1 })
    const { x, y, radius } = sockets[index]
    const anchor = shape(group, 'g', { class: 'socket', transform: `translate(${x} ${y})` })
    shape(anchor, 'circle', { r: radius, stroke: 'currentColor' })
    shape(anchor, 'use', {
      href: select.closest('.process').querySelector('use').getAttribute('href'),
      x: -22, y: -22, width: 44, height: 44
    })
    enhanceSelect(select)
    return group
  })

  const patch = stage.querySelector('.patch')
  patch.hidden = false
  surface.querySelector('#static-light').remove()

  function alignFeeds() {
    if (context) {
      const rect = surface.getBoundingClientRect()
      const scale = Math.max(0.4, rect.width / 1440)
      const density = Math.min(2, scale * (window.devicePixelRatio || 1))
      canvas.width = Math.round(layer.width * density)
      canvas.height = Math.round(layer.height * density)
      context.setTransform(canvas.width / layer.width, 0, 0, canvas.height / layer.height, 0, 0)
      context.translate(-layer.x, -layer.y)
    }
    drawSpectrum()
    const inverse = surface.getScreenCTM?.()?.inverse()
    const stacked = compact.matches
    inputs.forEach((group, index) => {
      let x = sockets[index].x + sockets[index].radius
      let y = sockets[index].y
      if (!stacked && inverse) {
        const card = selectors[index].closest('.process')
        const rect = card.getBoundingClientRect()
        const socket = new DOMPoint(rect.right, rect.top + rect.height / 2).matrixTransform(inverse)
        x = socket.x
        y = socket.y
      }
      const span = entry[0] - x
      const line = `M${x} ${y} C${x + span * .48} ${y} ${entry[0] - span * .42} ${entry[1]} ${entry}`
      for (const path of group.querySelectorAll('path')) path.setAttribute('d', line)
    })
  }
  alignFeeds()
  if (window.ResizeObserver) {
    const observer = new ResizeObserver(alignFeeds)
    observer.observe(surface)
    observer.observe(patch)
  } else {
    window.addEventListener('resize', alignFeeds)
  }

  const core = surface.querySelector('#junction .packet')
  function stopPackets() {
    for (const packet of surface.querySelectorAll('.packet')) {
      for (const animation of packet.getAnimations?.() || []) animation.cancel()
    }
  }
  motion.hidden = false
  motion.addEventListener('click', () => {
    paused = !paused
    updatePlayback()
  })
  reducedMotion.addEventListener('change', () => {
    paused = reducedMotion.matches
    updatePlayback()
  })
  document.addEventListener('visibilitychange', updatePlayback)
  document.querySelector('#theme').addEventListener('click', drawSpectrum)
  document.addEventListener('prismline-theme-change', drawSpectrum)
  document.addEventListener('prismline-page-change', event => {
    if (root.classList.contains('ppt-deck')) {
      visible = event.detail?.index === 0
      updatePlayback()
    }
  })
  if (window.IntersectionObserver) {
    new IntersectionObserver(([entryItem]) => {
      if (root.classList.contains('ppt-deck')) return
      visible = entryItem.isIntersecting
      updatePlayback()
    }).observe(surface)
  }
  stage.addEventListener('pointermove', event => {
    if (paused || compact.matches || event.pointerType === 'touch') return
    const bounds = stage.getBoundingClientRect()
    const weight = Math.max(0, (event.clientX / bounds.width - .55) / .45)
    target = weight * ((event.clientY - bounds.top) / bounds.height - .5) * 2
  })
  stage.addEventListener('pointerleave', () => { target = 0 })
  updatePlayback()

  function illuminate(active, route) {
    stopPackets()
    if (!hero.classList.contains('playing') || !core.animate) return
    function send(path, delay, duration) {
      path.animate([{ strokeDashoffset: .08 }, { strokeDashoffset: -1 }], { duration, delay })
    }
    for (const [i, input] of inputs.entries()) {
      if (active === undefined || active === i) send(input.querySelector('.packet'), 0, 390)
    }
    send(core, 360, 330)
    for (const [i, bundle] of bundles.entries()) {
      if (route === undefined || route === i) send(bundle.packet, 660, 750)
    }
  }

  function render(active) {
    const modes = selectors.map(select => Number(select.value))
    modes.forEach((route, index) => {
      const card = selectors[index].closest('.process')
      card.dataset.route = route
      inputs[index].setAttribute('class', 'route-' + route)
      inputs[index].classList.toggle('lit', active === index)
      card.classList.toggle('lit', active === index)
      selectors[index]._syncCselect?.()
    })
    bundles.forEach((bundle, route) => {
      const used = modes.includes(route)
      const lit = modes[active] === route
      bundle.group.classList.toggle('unused', !used)
      bundle.group.classList.toggle('lit', lit)
      bundle.target = used ? (lit ? 1.32 : 1) : 0
      if (!hero.classList.contains('playing')) bundle.intensity = bundle.target
    })
    const route = modes[active]
    demo.href = route === 2 ? './demo/?page=chains' : './demo/?page=apps'
    demo.querySelector('span').textContent = '在线体验'
    reset.disabled = modes.every((mode, i) => i === mode)
    if (active === undefined) {
      log.textContent = '切换出口，查看模拟路径'
      hideOutlet(true)
    } else {
      const name = selectors[active].closest('.process').querySelector('.process-name').textContent
      const label = name + ' → ' + legend[route]
      log.textContent = label
      showOutlet(route, route === 2 ? name + ' · 链式' : name + ' · ' + legend[route])
    }
    drawSpectrum()
    illuminate(active, route)
  }

  selectors.forEach((select, index) => {
    select.addEventListener('change', () => render(index))
  })
  reset.hidden = false
  reset.addEventListener('click', () => {
    selectors.forEach((select, i) => {
      select.selectedIndex = i
      select._syncCselect?.()
    })
    render()
    log.textContent = '已重置为默认分流'
    const firstBtn = selectors[0]._cselectWrap?.querySelector('.cselect-btn')
    if (firstBtn) firstBtn.focus()
    else selectors[0].focus()
  })
  render()
}

function setupPageDeck() {
  const menu = document.querySelector('#menu')
  const nav = document.querySelector('#navigation')
  const slider = nav.querySelector('.nav-pill-slider')
  const links = Array.from(nav.querySelectorAll('a'))
  const sections = links.map(link => document.querySelector(link.hash))
  const header = document.querySelector('header')
  const railDots = Array.from(document.querySelectorAll('.rail-dot'))
  const railCounter = document.querySelector('#rail-counter')
  const railPrev = document.querySelector('#rail-prev')
  const railNext = document.querySelector('#rail-next')
  const veil = document.querySelector('#page-veil')
  const mobile = safeMatch('(max-width: 760px)')
  const pptMedia = safeMatch('(min-width: 1025px) and (min-height: 700px)')
  let activeIndex = 0
  let scrollLockTimer = null
  let isProgrammaticScroll = false
  let leaveTimer = null
  let scrollRaf = false

  function syncPptClass() {
    const isPpt = Boolean(pptMedia.matches)
    root.classList.toggle('ppt-deck', isPpt)
    sections.forEach((sec, i) => {
      sec.inert = isPpt ? i !== activeIndex : false
      if (!isPpt) sec.style.setProperty('--slide-drag', '0')
    })
  }
  syncPptClass()
  pptMedia.addEventListener('change', () => {
    syncPptClass()
    if (pptMedia.matches) detectActive()
    syncSlider(links[activeIndex])
  })

  function closeMenu() {
    menu.setAttribute('aria-expanded', 'false')
  }

  menu.hidden = false
  menu.addEventListener('click', () => {
    const open = menu.getAttribute('aria-expanded') !== 'true'
    menu.setAttribute('aria-expanded', String(open))
    if (open) links[0].focus()
  })
  mobile.addEventListener('change', closeMenu)
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
      closeMenu()
      menu.focus()
    }
  })
  document.addEventListener('click', event => {
    if (menu.getAttribute('aria-expanded') === 'true' && !menu.contains(event.target) && !nav.contains(event.target)) {
      closeMenu()
    }
  })
  header.addEventListener('focusout', event => {
    if (!header.contains(event.relatedTarget)) closeMenu()
  })

  function syncSlider(link) {
    if (!slider || !link || !link.offsetWidth) {
      if (slider) slider.style.opacity = '0'
      return
    }
    slider.style.opacity = '1'
    slider.style.width = link.offsetWidth + 'px'
    slider.style.transform = `translateX(${link.offsetLeft}px)`
  }

  function flashVeil(dir) {
    if (!veil || reducedMotion.matches) return
    veil.classList.remove('flashing-down', 'flashing-up')
    void veil.offsetWidth
    veil.classList.add(dir === 'up' ? 'flashing-up' : 'flashing-down')
  }

  function getTrackStep() {
    if (sections.length < 2) return 160
    const delta = sections[1].offsetTop - sections[0].offsetTop
    return delta > 0 ? delta : 160
  }

  function setActive(index) {
    const clamped = Math.max(0, Math.min(sections.length - 1, index))
    const prevIndex = activeIndex
    const dir = clamped >= prevIndex ? 'down' : 'up'
    activeIndex = clamped
    root.dataset.pageDir = dir
    const isPpt = root.classList.contains('ppt-deck')
    if (prevIndex !== clamped) {
      if (leaveTimer) { clearTimeout(leaveTimer); leaveTimer = null }
      sections.forEach(sec => sec.classList.remove('is-leaving'))
      const leaving = sections[prevIndex]
      if (leaving) leaving.classList.add('is-leaving')
      leaveTimer = setTimeout(() => {
        sections.forEach(sec => sec.classList.remove('is-leaving'))
        leaveTimer = null
      }, 560)
    }
    sections.forEach((sec, i) => {
      sec.classList.toggle('is-active', i === clamped)
      sec.classList.toggle('is-before', i < clamped)
      sec.classList.toggle('is-after', i > clamped)
      sec.classList.toggle('is-adjacent', Math.abs(i - clamped) === 1)
      sec.inert = isPpt ? i !== clamped : false
      sec.style.setProperty('--slide-drag', '0')
    })
    links.forEach((link, i) => {
      if (i === clamped) {
        link.setAttribute('aria-current', 'location')
        syncSlider(link)
      } else {
        link.removeAttribute('aria-current')
      }
    })
    railDots.forEach((dot, i) => dot.classList.toggle('is-active', i === clamped))
    railCounter.textContent = String(clamped + 1).padStart(2, '0') + ' / ' + String(sections.length).padStart(2, '0')
    railPrev.disabled = clamped === 0
    railNext.disabled = clamped === sections.length - 1
    document.dispatchEvent(new CustomEvent('prismline-page-change', { detail: { index: clamped } }))
  }

  function goToPage(index) {
    const clamped = Math.max(0, Math.min(sections.length - 1, index))
    const dir = clamped >= activeIndex ? 'down' : 'up'
    if (clamped !== activeIndex) flashVeil(dir)
    isProgrammaticScroll = true
    if (scrollLockTimer) { clearTimeout(scrollLockTimer); scrollLockTimer = null }
    setActive(clamped)
    if (root.classList.contains('ppt-deck')) {
      const targetTop = clamped * getTrackStep()
      window.scrollTo?.({ top: targetTop, behavior: 'instant' })
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            isProgrammaticScroll = false
          })
        })
      } else {
        scrollLockTimer = setTimeout(() => {
          isProgrammaticScroll = false
          scrollLockTimer = null
        }, 32)
      }
    } else {
      scrollLockTimer = setTimeout(() => {
        isProgrammaticScroll = false
        scrollLockTimer = null
      }, 680)
      sections[clamped].scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' })
    }
    closeMenu()
  }

  window.addEventListener('scrollend', () => {
    isProgrammaticScroll = false
    if (scrollLockTimer) { clearTimeout(scrollLockTimer); scrollLockTimer = null }
  })

  // Route header nav, brand, hero CTAs, and footer anchor jumps smoothly in PPT mode.
  document.querySelectorAll('a[href^="#"]').forEach(anchor => {
    const hash = anchor.getAttribute('href')
    if (!hash || hash === '#') return
    if (anchor.closest('.switches')) return
    anchor.addEventListener('click', event => {
      const target = document.querySelector(hash)
      if (!target) return
      const detailsParent = target.closest('details')
      if (detailsParent) detailsParent.open = true
      const idx = sections.findIndex(sec => sec === target || sec.contains(target))
      if (idx >= 0) {
        event.preventDefault()
        goToPage(idx)
      }
    })
  })
  railDots.forEach((dot, index) => {
    dot.addEventListener('click', () => goToPage(index))
  })
  railPrev.addEventListener('click', () => goToPage(activeIndex - 1))
  railNext.addEventListener('click', () => goToPage(activeIndex + 1))

  document.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.defaultPrevented) return
    if (document.querySelector('dialog[open]')) return
    const tag = event.target?.tagName
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY') return
    if (event.target?.closest?.('.faq-scroll, details')) return
    if (event.key === 'PageDown') {
      event.preventDefault()
      goToPage(activeIndex + 1)
    } else if (event.key === 'PageUp') {
      event.preventDefault()
      goToPage(activeIndex - 1)
    }
  })

  function detectActive() {
    if (isProgrammaticScroll) return
    if (root.classList.contains('ppt-deck')) {
      const step = getTrackStep()
      const rawY = window.scrollY || 0
      const idx = Math.round(rawY / step)
      const clamped = Math.max(0, Math.min(sections.length - 1, idx))
      if (clamped !== activeIndex) {
        flashVeil(clamped >= activeIndex ? 'down' : 'up')
        setActive(clamped)
      } else if (!reducedMotion.matches) {
        const drag = Math.max(-0.5, Math.min(0.5, (rawY - activeIndex * step) / step))
        sections[activeIndex].style.setProperty('--slide-drag', drag.toFixed(3))
      }
      return
    }
    const mid = (window.innerHeight || 800) * 0.44
    let best = 0
    let bestDist = Infinity
    sections.forEach((sec, i) => {
      const rect = sec.getBoundingClientRect()
      const dist = Math.abs(rect.top + Math.min(rect.height, window.innerHeight || 800) * 0.5 - mid)
      if (dist < bestDist) {
        bestDist = dist
        best = i
      }
    })
    if (best !== activeIndex) setActive(best)
  }

  function resolveInitialHash() {
    if (!location.hash) {
      setActive(0)
      return
    }
    const target = document.querySelector(location.hash)
    if (!target) {
      setActive(0)
      return
    }
    const detailsParent = target.closest('details')
    if (detailsParent) detailsParent.open = true
    const sectionIdx = sections.findIndex(sec => sec === target || sec.contains(target))
    const idx = sectionIdx >= 0 ? sectionIdx : 0
    setActive(idx)
    if (root.classList.contains('ppt-deck') && idx > 0) {
      window.scrollTo?.({ top: idx * getTrackStep(), behavior: 'instant' })
    }
  }

  window.addEventListener('scroll', () => {
    if (scrollRaf) return
    scrollRaf = true
    const run = () => { scrollRaf = false; detectActive() }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run)
    else run()
  }, { passive: true })
  if (window.IntersectionObserver) {
    const observer = new IntersectionObserver(() => {
      if (!root.classList.contains('ppt-deck')) detectActive()
    }, { threshold: [0.25, 0.5, 0.75] })
    for (const sec of sections) observer.observe(sec)
  }
  window.addEventListener('resize', () => syncSlider(links[activeIndex]))
  mobile.addEventListener('change', () => syncSlider(links[activeIndex]))
  if (document.fonts?.ready) document.fonts.ready.then(() => syncSlider(links[activeIndex]))
  resolveInitialHash()
}

function setupGallery() {
  const list = document.querySelector('.switches')
  const tabs = Array.from(list.querySelectorAll('a'))
  const panels = tabs.map(tab => document.querySelector(tab.hash))
  const viewer = document.querySelector('#viewer')
  const large = viewer.querySelector('img')
  const title = viewer.querySelector('strong')
  let selected = 0
  let lastTrigger = null

  function select(index) {
    selected = (index + tabs.length) % tabs.length
    tabs.forEach((tab, i) => {
      const active = selected === i
      tab.setAttribute('aria-selected', String(active))
      tab.tabIndex = active ? 0 : -1
      panels[i].hidden = !active
    })
  }

  function preview(index) {
    if (!viewer.open) lastTrigger = document.activeElement
    select(index)
    const shot = panels[selected].querySelector('img')
    title.textContent = tabs[selected].querySelector('strong').textContent
    large.src = shot.closest('.screen').href
    large.alt = shot.alt
    large.parentElement.scrollTo?.(0, 0)
    if (!viewer.open && viewer.showModal) viewer.showModal()
  }

  const vertical = safeMatch('(min-width: 1025px)')
  function orientation() {
    list.setAttribute('aria-orientation', vertical.matches ? 'vertical' : 'horizontal')
  }
  list.setAttribute('role', 'tablist')
  vertical.addEventListener('change', orientation)
  orientation()

  tabs.forEach((tab, index) => {
    const panel = panels[index]
    const stage = panel.querySelector('.console-stage')
    const link = panel.querySelector('.screen')
    const modeBtns = panel.querySelectorAll('.view-mode-btn')
    if (stage) stage.dataset.display = 'sim'
    modeBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode
        stage.dataset.display = mode
        modeBtns.forEach(b => b.classList.toggle('is-active', b === btn))
      })
    })
    panel.querySelectorAll('.js-open-viewer').forEach(btn => {
      btn.addEventListener('click', () => preview(index))
    })

    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-controls', panel.id)
    panel.setAttribute('role', 'tabpanel')
    panel.setAttribute('aria-labelledby', tab.id)
    tab.addEventListener('click', event => {
      event.preventDefault()
      if (index === selected) return
      const direction = Math.sign(index - selected)
      select(index)
      if (!reducedMotion.matches && stage && stage.animate) {
        stage.animate([
          { opacity: .52, transform: `perspective(1100px) translateX(${direction * 20}px) rotateY(${direction * 4}deg) scale(.98)` },
          { opacity: 1, transform: 'none' }
        ], { duration: 380, easing: 'cubic-bezier(.22,1,.36,1)' })
      }
    })
    tab.addEventListener('keydown', event => {
      if (event.key === ' ') {
        event.preventDefault()
        tab.click()
        return
      }
      const target = {
        ArrowUp: (index + tabs.length - 1) % tabs.length,
        ArrowDown: (index + 1) % tabs.length,
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1
      }[event.key]
      if (target === undefined) return
      event.preventDefault()
      tabs[target].focus()
    })
    if (viewer.showModal) {
      link.setAttribute('aria-haspopup', 'dialog')
      link.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return
        event.preventDefault()
        preview(index)
      })
    }
  })

  function selectFromHash() {
    const index = tabs.findIndex(tab => tab.hash === location.hash)
    if (index >= 0) select(index)
  }
  select(0)
  selectFromHash()
  window.addEventListener('hashchange', selectFromHash)

  viewer.querySelector('#prev').addEventListener('click', () => preview(selected - 1))
  viewer.querySelector('#next').addEventListener('click', () => preview(selected + 1))
  viewer.querySelector('#dismiss').addEventListener('click', () => viewer.close())
  viewer.addEventListener('keydown', event => {
    if (event.target.closest('.zoom')) return
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) event.preventDefault()
    if (event.key === 'ArrowLeft') preview(selected - 1)
    if (event.key === 'ArrowRight') preview(selected + 1)
    if (event.key === 'Home') preview(0)
    if (event.key === 'End') preview(tabs.length - 1)
  })
  // Iron rule: close modal only when pointerdown AND pointerup both land on backdrop.
  let downOnBackdrop = false
  viewer.addEventListener('pointerdown', event => { downOnBackdrop = event.target === viewer })
  viewer.addEventListener('pointerup', event => {
    if (downOnBackdrop && event.target === viewer) viewer.close()
    downOnBackdrop = false
  })
  viewer.addEventListener('close', () => {
    const panel = panels[selected]
    if (lastTrigger && panel.contains(lastTrigger) && lastTrigger.offsetParent !== null) {
      lastTrigger.focus({ preventScroll: true })
    } else {
      (panel.querySelector('.js-open-viewer') || panel.querySelector('.screen'))?.focus?.({ preventScroll: true })
    }
    lastTrigger = null
  })
}

function setupInteractiveConsole() {
  // 1. App Routing Simulator
  const appList = document.querySelector('#sim-app-list')
  const appHint = document.querySelector('#sim-apps-hint')
  const appSummary = document.querySelector('#sim-apps-summary')
  const appExit = document.querySelector('#sim-apps-exit')
  const policyCycle = [
    { key: 'ai', label: 'AI 专用', exit: '198.51.100.88' },
    { key: 'proxy', label: 'PROXY', exit: '203.0.113.42' },
    { key: 'chain', label: '链式代理', exit: '198.51.100.24' },
    { key: 'direct', label: 'DIRECT', exit: '本地宽带直连' }
  ]
  const apps = [
    { icon: '#app-chatgpt', name: 'ChatGPT', exe: 'ChatGPT.exe', enabled: true, policyIdx: 0 },
    { icon: '#app-claude', name: 'Claude Desktop', exe: 'Claude.exe', enabled: true, policyIdx: 0 },
    { icon: '#app-discord', name: 'Discord', exe: 'Discord.exe', enabled: true, policyIdx: 1 },
    { icon: '#app-steam', name: 'Steam', exe: 'steam.exe', enabled: true, policyIdx: 3 },
    { icon: '#app-valorant', name: 'VALORANT', exe: 'VALORANT-Win64-Shipping.exe', enabled: true, policyIdx: 3 }
  ]
  const modeHints = {
    auto: '自动模式：命中规则的进程按指定策略走代理或直连，其余遵循全局规则。',
    whitelist: '白名单模式：仅列表内已启用的应用进入代理，其余流量默认本地直连。',
    blacklist: '黑名单模式：列表内已启用的应用强制直连，其余流量按订阅规则分流。'
  }
  let currentEngine = 'rule'

  // Build fixed DOM rows once so toggling/switching never steals keyboard focus.
  const appRefs = apps.map((item, idx) => {
    const row = document.createElement('div')
    row.className = 'sim-app-row'

    const glyph = document.createElement('span')
    glyph.className = 'app-glyph'
    const iconSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    iconSvg.setAttribute('class', 'app-brand-icon')
    iconSvg.setAttribute('viewBox', '0 0 24 24')
    iconSvg.setAttribute('aria-hidden', 'true')
    const iconUse = document.createElementNS('http://www.w3.org/2000/svg', 'use')
    iconUse.setAttribute('href', item.icon)
    iconSvg.append(iconUse)
    glyph.append(iconSvg)

    const meta = document.createElement('div')
    meta.className = 'sim-app-meta'
    const title = document.createElement('strong')
    title.textContent = item.name
    const sub = document.createElement('small')
    meta.append(title, sub)

    const policyBtn = document.createElement('button')
    policyBtn.type = 'button'
    policyBtn.className = 'sim-policy-btn'
    policyBtn.dataset.appPolicy = String(idx)
    policyBtn.addEventListener('click', () => {
      item.policyIdx = (item.policyIdx + 1) % policyCycle.length
      appExit.textContent = '当前演示出口：' + policyCycle[item.policyIdx].exit
      syncApps()
    })

    const toggle = document.createElement('button')
    toggle.type = 'button'
    toggle.className = 'switch-toggle'
    toggle.setAttribute('role', 'switch')
    toggle.addEventListener('click', () => {
      item.enabled = !item.enabled
      syncApps()
    })

    row.append(glyph, meta, policyBtn, toggle)
    return { row, sub, policyBtn, toggle, item }
  })
  appList.replaceChildren(...appRefs.map(r => r.row))

  function syncApps() {
    for (const ref of appRefs) {
      const policy = policyCycle[ref.item.policyIdx]
      ref.row.classList.toggle('is-disabled', !ref.item.enabled)
      ref.sub.textContent = ref.item.exe + ' · ' + (currentEngine === 'tun' ? 'TUN 接管' : 'RuleInject')
      ref.policyBtn.dataset.kind = policy.key
      ref.policyBtn.textContent = policy.label
      ref.toggle.classList.toggle('is-on', ref.item.enabled)
      ref.toggle.setAttribute('aria-checked', String(ref.item.enabled))
      ref.toggle.setAttribute('aria-label', (ref.item.enabled ? '禁用 ' : '启用 ') + ref.item.name)
    }
    const enabledCount = apps.filter(a => a.enabled).length
    appSummary.textContent = `已启用 ${enabledCount} / ${apps.length} 条进程规则`
  }

  document.querySelectorAll('[data-app-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-app-mode]').forEach(b => {
        const active = b === btn
        b.classList.toggle('is-active', active)
        b.setAttribute('aria-pressed', String(active))
      })
      appHint.textContent = modeHints[btn.dataset.appMode]
    })
  })
  document.querySelectorAll('[data-app-engine]').forEach(btn => {
    btn.addEventListener('click', () => {
      currentEngine = btn.dataset.appEngine
      document.querySelectorAll('[data-app-engine]').forEach(b => {
        const active = b === btn
        b.classList.toggle('is-active', active)
        b.setAttribute('aria-pressed', String(active))
      })
      syncApps()
    })
  })
  syncApps()

  // 2. Chain Builder Simulator (with real loop check)
  const nodeMeta = {
    hk: { code: 'HK', label: '中国香港 BGP 01', latency: 42 },
    jp: { code: 'JP', label: '东京高速 01', latency: 56 },
    sg: { code: 'SG', label: '新加坡专线 01', latency: 68 },
    us: { code: 'US', label: '西雅图住宅 02', latency: 162 }
  }
  let entryKey = 'hk'
  let exitKey = 'sg'
  const bridge = document.querySelector('#chain-bridge')
  const chainLatency = document.querySelector('#sim-chain-latency')
  const chainStatus = document.querySelector('#sim-chain-status')
  const chainYamlCode = document.querySelector('#sim-chain-yaml code')

  function renderChain() {
    const isLoop = entryKey === exitKey
    document.querySelectorAll('[data-hop="entry"]').forEach(btn => {
      const selected = btn.dataset.node === entryKey
      btn.classList.toggle('is-selected', selected)
      btn.classList.toggle('is-conflict', isLoop && selected)
      btn.setAttribute('aria-pressed', String(selected))
    })
    document.querySelectorAll('[data-hop="exit"]').forEach(btn => {
      const selected = btn.dataset.node === exitKey
      btn.classList.toggle('is-selected', selected)
      btn.classList.toggle('is-conflict', isLoop && selected)
      btn.setAttribute('aria-pressed', String(selected))
    })
    bridge.classList.toggle('is-loop', isLoop)
    const entryNode = nodeMeta[entryKey]
    const exitNode = nodeMeta[exitKey]
    if (isLoop) {
      chainLatency.textContent = '环路阻塞'
      chainStatus.textContent = '检测到同节点环路'
      chainYamlCode.textContent = `# 校验未通过：入口与落地节点不能相同\n# 请重新选择不同的节点组合（${entryNode.label}）`
    } else {
      chainLatency.textContent = `演示估算 ${entryNode.latency + exitNode.latency} ms`
      chainStatus.textContent = '链路无环路'
      chainYamlCode.textContent = `name: "${entryNode.code}-Entry -> ${exitNode.code}-Exit"\ntype: vless\ndialer-proxy: "${entryNode.label}"`
    }
  }
  document.querySelectorAll('[data-hop]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.dataset.hop === 'entry') entryKey = btn.dataset.node
      else exitKey = btn.dataset.node
      renderChain()
    })
  })
  renderChain()

  // 3. Overlay Mesh Simulator
  const meshState = { easytier: true, tailscale: true, mode: 'external' }
  const meshSummary = document.querySelector('#sim-mesh-summary')
  const meshModeLabel = document.querySelector('#sim-mesh-mode-label')
  const meshEtLabel = document.querySelector('#mesh-node-et-label')

  function renderMesh() {
    document.querySelector('#mesh-line-et').classList.toggle('is-on', meshState.easytier)
    document.querySelector('#mesh-node-et').classList.toggle('is-on', meshState.easytier)
    document.querySelector('#mesh-line-ts').classList.toggle('is-on', meshState.tailscale)
    document.querySelector('#mesh-node-ts').classList.toggle('is-on', meshState.tailscale)
    const etBtn = document.querySelector('[data-mesh-toggle="easytier"]')
    const tsBtn = document.querySelector('[data-mesh-toggle="tailscale"]')
    etBtn.classList.toggle('is-on', meshState.easytier)
    etBtn.setAttribute('aria-checked', String(meshState.easytier))
    tsBtn.classList.toggle('is-on', meshState.tailscale)
    tsBtn.setAttribute('aria-checked', String(meshState.tailscale))
    meshEtLabel.textContent = meshState.mode === 'external' ? 'EasyTier' : 'ET SOCKS5'
    const count = Number(meshState.easytier) + Number(meshState.tailscale)
    if (meshState.mode === 'managed') {
      meshSummary.textContent = '--socks5 默认无鉴权监听 0.0.0.0，请配合防火墙'
      meshModeLabel.textContent = '模式：受管 --no-tun --socks5'
    } else {
      meshSummary.textContent = count > 0
        ? `已绕行 ${count} 条虚拟内网段 · 不接管原网卡`
        : '当前未启用组网绕行规则'
      meshModeLabel.textContent = '模式：外部虚拟网卡'
    }
  }
  document.querySelectorAll('[data-mesh-toggle]').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.meshToggle
      meshState[key] = !meshState[key]
      renderMesh()
    })
  })
  document.querySelectorAll('[data-mesh-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      meshState.mode = btn.dataset.meshMode
      document.querySelectorAll('[data-mesh-mode]').forEach(b => {
        const active = b === btn
        b.classList.toggle('is-active', active)
        b.setAttribute('aria-pressed', String(active))
      })
      renderMesh()
    })
  })
  renderMesh()

  // 4. Dashboard Monitor Simulator
  const dashNodesWrap = document.querySelector('#sim-dash-nodes')
  const dashIp = document.querySelector('#sim-dash-ip')
  const dashAsn = document.querySelector('#sim-dash-asn')
  const dashPurity = document.querySelector('#sim-dash-purity')
  const dashScore = document.querySelector('#sim-dash-score')
  const dashModeLabel = document.querySelector('#sim-dash-mode-label')
  const dashLineProxy = document.querySelector('#dash-line-proxy')
  const dashAreaProxy = document.querySelector('#dash-area-proxy')
  const dashLineNic = document.querySelector('#dash-line-nic')
  const dashRate = document.querySelector('#sim-dash-rate')
  const dashNic = document.querySelector('#sim-dash-nic')
  const dashPing = document.querySelector('#sim-dash-ping')

  const dashNodes = [
    { name: '新加坡专线 01', code: 'SG', flag: '#flag-sg', delay: 68, ip: '203.0.113.42', asn: 'AS64500 · Example Edge Network', score: 82 },
    { name: '西雅图住宅 02', code: 'US', flag: '#flag-us', delay: 162, ip: '198.51.100.88', asn: 'AS64501 · Demo Fiber Residential', score: 88 },
    { name: '中国香港 BGP 01', code: 'HK', flag: '#flag-hk', delay: 42, ip: '192.0.2.55', asn: 'AS64502 · Demo APAC Telecom', score: 72 },
    { name: '东京高速 01', code: 'JP', flag: '#flag-jp', delay: 56, ip: '198.51.100.24', asn: 'AS64503 · Demo Tokyo Transit', score: 79 }
  ]
  const dashModeText = { rule: '规则', global: '全局', direct: '直连' }
  let dashMode = 'rule'
  let selectedDashNode = 0
  let dashSeriesProxy = [34, 42, 38, 56, 62, 48, 70, 64, 58, 76, 68, 72]
  let dashSeriesNic = [48, 54, 50, 68, 74, 62, 82, 76, 70, 86, 80, 84]
  let pingTimer = null
  let dashInterval = null

  // Build fixed node buttons once to keep focus intact during selection/ping updates.
  const dashRefs = dashNodes.map((node, idx) => {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'dash-node-card'
    const head = document.createElement('span')
    head.className = 'dash-node-head'
    const flagSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    flagSvg.setAttribute('class', 'flag-icon flag-sm')
    flagSvg.setAttribute('viewBox', '0 0 640 480')
    flagSvg.setAttribute('aria-hidden', 'true')
    const flagUse = document.createElementNS('http://www.w3.org/2000/svg', 'use')
    flagUse.setAttribute('href', node.flag)
    flagSvg.append(flagUse)
    const name = document.createElement('strong')
    name.textContent = node.name
    head.append(flagSvg, name)
    const delay = document.createElement('small')
    btn.append(head, delay)
    btn.addEventListener('click', () => {
      selectedDashNode = idx
      syncDashNodes()
      syncDashExit()
    })
    return { btn, delay, node }
  })
  dashNodesWrap.replaceChildren(...dashRefs.map(r => r.btn))

  function syncDashNodes() {
    dashRefs.forEach((ref, idx) => {
      const selected = idx === selectedDashNode
      ref.btn.classList.toggle('is-selected', selected)
      ref.btn.setAttribute('aria-pressed', String(selected))
      ref.delay.textContent = ref.node.delay + ' ms'
      ref.delay.className = ref.node.delay < 80 ? '' : (ref.node.delay <= 130 ? 'lat-mid' : 'lat-slow')
    })
  }

  function syncDashExit() {
    const node = dashNodes[selectedDashNode]
    dashModeLabel.textContent = `当前出口检测（${dashModeText[dashMode]}）`
    if (dashMode === 'direct') {
      dashIp.textContent = '192.0.2.1'
      dashAsn.textContent = '直连模式 · 绕过代理节点'
      dashPurity.style.width = '100%'
      dashScore.textContent = '本地物理网卡直出'
    } else {
      dashIp.textContent = node.ip
      dashAsn.textContent = node.asn
      dashPurity.style.width = node.score + '%'
      dashScore.textContent = `纯净度 ${node.score} / 100 · ${node.code}`
    }
  }

  function renderDashChart() {
    const scale = dashMode === 'direct' ? 0.08 : (dashMode === 'global' ? 1.18 : 1)
    const scaledProxy = dashSeriesProxy.map(v => Math.min(98, v * scale))
    const buildPath = arr => arr.map((v, i) => {
      const x = (i / (arr.length - 1)) * 360
      const y = 104 - (v / 100) * 92
      return (i === 0 ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1)
    }).join(' ')
    const proxyPath = buildPath(scaledProxy)
    dashLineProxy.setAttribute('d', proxyPath)
    dashAreaProxy.setAttribute('d', proxyPath + ' L360 112 L0 112 Z')
    dashLineNic.setAttribute('d', buildPath(dashSeriesNic))
    dashRate.textContent = (scaledProxy.at(-1) / 14).toFixed(1) + ' MB/s'
    dashNic.textContent = (dashSeriesNic.at(-1) / 14).toFixed(1) + ' MB/s'
  }

  dashPing.addEventListener('click', () => {
    if (pingTimer) return
    dashPing.disabled = true
    dashPing.textContent = '测速中...'
    pingTimer = setTimeout(() => {
      dashNodes.forEach((node, idx) => {
        const delta = ((idx * 7 + Date.now()) % 11) - 5
        node.delay = Math.max(28, node.delay + delta)
      })
      dashPing.disabled = false
      dashPing.textContent = '延迟测速'
      pingTimer = null
      syncDashNodes()
    }, 320)
  })
  document.querySelectorAll('[data-dash-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      dashMode = btn.dataset.dashMode
      document.querySelectorAll('[data-dash-mode]').forEach(b => {
        const active = b === btn
        b.classList.toggle('is-active', active)
        b.setAttribute('aria-pressed', String(active))
      })
      syncDashExit()
      renderDashChart()
    })
  })
  syncDashNodes()
  syncDashExit()
  renderDashChart()

  function syncDashTimer() {
    if (dashInterval && window.clearInterval) {
      window.clearInterval(dashInterval)
      dashInterval = null
    }
    if (!reducedMotion.matches && window.setInterval) {
      dashInterval = window.setInterval(() => {
        const gallery = document.querySelector('#gallery')
        const viewDash = document.querySelector('#view-dashboard')
        const stage = viewDash?.closest('.console-stage')
        if (!gallery?.classList.contains('is-active') || viewDash?.hidden || stage?.dataset.display !== 'sim' || document.hidden) return
        const nextProxy = 38 + Math.round(Math.random() * 44)
        const nextNic = Math.min(96, nextProxy + 8 + Math.round(Math.random() * 14))
        dashSeriesProxy = [...dashSeriesProxy.slice(1), nextProxy]
        dashSeriesNic = [...dashSeriesNic.slice(1), nextNic]
        renderDashChart()
      }, 1600)
    }
  }
  syncDashTimer()
  reducedMotion.addEventListener('change', syncDashTimer)
}

// Page 03 cursor-reactive morphing optics instrument
function setupToolOptics() {
  const section = document.querySelector('#capabilities')
  const card = document.querySelector('#tool-optics')
  const svg = card.querySelector('.tool-stage-svg')
  const ring = document.querySelector('#optics-ring')
  const ray = document.querySelector('#optics-pointer-ray')
  const rayDot = document.querySelector('#optics-ray-dot')
  const tag = document.querySelector('#optics-tag')
  const title = document.querySelector('#optics-title')
  const spec = document.querySelector('#optics-spec')
  const links = Array.from(section.querySelectorAll('.directory a[data-tool]'))
  const scenes = Array.from(card.querySelectorAll('.optics-scene'))
  let activeKey = 'proxy_pool'
  let activeEl = links[0]

  const meta = {
    proxy_pool: {
      tag: 'TOOL 01',
      title: '多端口代理池',
      spec: '从 20101 起为单个节点分配独立监听端口，支持鉴权、批量探测与 JSON 导出。',
      angle: 0,
      rayY: 56
    },
    link_aggregation: {
      tag: 'TOOL 02',
      title: '链路聚合',
      spec: '原生 Rust 调度器在多张物理网卡或代理链路间实现粘性分流、加权与自动故障转移。',
      angle: 60,
      rayY: 86
    },
    profiles: {
      tag: 'TOOL 03',
      title: '订阅管理',
      spec: '支持 YAML 导入、流量配额与到期时间跟踪，并可通过 HTTPS WebDAV 跨设备备份迁移。',
      angle: 120,
      rayY: 118
    },
    rules: {
      tag: 'TOOL 04',
      title: '规则管理',
      spec: '直观编辑用户覆写规则，按优先级模拟命中结果，快速定位规则冲突与顺序问题。',
      angle: 180,
      rayY: 150
    },
    toolbox: {
      tag: 'TOOL 05',
      title: '网络工具箱',
      spec: '集成 DNS 查询、物理网卡去程路由追踪与五层六项基线体检，回程路径需服务端对照。',
      angle: 240,
      rayY: 182
    },
    settings: {
      tag: 'TOOL 06',
      title: '外观与设置',
      spec: '支持深浅外观、布局偏好、全局快捷键与可选 PrismlineService 辅助服务管理。',
      angle: 300,
      rayY: 214
    }
  }

  function alignRay(sourceEl, fallbackY) {
    let targetY = fallbackY
    if (sourceEl && svg && svg.getBoundingClientRect) {
      const svgRect = svg.getBoundingClientRect()
      const elRect = sourceEl.getBoundingClientRect()
      if (svgRect.height > 0 && elRect.height > 0) {
        const rel = (elRect.top + elRect.height * 0.5 - svgRect.top) / svgRect.height
        targetY = Math.max(24, Math.min(236, rel * 260))
      }
    }
    ray.setAttribute('y1', '126')
    ray.setAttribute('y2', targetY.toFixed(1))
    rayDot.setAttribute('cy', targetY.toFixed(1))
  }

  function activate(toolKey, sourceEl) {
    const info = meta[toolKey]
    if (!info) return
    activeKey = toolKey
    activeEl = sourceEl
    card.dataset.activeTool = toolKey
    scenes.forEach(scene => scene.classList.toggle('is-active', scene.dataset.tool === toolKey))
    links.forEach(link => link.classList.toggle('is-hovered', link.dataset.tool === toolKey))
    ring.style.transform = `rotate(${info.angle}deg)`
    tag.textContent = info.tag
    title.textContent = info.title
    spec.textContent = info.spec
    alignRay(sourceEl, info.rayY)
  }

  links.forEach(link => {
    link.addEventListener('pointerenter', () => activate(link.dataset.tool, link))
    link.addEventListener('focus', () => activate(link.dataset.tool, link))
  })

  let glowRaf = false
  let lastMove = null
  const splitWrap = section.querySelector('.split-tools') || section
  splitWrap.addEventListener('pointermove', event => {
    if (reducedMotion.matches || event.pointerType === 'touch') return
    lastMove = event
    if (glowRaf || typeof requestAnimationFrame !== 'function') return
    glowRaf = true
    requestAnimationFrame(() => {
      glowRaf = false
      if (!lastMove) return
      const rect = card.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const x = Math.max(12, Math.min(88, ((lastMove.clientX - rect.left) / rect.width) * 100))
      const y = Math.max(12, Math.min(88, ((lastMove.clientY - rect.top) / rect.height) * 100))
      card.style.setProperty('--glow-x', x.toFixed(1) + '%')
      card.style.setProperty('--glow-y', y.toFixed(1) + '%')
    })
  }, { passive: true })
  splitWrap.addEventListener('pointerleave', () => {
    card.style.setProperty('--glow-x', '50%')
    card.style.setProperty('--glow-y', '44%')
  })
  window.addEventListener('resize', () => alignRay(activeEl, meta[activeKey].rayY))
  activate('proxy_pool', links[0])
}

function setupDownloads() {
  const files = Array.from(document.querySelectorAll('.table-row a'))
  const checksum = document.querySelector('#hashes')
  const selector = document.querySelector('#file')
  const command = document.querySelector('#command')
  const status = document.querySelector('.verify [role="status"]')
  const copy = document.querySelector('#copy-command')
  const release = document.querySelector('.release')
  const repository = 'https://github.com/shiranzby/Prismline/releases'
  const fallback = release.querySelector('[data-version]').textContent
  let statusTimer = null

  function setStatus(text) {
    if (statusTimer) { clearTimeout(statusTimer); statusTimer = null }
    status.textContent = text
    if (text) {
      statusTimer = setTimeout(() => {
        status.textContent = ''
        statusTimer = null
      }, 2600)
    }
  }

  function showCommand() {
    command.textContent = 'Get-FileHash -Algorithm SHA256 .\\' + selector.value
    setStatus('')
  }

  function listFiles() {
    const index = selector.selectedIndex
    selector.replaceChildren(...files.map(link => new Option(link.pathname.split('/').pop())))
    selector.selectedIndex = Math.max(index, 0)
    selector._syncCselect?.()
    showCommand()
  }

  files.forEach((link, index) => {
    link.addEventListener('click', () => {
      selector.selectedIndex = index
      selector._syncCselect?.()
      showCommand()
    })
  })
  listFiles()
  enhanceSelect(selector, { wide: true })
  const labelWrap = selector.closest('.verify-select-label')
  if (labelWrap) labelWrap.hidden = false
  selector.addEventListener('change', showCommand)
  copy.hidden = false
  copy.addEventListener('click', async () => {
    const text = command.textContent
    try {
      await navigator.clipboard.writeText(text)
      if (command.textContent === text) setStatus('已复制校验命令')
    } catch {
      setStatus('请选中上方命令手动复制')
    }
  })

  async function refresh() {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 4500)
    try {
      const response = await fetch('https://api.github.com/repos/shiranzby/Prismline/releases/latest', {
        signal: controller.signal, credentials: 'omit'
      })
      if (!response.ok) return
      const { tag_name: tag, assets } = await response.json()
      if (typeof tag !== 'string' || tag === fallback || !/^v\d+\.\d+\.\d+$/.test(tag) || !Array.isArray(assets)) return
      const targets = [...files, checksum]
      const names = targets.map(link => link.pathname.split('/').pop().replace(fallback.slice(1), tag.slice(1)))
      if (!names.every(name => assets.some(asset => asset.name === name))) return
      if (document.querySelector('.packages:focus-within')) return
      targets.forEach((link, index) => {
        link.href = repository + '/download/' + tag + '/' + names[index]
      })
      release.href = repository + '/tag/' + tag
      document.querySelectorAll('[data-version]').forEach(node => { node.textContent = tag })
      listFiles()
    } catch {
      // Offline and rate-limited visitors keep complete bundled release links.
    } finally {
      clearTimeout(timer)
    }
  }
  refresh()
}

function setupFaq() {
  const filters = document.querySelector('.faq-filters')
  if (filters) filters.hidden = false
  const buttons = Array.from(document.querySelectorAll('[data-faq-cat]'))
  const items = Array.from(document.querySelectorAll('.faq-scroll details[itemprop="mainEntity"]'))
  buttons.forEach(btn => {
    btn.addEventListener('click', () => {
      const cat = btn.dataset.faqCat
      buttons.forEach(b => {
        const active = b === btn
        b.classList.toggle('is-active', active)
        b.setAttribute('aria-pressed', String(active))
      })
      items.forEach(item => {
        item.hidden = cat !== 'all' && item.dataset.cat !== cat
      })
    })
  })

  // Smooth FAQ accordion expand / collapse animation
  items.forEach(detail => {
    const summary = detail.querySelector('summary')
    const body = detail.querySelector(':scope > div')
    if (!summary || !body) return
    let activeAnim = null
    summary.addEventListener('click', event => {
      if (reducedMotion.matches || typeof body.animate !== 'function') return
      event.preventDefault()
      if (activeAnim) { activeAnim.cancel(); activeAnim = null }
      if (detail.open && !detail.classList.contains('is-closing')) {
        detail.classList.add('is-closing')
        const startH = body.scrollHeight
        body.style.overflow = 'hidden'
        activeAnim = body.animate(
          [
            { height: startH + 'px', opacity: 1 },
            { height: '0px', opacity: 0 }
          ],
          { duration: 220, easing: 'cubic-bezier(.32, .72, 0, 1)' }
        )
        activeAnim.onfinish = () => {
          detail.open = false
          detail.classList.remove('is-closing')
          body.style.overflow = ''
          activeAnim = null
        }
        activeAnim.oncancel = () => {
          detail.classList.remove('is-closing')
          body.style.overflow = ''
        }
      } else {
        detail.classList.remove('is-closing')
        detail.open = true
        const targetH = body.scrollHeight
        body.style.overflow = 'hidden'
        activeAnim = body.animate(
          [
            { height: '0px', opacity: 0 },
            { height: targetH + 'px', opacity: 1 }
          ],
          { duration: 260, easing: 'cubic-bezier(.22, 1, .36, 1)' }
        )
        activeAnim.onfinish = () => {
          body.style.overflow = ''
          activeAnim = null
        }
        activeAnim.oncancel = () => {
          body.style.overflow = ''
        }
      }
    })
  })
}

function setupNewPages() {
  // 1. Diagnostics page: switch exit node + recheck baseline
  const diagData = {
    sg: {
      flag: '#flag-sg',
      ip: '203.0.113.42',
      asn: 'AS64500 · Example Edge Network',
      score: 86,
      hopName: '目标节点（新加坡专线 01）',
      hopLat: '68 ms',
      matrix: {
        chatgpt: ['82 ms', '可访问', ''],
        claude: ['91 ms', '可访问', ''],
        gemini: ['72 ms', '可访问', ''],
        github: ['64 ms', '可访问', ''],
        cf: ['68 ms', 'HTTP/3', 'warn']
      }
    },
    us: {
      flag: '#flag-us',
      ip: '198.51.100.88',
      asn: 'AS64501 · Demo Fiber Residential',
      score: 92,
      hopName: '目标节点（西雅图住宅 02）',
      hopLat: '162 ms',
      matrix: {
        chatgpt: ['164 ms', '可访问', ''],
        claude: ['178 ms', '可访问', ''],
        gemini: ['156 ms', '可访问', ''],
        github: ['148 ms', '可访问', ''],
        cf: ['162 ms', 'HTTP/3', 'warn']
      }
    },
    hk: {
      flag: '#flag-hk',
      ip: '192.0.2.55',
      asn: 'AS64502 · Demo APAC Telecom',
      score: 74,
      hopName: '目标节点（中国香港 BGP 01）',
      hopLat: '42 ms',
      matrix: {
        chatgpt: ['--', '区域受限', 'limited'],
        claude: ['--', '区域受限', 'limited'],
        gemini: ['48 ms', '可访问', ''],
        github: ['44 ms', '可访问', ''],
        cf: ['42 ms', 'HTTP/3', 'warn']
      }
    }
  }
  const diagExitFlag = document.querySelector('#diag-exit-flag')
  const diagExitIp = document.querySelector('#diag-exit-ip')
  const diagExitAsn = document.querySelector('#diag-exit-asn')
  const diagExitBar = document.querySelector('#diag-exit-bar')
  const diagExitScore = document.querySelector('#diag-exit-score')
  const diagHopName = document.querySelector('#diag-hop4-name')
  const diagHopIp = document.querySelector('#diag-hop4-ip')
  const diagHopLat = document.querySelector('#diag-hop4-lat')
  const diagRows = Array.from(document.querySelectorAll('#diag-ai-matrix .ai-row'))
  const diagRecheck = document.querySelector('#sim-diag-recheck')
  const diagSummary = document.querySelector('#diag-check-summary')
  let diagTimer = null

  document.querySelectorAll('[data-diag-node]').forEach(btn => {
    btn.addEventListener('click', () => {
      const info = diagData[btn.dataset.diagNode]
      if (!info) return
      document.querySelectorAll('[data-diag-node]').forEach(b => {
        const active = b === btn
        b.classList.toggle('is-active', active)
        b.setAttribute('aria-pressed', String(active))
      })
      diagExitFlag.setAttribute('href', info.flag)
      diagExitIp.textContent = info.ip
      diagExitAsn.textContent = info.asn
      diagExitBar.style.width = info.score + '%'
      diagExitScore.textContent = info.score + '/100'
      diagHopName.textContent = info.hopName
      diagHopIp.textContent = info.ip + ' · ' + info.asn.split(' · ')[0]
      diagHopLat.textContent = info.hopLat
      diagRows.forEach(row => {
        const entry = info.matrix[row.dataset.svc]
        if (!entry) return
        const rowFlag = row.querySelector('.flag-icon use')
        if (rowFlag) rowFlag.setAttribute('href', info.flag)
        row.querySelector('.ai-lat').textContent = entry[0]
        const badge = row.querySelector('.ai-status')
        badge.textContent = entry[1]
        badge.className = 'ai-status' + (entry[2] ? ' ' + entry[2] : '')
      })
    })
  })
  diagRecheck?.addEventListener('click', () => {
    if (diagTimer) return
    diagRecheck.disabled = true
    diagRecheck.textContent = '体检中...'
    diagSummary.textContent = '正在核验 L1–L5...'
    diagTimer = setTimeout(() => {
      diagRecheck.disabled = false
      diagRecheck.textContent = '重新体检'
      diagSummary.textContent = '6 / 6 通过 · 刚完成'
      diagTimer = null
    }, 320)
  })

  // 2. Sandbox page: switch rule matching simulation cases
  const sandboxCases = {
    ai: {
      icon: '#app-chatgpt',
      proc: 'ChatGPT.exe',
      host: 'api.openai.com:443',
      hit: 0,
      rules: [
        ['PROCESS-NAME,ChatGPT.exe', '命中前置覆写规则 · 优先于域名与 IP 规则'],
        ['DOMAIN-SUFFIX,openai.com', '已被上层进程规则截获 · 不再继续匹配'],
        ['GEOIP,CN,DIRECT', '兜底分流规则 · 仅未命中请求到达']
      ],
      result: 'AI 专用 · HK-Entry -> US-Exit'
    },
    steam: {
      icon: '#app-steam',
      proc: 'steam.exe',
      host: 'cdn.steamstatic.com:443',
      hit: 0,
      rules: [
        ['PROCESS-NAME,steam.exe', '命中前置直连覆写 · 下载流量不经代理'],
        ['DOMAIN-SUFFIX,steamstatic.com', '已被上层进程规则截获 · 不再继续匹配'],
        ['MATCH,PROXY', '兜底规则 · 仅未命中请求到达']
      ],
      result: 'DIRECT · 本地宽带直出'
    },
    github: {
      icon: '#app-github-card',
      proc: 'chrome.exe',
      host: 'docs.github.com:443',
      hit: 1,
      rules: [
        ['PROCESS-NAME,ChatGPT.exe', '进程名不匹配 · 继续向下检测'],
        ['DOMAIN-SUFFIX,github.com', '命中域名规则 · 自动分发至代理节点'],
        ['GEOIP,CN,DIRECT', '已被域名规则截获 · 不再继续匹配']
      ],
      result: 'PROXY · 新加坡专线 01'
    }
  }
  const sbIcon = document.querySelector('#sandbox-req-icon')
  const sbProc = document.querySelector('#sandbox-req-proc')
  const sbHost = document.querySelector('#sandbox-req-host')
  const sbResult = document.querySelector('#sandbox-result')
  const sbSteps = Array.from(document.querySelectorAll('#sandbox-funnel .funnel-step'))

  document.querySelectorAll('[data-sandbox-case]').forEach(btn => {
    btn.addEventListener('click', () => {
      const info = sandboxCases[btn.dataset.sandboxCase]
      if (!info) return
      document.querySelectorAll('[data-sandbox-case]').forEach(b => {
        const active = b === btn
        b.classList.toggle('is-active', active)
        b.setAttribute('aria-pressed', String(active))
      })
      sbIcon.setAttribute('href', info.icon)
      sbProc.textContent = info.proc
      sbHost.textContent = info.host
      sbResult.textContent = info.result
      sbSteps.forEach((step, idx) => {
        const isHit = idx === info.hit
        step.classList.toggle('is-hit', isHit)
        step.classList.toggle('is-skip', !isHit)
        step.querySelector('strong').textContent = info.rules[idx][0]
        step.querySelector('small').textContent = info.rules[idx][1]
        const tag = step.querySelector('span')
        tag.textContent = isHit ? '已命中' : '跳过'
        tag.className = isHit ? 'pill-tag' : 'p-mono'
      })
    })
  })

  // 3. Desktop native page: dual-mode lite switch, command palette, tray EasyTier toggle
  const hudNodes = [
    { flag: '#flag-sg', label: '新加坡专线 01', lat: 68, up: '1.2 MB/s', down: '8.6 MB/s' },
    { flag: '#flag-hk', label: '中国香港 BGP 01', lat: 42, up: '1.8 MB/s', down: '12.4 MB/s' },
    { flag: '#flag-us', label: '西雅图住宅 02', lat: 162, up: '0.9 MB/s', down: '6.2 MB/s' }
  ]
  let hudNodeIdx = 0
  let isLiteMode = false
  let isTunOn = false
  let isEtOn = true
  const modePill = document.querySelector('#desktop-mode-pill')
  const memFull = document.querySelector('#mem-row-full')
  const memLite = document.querySelector('#mem-row-lite')
  const trayLiteBtn = document.querySelector('#tray-lite-btn')
  const trayLiteState = document.querySelector('#tray-lite-state')
  const cmdLiteState = document.querySelector('#cmd-lite-state')
  const trayEtBtn = document.querySelector('#tray-et-btn')
  const trayEtState = document.querySelector('#tray-et-state')
  const cmdTunState = document.querySelector('#cmd-tun-state')
  const hudFlag = document.querySelector('#hud-flag')
  const hudUp = document.querySelector('#hud-up')
  const hudDown = document.querySelector('#hud-down')
  const hudLat = document.querySelector('#hud-lat')
  const cmdNodeFlag = document.querySelector('#cmd-node-flag')
  const cmdNodeLabel = document.querySelector('#cmd-node-label')
  const cmdNodeLat = document.querySelector('#cmd-node-lat')

  function syncDesktopMode(lite) {
    isLiteMode = lite
    document.querySelectorAll('[data-desktop-mode]').forEach(btn => {
      const active = (btn.dataset.desktopMode === 'lite') === lite
      btn.classList.toggle('is-active', active)
      btn.setAttribute('aria-pressed', String(active))
    })
    memFull.classList.toggle('is-active', !lite)
    memLite.classList.toggle('is-active', lite)
    modePill.textContent = lite ? '当前：轻量常驻（已释放界面）' : '当前：常规工作台'
    trayLiteBtn.setAttribute('aria-pressed', String(lite))
    trayLiteState.textContent = lite ? '已开启' : '推荐'
    cmdLiteState.textContent = lite ? '当前模式' : '托盘保活'
  }
  function syncHudNode() {
    const n = hudNodes[hudNodeIdx]
    hudFlag.setAttribute('href', n.flag)
    hudUp.textContent = '↑ ' + n.up
    hudDown.textContent = '↓ ' + n.down
    hudLat.textContent = n.lat + ' ms'
    cmdNodeFlag.setAttribute('href', n.flag)
    cmdNodeLabel.textContent = '切换节点 · ' + n.label
    cmdNodeLat.textContent = n.lat + ' ms'
  }
  document.querySelectorAll('[data-desktop-mode]').forEach(btn => {
    btn.addEventListener('click', () => syncDesktopMode(btn.dataset.desktopMode === 'lite'))
  })
  trayLiteBtn?.addEventListener('click', () => syncDesktopMode(!isLiteMode))
  trayEtBtn?.addEventListener('click', () => {
    isEtOn = !isEtOn
    trayEtBtn.setAttribute('aria-pressed', String(isEtOn))
    trayEtState.textContent = isEtOn ? '已开启' : '已停用'
  })
  document.querySelectorAll('[data-cmd-action]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-cmd-action]').forEach(b => b.classList.toggle('active', b === btn))
      const action = btn.dataset.cmdAction
      if (action === 'switch-node') {
        hudNodeIdx = (hudNodeIdx + 1) % hudNodes.length
        syncHudNode()
      } else if (action === 'toggle-tun') {
        isTunOn = !isTunOn
        cmdTunState.textContent = isTunOn ? 'TUN 已启用' : 'RuleInject'
      } else if (action === 'enter-lite') {
        syncDesktopMode(!isLiteMode)
      } else if (action === 'retest') {
        hudNodes[hudNodeIdx].lat = Math.max(32, hudNodes[hudNodeIdx].lat + (((Date.now() % 9) - 4)))
        syncHudNode()
      }
    })
  })

  // 4. Security architecture page: mirror strategy transparency switcher
  const mirrorNotes = {
    auto: '默认 auto 依次尝试可用本地代理、第三方 HTTPS 镜像（ghfast.top、gh-proxy.com、mirror.ghproxy.com、ghproxy.net）与直连。',
    direct: 'direct 强制直连 GitHub 官方源站，完全不经过任何第三方加速镜像；仍执行 128 MiB 上限与 SHA256 校验。',
    proxy_only: 'proxy_only 优先经本地代理拉取官方 GitHub 源站；若本地代理不可用，当前实现会回退到直连下载。'
  }
  const mirrorDetail = document.querySelector('#sec-mirror-detail')
  document.querySelectorAll('[data-mirror-policy]').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.mirrorPolicy
      document.querySelectorAll('[data-mirror-policy]').forEach(b => {
        const active = b === btn
        b.classList.toggle('is-active', active)
        b.setAttribute('aria-pressed', String(active))
      })
      if (mirrorDetail && mirrorNotes[key]) mirrorDetail.textContent = mirrorNotes[key]
    })
  })
}

function setupCustomizationPage() {
  const canvas = document.querySelector('#cust-canvas')
  const grid = document.querySelector('#cust-grid')
  const presetLabel = document.querySelector('#cust-preset-label')
  const visibleCount = document.querySelector('#cust-visible-count')
  const hiddenBar = document.querySelector('#cust-hidden-bar')
  const emptyMsg = document.querySelector('#cust-empty')
  const resetBtn = document.querySelector('#cust-reset')
  if (!canvas || !grid) return

  const presetNames = {
    prism: '液态蓝晶',
    glass: '通透毛玻璃',
    classic: '经典纯净',
    compact: '极简紧凑'
  }
  const widgetNames = {
    traffic: '吞吐波形',
    purity: '出口纯净度',
    nodes: '快速节点',
    ai: 'AI 可达性'
  }
  const defaultOrder = ['traffic', 'purity', 'nodes', 'ai']
  const widgetMap = new Map(
    Array.from(grid.querySelectorAll('.cust-widget')).map(el => [el.dataset.widgetId, el])
  )
  let order = [...defaultOrder]
  let hidden = new Set()
  let draggingId = null

  function syncCanvas() {
    order.forEach(id => {
      const el = widgetMap.get(id)
      if (!el) return
      el.hidden = hidden.has(id)
      grid.append(el)
    })
    document.querySelectorAll('[data-cust-toggle]').forEach(btn => {
      const on = !hidden.has(btn.dataset.custToggle)
      btn.classList.toggle('is-on', on)
      btn.setAttribute('aria-pressed', String(on))
    })
    const shown = order.length - hidden.size
    visibleCount.textContent = `显示 ${shown} / ${order.length} 模块`
    emptyMsg.hidden = shown > 0
    if (hidden.size === 0) {
      hiddenBar.hidden = true
      hiddenBar.replaceChildren()
    } else {
      hiddenBar.hidden = false
      const label = document.createElement('span')
      label.textContent = '已隐藏（点击恢复）：'
      const pills = Array.from(hidden).map(id => {
        const b = document.createElement('button')
        b.type = 'button'
        b.className = 'cust-restore-btn'
        b.dataset.restoreWidget = id
        b.textContent = '+ ' + widgetNames[id]
        b.addEventListener('click', () => {
          hidden.delete(id)
          syncCanvas()
        })
        return b
      })
      hiddenBar.replaceChildren(label, ...pills)
    }
  }

  function moveWidget(id, delta) {
    const idx = order.indexOf(id)
    const next = idx + delta
    if (idx < 0 || next < 0 || next >= order.length) return
    const copy = [...order]
    const [item] = copy.splice(idx, 1)
    copy.splice(next, 0, item)
    order = copy
    syncCanvas()
  }

  document.querySelectorAll('[data-cust-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.custPreset
      canvas.dataset.custTheme = key
      presetLabel.textContent = presetNames[key] || key
      document.querySelectorAll('[data-cust-preset]').forEach(b => {
        const active = b === btn
        b.classList.toggle('is-active', active)
        b.setAttribute('aria-pressed', String(active))
      })
    })
  })
  document.querySelectorAll('[data-cust-cols]').forEach(btn => {
    btn.addEventListener('click', () => {
      canvas.dataset.cols = btn.dataset.custCols
      document.querySelectorAll('[data-cust-cols]').forEach(b => {
        const active = b === btn
        b.classList.toggle('is-active', active)
        b.setAttribute('aria-pressed', String(active))
      })
    })
  })
  document.querySelectorAll('[data-cust-toggle]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.custToggle
      if (hidden.has(id)) hidden.delete(id)
      else hidden.add(id)
      syncCanvas()
    })
  })
  document.querySelectorAll('[data-cust-field]').forEach(btn => {
    btn.addEventListener('click', () => {
      const field = btn.dataset.custField
      const attr = field === 'latency' ? 'showLatency' : 'showAsn'
      const next = canvas.dataset[attr] !== 'true'
      canvas.dataset[attr] = String(next)
      btn.classList.toggle('is-active', next)
      btn.setAttribute('aria-pressed', String(next))
    })
  })
  grid.querySelectorAll('[data-hide-widget]').forEach(btn => {
    btn.addEventListener('click', () => {
      hidden.add(btn.dataset.hideWidget)
      syncCanvas()
    })
  })
  grid.querySelectorAll('.cust-widget').forEach(el => {
    const id = el.dataset.widgetId
    el.querySelector('[data-move="prev"]')?.addEventListener('click', () => moveWidget(id, -1))
    el.querySelector('[data-move="next"]')?.addEventListener('click', () => moveWidget(id, 1))
    el.addEventListener('dragstart', event => {
      draggingId = id
      el.classList.add('is-dragging')
      event.dataTransfer?.setData('text/plain', id)
    })
    el.addEventListener('dragend', () => {
      draggingId = null
      el.classList.remove('is-dragging')
      grid.querySelectorAll('.is-drop-target').forEach(n => n.classList.remove('is-drop-target'))
    })
    el.addEventListener('dragover', event => {
      event.preventDefault()
      if (draggingId && draggingId !== id) el.classList.add('is-drop-target')
    })
    el.addEventListener('dragleave', () => el.classList.remove('is-drop-target'))
    el.addEventListener('drop', event => {
      event.preventDefault()
      el.classList.remove('is-drop-target')
      const sourceId = draggingId || event.dataTransfer?.getData('text/plain')
      if (!sourceId || sourceId === id) return
      const fromIdx = order.indexOf(sourceId)
      const toIdx = order.indexOf(id)
      if (fromIdx < 0 || toIdx < 0) return
      const copy = [...order]
      const [moved] = copy.splice(fromIdx, 1)
      copy.splice(toIdx, 0, moved)
      order = copy
      syncCanvas()
    })
  })
  resetBtn?.addEventListener('click', () => {
    order = [...defaultOrder]
    hidden.clear()
    canvas.dataset.custTheme = 'prism'
    canvas.dataset.cols = '2'
    canvas.dataset.showLatency = 'true'
    canvas.dataset.showAsn = 'true'
    presetLabel.textContent = presetNames.prism
    document.querySelectorAll('[data-cust-preset]').forEach(b => {
      const active = b.dataset.custPreset === 'prism'
      b.classList.toggle('is-active', active)
      b.setAttribute('aria-pressed', String(active))
    })
    document.querySelectorAll('[data-cust-cols]').forEach(b => {
      const active = b.dataset.custCols === '2'
      b.classList.toggle('is-active', active)
      b.setAttribute('aria-pressed', String(active))
    })
    document.querySelectorAll('[data-cust-field]').forEach(b => {
      b.classList.add('is-active')
      b.setAttribute('aria-pressed', 'true')
    })
    syncCanvas()
  })
  syncCanvas()
}

setupTheme()
setupLiquidGlass()
setupPageDeck()
setupGallery()
setupInteractiveConsole()
setupNewPages()
setupCustomizationPage()
setupToolOptics()
setupDownloads()
setupFaq()
setupSpectrum()
