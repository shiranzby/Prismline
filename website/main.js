'use strict'

const root = document.documentElement
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

function setupTheme() {
  const button = document.querySelector('#theme')
  const sources = document.querySelectorAll('picture source')

  function applyTheme(theme) {
    const dark = theme === 'dark'
    root.dataset.theme = theme
    button.setAttribute('aria-label', dark ? '切换浅色主题' : '切换深色主题')
    for (const source of sources) {
      source.media = dark ? 'all' : 'not all'
      const screen = source.closest('.screen')
      if (screen) screen.href = dark ? source.srcset : source.nextElementSibling.src
    }
  }

  applyTheme(root.dataset.theme)
  window.addEventListener('pageshow', () => {
    try {
      const stored = localStorage.getItem('prismline-theme')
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

// Optical diagram in one 1440 × 440 space. The beam crosses the full depth of the crystal.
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
  // Intersect the left edge of #facet and the outer edge of #side at the beam heights.
  const entry = [700 - 190 * (218 - 40) / 314, 218]
  const exit = [748 + 182 * (208 - 51) / 278, 208]
  const svgNS = 'http://www.w3.org/2000/svg'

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

  const compact = matchMedia('(max-width: 760px)')
  const canvas = stage.querySelector('canvas')
  const context = window.CanvasRenderingContext2D && canvas.getContext('2d')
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

  // The straight fan and the first Bézier handle share a tangent at the prism edge.
  const bands = [
    { hue: 354, turn: 48, rise: -46, control: 205, end: -8, spread: -237, speed: 1.45 },
    { hue: 152, turn: 54, rise: 1, control: 128, end: 248, spread: 205, speed: 1.12 },
    { hue: 218, turn: 66, rise: 46, control: 397, end: 343, spread: -214, speed: 1.67 }
  ]
  const bundles = bands.map((_, index) => {
    const group = shape(ribbons, 'g', { class: 'bundle route-' + index })
    const aura = shape(group, 'path', { class: 'aura' })
    const packet = shape(group, 'path', { class: 'packet', pathLength: 1 })
    if (!context) aura.classList.add('fallback')
    return { group, aura, packet, intensity: 1, target: 1 }
  })

  // Only the far end of each strand can move. SVG glows and canvas share the same spine.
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
      1480, tail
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
        const level = light ? 44 - 10 * shimmer : 60 + 26 * shimmer
        context.beginPath()
        context.moveTo(...exit)
        context.lineTo(fanX, fanY)
        context.bezierCurveTo(...points)
        context.globalAlpha = Math.min(1, bundle.intensity * (.36 + .54 * Math.cos(t * Math.PI)))
        context.strokeStyle = `hsl(${hue} 100% ${level}%)`
        context.lineWidth = (compact.matches ? 1.7 : .92) + shimmer * .65
        context.stroke()
        if (i % 9 === 3) {
          context.lineWidth = 2.2
          context.strokeStyle = light ? `hsl(${hue} 100% 26%)` : '#fff'
          // Paired pulses distinguish the two legs of a chain.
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
    if (frame) window.cancelAnimationFrame(frame)
    if (!running) {
      stopPackets()
      for (const bundle of bundles) bundle.intensity = bundle.target
      drawSpectrum()
    }
    if (running && context) {
      lastTime = performance.now()
      frame = window.requestAnimationFrame(tick)
    }
  }

  const sockets = selectors.map((_, index) => ({ x: 342, y: 218 + (index - 1) * 88, radius: 34 }))
  const inputs = selectors.map((select, index) => {
    select.disabled = false
    const group = shape(feeds, 'g', {})
    shape(group, 'path', { stroke: 'currentColor', 'stroke-width': 2, opacity: .84 })
    shape(group, 'path', { class: 'pulse', pathLength: 1 })
    shape(group, 'path', { class: 'packet', pathLength: 1 })
    const { x, y, radius } = sockets[index]
    const anchor = shape(group, 'g', {
      class: 'socket',
      transform: `translate(${x} ${y})`
    })
    shape(anchor, 'circle', { r: radius, stroke: 'currentColor' })
    shape(anchor, 'use', {
      href: select.parentElement.querySelector('use').getAttribute('href'),
      x: -22, y: -22, width: 44, height: 44
    })
    return group
  })

  const patch = stage.querySelector('.patch')
  patch.hidden = false
  surface.querySelector('#static-light').remove()

  // Map the actual socket positions back into the SVG, including after a breakpoint change.
  function alignFeeds() {
    if (context) {
      const scale = surface.getBoundingClientRect().width / 1440
      const density = Math.min(2, scale * window.devicePixelRatio)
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
        const rect = selectors[index].parentElement.getBoundingClientRect()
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
  if (window.IntersectionObserver) {
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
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
      selectors[index].parentElement.dataset.route = route
      inputs[index].setAttribute('class', 'route-' + route)
      inputs[index].classList.toggle('lit', active === index)
      selectors[index].parentElement.classList.toggle('lit', active === index)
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
    demo.querySelector('span').textContent = route === 2 ? '体验链式代理' : '体验应用分流'
    outlet.hidden = active === undefined
    reset.disabled = modes.every((mode, i) => i === mode)
    if (active === undefined) {
      log.textContent = '切换出口，查看模拟路径'
    } else {
      const name = selectors[active].previousElementSibling.textContent
      log.textContent = name + ' → ' + legend[route]
      outlet.dataset.route = route
      outlet.textContent = route === 2 ? '链式 · 入口 → 落地' : legend[route]
    }
    drawSpectrum()
    illuminate(active, route)
  }

  selectors.forEach((select, index) => {
    select.addEventListener('change', () => render(index))
  })
  reset.hidden = false
  reset.addEventListener('click', () => {
    selectors.forEach((select, i) => { select.selectedIndex = i })
    selectors[0].focus()
    render()
  })
  render()
}

function setupNavigation() {
  const menu = document.querySelector('#menu')
  const nav = document.querySelector('#navigation')
  const links = Array.from(nav.querySelectorAll('a'))
  const sections = links.map(link => document.querySelector(link.hash))
  const header = document.querySelector('header')
  const mobile = matchMedia('(max-width: 760px)')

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
    if (menu.getAttribute('aria-expanded') === 'true' && !menu.contains(event.target)) closeMenu()
  })
  header.addEventListener('focusout', event => {
    if (!header.contains(event.relatedTarget)) closeMenu()
  })

  let current
  function highlight() {
    const marker = Math.round(header.offsetHeight + window.innerHeight * .2) + 1
    const index = sections.findLastIndex(section => section.getBoundingClientRect().top <= marker)
    const target = links[Math.max(0, index)]
    if (current === target) return
    for (const link of links) link.removeAttribute('aria-current')
    target.setAttribute('aria-current', 'location')
    current = target
  }
  let observer
  function watchSections() {
    if (window.IntersectionObserver) {
      observer?.disconnect()
      const top = Math.round(header.offsetHeight + window.innerHeight * .2)
      const bottom = Math.max(0, window.innerHeight - top - 2)
      observer = new IntersectionObserver(highlight, { rootMargin: '-' + top + 'px 0px -' + bottom + 'px 0px' })
      for (const section of sections) observer.observe(section)
    }
    highlight()
  }
  if (!window.IntersectionObserver) window.addEventListener('scroll', highlight, { passive: true })
  window.addEventListener('resize', watchSections)
  watchSections()
}

function setupGallery() {
  const list = document.querySelector('.switches')
  const tabs = Array.from(list.querySelectorAll('a'))
  const panels = tabs.map(tab => document.querySelector(tab.hash))
  const viewer = document.querySelector('#viewer')
  const large = viewer.querySelector('img')
  const title = viewer.querySelector('strong')
  let selected = 0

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
    select(index)
    const shot = panels[selected].querySelector('img')
    title.textContent = tabs[selected].querySelector('strong').textContent
    large.src = shot.closest('.screen').href
    large.alt = shot.alt
    large.parentElement.scrollTo(0, 0)
    if (!viewer.open) viewer.showModal()
  }

  const vertical = matchMedia('(min-width: 1051px)')
  const compact = matchMedia('(max-width: 760px)')
  function orientation() {
    list.setAttribute('aria-orientation', vertical.matches ? 'vertical' : 'horizontal')
  }
  list.setAttribute('role', 'tablist')
  vertical.addEventListener('change', orientation)
  orientation()
  tabs.forEach((tab, index) => {
    const panel = panels[index]
    const link = panel.querySelector('.screen')
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-controls', panel.id)
    panel.setAttribute('role', 'tabpanel')
    panel.setAttribute('aria-labelledby', tab.id)
    tab.addEventListener('click', event => {
      event.preventDefault()
      if (index === selected) return
      const direction = Math.sign(index - selected)
      select(index)
      if (!reducedMotion.matches && link.animate) {
        link.animate([
          { opacity: .48, transform: `perspective(1100px) translateX(${direction * 22}px) rotateY(${direction * 5}deg) scale(.975)` },
          { opacity: 1, transform: 'none' }
        ], { duration: 420, easing: 'cubic-bezier(.2,.7,.25,1)' })
      }
    })
    tab.addEventListener('keydown', event => {
      if (event.key === ' ') {
        event.preventDefault()
        tab.click()
        return
      }
      const step = compact.matches ? 2 : 1
      const target = {
        ArrowUp: (index + tabs.length - step) % tabs.length,
        ArrowDown: (index + step) % tabs.length,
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
    if (event.key === 'ArrowLeft') preview(selected - 1)
    if (event.key === 'ArrowRight') preview(selected + 1)
    if (event.key === 'Home') preview(0)
    if (event.key === 'End') preview(tabs.length - 1)
  })
  viewer.addEventListener('click', event => {
    if (event.target === viewer) viewer.close()
  })
  viewer.addEventListener('close', () => panels[selected].querySelector('.screen').focus({ preventScroll: true }))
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

  function showCommand() {
    command.textContent = 'Get-FileHash -Algorithm SHA256 .\\' + selector.value
    status.textContent = ''
  }

  function listFiles() {
    const index = selector.selectedIndex
    selector.replaceChildren(...files.map(link => new Option(link.pathname.split('/').pop())))
    selector.selectedIndex = Math.max(index, 0)
    showCommand()
  }

  files.forEach((link, index) => {
    link.addEventListener('click', () => {
      selector.selectedIndex = index
      showCommand()
    })
  })
  listFiles()
  selector.parentElement.hidden = false
  selector.addEventListener('change', showCommand)
  copy.hidden = false
  copy.addEventListener('click', async () => {
    const text = command.textContent
    try {
      await navigator.clipboard.writeText(text)
      if (command.textContent === text) status.textContent = '已复制命令'
    } catch {
      status.textContent = '请选中上方命令手动复制'
    }
  })

  // Keep the bundled release usable as a complete set on slow or incomplete API responses.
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
      if (selector.closest('details').open || document.querySelector('.packages:focus-within')) return
      targets.forEach((link, index) => {
        link.href = repository + '/download/' + tag + '/' + names[index]
      })
      release.href = repository + '/tag/' + tag
      document.querySelectorAll('[data-version]').forEach(node => { node.textContent = tag })
      listFiles()
    } catch {
      // Offline and rate-limited visitors can still use every static link.
    } finally {
      clearTimeout(timer)
    }
  }
  refresh()
}

setupTheme()
setupNavigation()
setupGallery()
setupDownloads()
setupSpectrum()
