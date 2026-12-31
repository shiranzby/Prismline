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

  // A straight fan clears the edge before the ribbons twist. Match the tangent at the join.
  const bands = [
    { hue: 327, turn: 60, rise: -44, control: 206, end: 8, spread: -214 },
    { hue: 157, turn: 49, rise: 1, control: 140, end: 250, spread: 212 },
    { hue: 218, turn: 63, rise: 46, control: 397, end: 328, spread: -210 }
  ]
  const bundles = bands.map(({ hue, turn, rise, control, end, spread }, index) => {
    const group = shape(ribbons, 'g', { class: 'bundle route-' + index })
    function ray(t) {
      const bend = t * spread
      const dy = rise + bend * .16
      const y = control + bend * .87 + Math.sin(t * Math.PI * 2) * 28
      const fan = [exit[0] + 92, exit[1] + dy]
      const tangent = [fan[0] + 115, fan[1] + dy * 1.25]
      const twist = [fan[0] + 203 + bend, y]
      const tail = [1480, end - bend * .87]
      return `M${exit} L${fan} C${tangent} ${twist} ${tail}`
    }
    shape(group, 'path', { d: ray(0), class: 'aura' })
    const count = 64
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1) - 0.5
      const color = hue + (t + 0.5) * turn
      shape(group, 'path', {
        d: ray(t),
        stroke: 'hsl(' + color + ' 100% ' + (i % 8 === 0 ? 83 : 63) + '%)',
        'stroke-width': i % 9 === 0 ? 1.5 : 0.85,
        opacity: 0.46 + 0.52 * Math.cos(t * Math.PI)
      })
    }
    shape(group, 'path', { d: ray(0), class: 'packet', pathLength: 1 })
    return group
  })

  const sockets = selectors.map((_, index) => ({ x: 342, y: 218 + (index - 1) * 88, radius: 34 }))
  const inputs = selectors.map((select, index) => {
    select.disabled = false
    const group = shape(feeds, 'g', {})
    shape(group, 'path', { stroke: 'currentColor', 'stroke-width': 2, opacity: .84 })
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

  const compact = matchMedia('(max-width: 760px)')
  const patch = stage.querySelector('.patch')
  patch.hidden = false
  surface.querySelector('#static-light').remove()

  // Map the actual socket positions back into the SVG, including after a breakpoint change.
  function alignFeeds() {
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
  reducedMotion.addEventListener('change', stopPackets)

  function illuminate(active, route) {
    stopPackets()
    if (reducedMotion.matches || !core.animate) return
    function send(path, delay, duration) {
      path.animate([{ strokeDashoffset: .08 }, { strokeDashoffset: -1 }], { duration, delay })
    }
    for (const [i, input] of inputs.entries()) {
      if (active === undefined || active === i) send(input.querySelector('.packet'), 0, 390)
    }
    send(core, 360, 330)
    for (const [i, bundle] of bundles.entries()) {
      if (route === undefined || route === i) send(bundle.querySelector('.packet'), 660, 750)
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
      bundle.classList.toggle('unused', !modes.includes(route))
      bundle.classList.toggle('lit', modes[active] === route)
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
      outlet.textContent = route === 2 ? '入口 → 落地' : legend[route]
    }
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
          { opacity: 0.6, transform: 'translateX(' + direction * 14 + 'px)' },
          { opacity: 1, transform: 'translateX(0)' }
        ], { duration: 270, easing: 'ease-out' })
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
