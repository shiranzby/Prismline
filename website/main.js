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

// The full stop is the source of the incident ray. Recalculate after font or layout changes.
function setupBeam() {
  const hero = document.querySelector('.hero')
  const dot = hero.querySelector('h1 span')
  const prism = hero.querySelector('.optics')
  const beam = hero.querySelector('.beam')

  function align() {
    const bounds = hero.getBoundingClientRect()
    const start = dot.getBoundingClientRect()
    const image = prism.getBoundingClientRect()
    const x = start.left + start.width / 2
    const y = start.top + start.height / 2
    const dx = image.left + image.width * 0.16 - x
    const rayHeight = root.dataset.theme === 'dark' ? 0.498 : 0.492
    const dy = image.top + image.height * rayHeight - y
    beam.style.setProperty('--origin-x', x - bounds.left + 'px')
    beam.style.setProperty('--origin-y', y - bounds.top - 1 + 'px')
    beam.style.setProperty('--distance', Math.hypot(dx, dy) + 'px')
    beam.style.setProperty('--angle', Math.atan2(dy, dx) + 'rad')
  }

  const observer = new ResizeObserver(align)
  observer.observe(hero)
  observer.observe(hero.querySelector('.intro'))
  observer.observe(dot)
  prism.querySelector('img').addEventListener('load', align)
  document.fonts?.ready?.then(align)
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
    const marker = header.offsetHeight + window.innerHeight * 0.2
    const index = sections.findLastIndex(section => section.getBoundingClientRect().top <= marker)
    const target = links[Math.max(0, index)]
    if (current === target) return
    for (const link of links) link.removeAttribute('aria-current')
    target.setAttribute('aria-current', 'location')
    current = target
  }
  window.addEventListener('scroll', highlight, { passive: true })
  window.addEventListener('resize', highlight)
  highlight()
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

  list.setAttribute('role', 'tablist')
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
      const target = {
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
setupBeam()
