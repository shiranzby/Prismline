import { useCallback, useEffect, useRef, useState } from 'react'
import { tokenizeSearchQuery } from '../services/globalSearchIndex'
import type { NavPage } from '../types/sparklex'

const HIGHLIGHT_NAME = 'prismline-search-match'

interface SearchFocusTarget {
  page: NavPage
  sectionId?: string
  query: string
  nonce: number
}

export interface TopbarPageSearchStats {
  matchCount: number
  totalUnits: number
  fieldHitCount: number
  activeMatchIndex: number
  jumpNext: () => void
  jumpPrev: () => void
}

function getCssHighlightRegistry(): {
  set: (key: string, val: unknown) => void
  delete: (key: string) => void
} | null {
  if (typeof globalThis === 'undefined') return null
  const cssObj = (globalThis as unknown as { CSS?: { highlights?: { set: (k: string, v: unknown) => void; delete: (k: string) => void } } }).CSS
  const HighlightCtor = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight
  if (!cssObj?.highlights || typeof HighlightCtor !== 'function') return null
  return cssObj.highlights
}

function clearCssHighlights(): void {
  const reg = getCssHighlightRegistry()
  if (!reg) return
  try {
    reg.delete(HIGHLIGHT_NAME)
  } catch {
    // ignore unsupported CSS Highlight cleanup errors
  }
}

function clearSearchDomMarkers(root: HTMLElement): void {
  root
    .querySelectorAll('[data-search-match], [data-search-field-hit], [data-search-focus-pulse]')
    .forEach((el) => {
      el.removeAttribute('data-search-match')
      el.removeAttribute('data-search-field-hit')
      el.removeAttribute('data-search-focus-pulse')
    })
}

function collectFilterUnits(root: HTMLElement): HTMLElement[] {
  const excluded = (el: HTMLElement) =>
    Boolean(
      el.closest('[data-testid="topbar-search-empty-banner"]') ||
        el.closest('[role="dialog"]') ||
        el.closest('[data-testid="topbar-search-popover"]') ||
        el.closest('[data-testid^="page-layout-bar-"]')
    )

  const sectionUnits = Array.from(
    root.querySelectorAll<HTMLElement>('[data-section-id], [data-testid^="widget-"]')
  ).filter((el) => !excluded(el))

  if (sectionUnits.length > 0) {
    // Keep only outermost units to avoid hiding/marking nested children twice
    const unitSet = new Set(sectionUnits)
    return sectionUnits.filter((el) => {
      let cur = el.parentElement
      while (cur && cur !== root) {
        if (unitSet.has(cur)) return false
        cur = cur.parentElement
      }
      return true
    })
  }

  const cards = Array.from(root.querySelectorAll<HTMLElement>('.sx-card')).filter(
    (el) => !excluded(el) && !el.parentElement?.closest('.sx-card')
  )
  return cards
}

function buildSearchableUnitText(el: HTMLElement): string {
  const parts: string[] = [el.textContent ?? '']
  const extraAttrs = ['data-search-keywords', 'aria-label', 'title', 'placeholder']
  for (const attr of extraAttrs) {
    const selfVal = el.getAttribute(attr)
    if (selfVal) parts.push(selfVal)
  }
  el.querySelectorAll<HTMLElement>('[aria-label], [title], [placeholder], [data-search-keywords]').forEach(
    (child) => {
      for (const attr of extraAttrs) {
        const val = child.getAttribute(attr)
        if (val) parts.push(val)
      }
    }
  )
  return parts.join(' ').toLowerCase()
}

function elementMatchesTokens(textLower: string, tokens: string[]): boolean {
  return tokens.every((tok) => textLower.includes(tok))
}

function markFieldHits(hitUnit: HTMLElement, tokens: string[]): number {
  const candidates = Array.from(
    hitUnit.querySelectorAll<HTMLElement>(
      '.sx-card-subtle, tr, li, [data-node-field], .flex.items-center.justify-between, .grid.items-center, .grid.items-start'
    )
  ).filter((el) => el !== hitUnit && !el.closest('[role="dialog"]'))

  const matched = candidates.filter((el) => {
    const txt = buildSearchableUnitText(el)
    return txt.length > 0 && elementMatchesTokens(txt, tokens)
  })
  // Prefer innermost matching rows so parent wrappers do not swallow visual highlight
  const matchedSet = new Set(matched)
  let count = 0
  for (const el of matched) {
    const hasInnerMatch = Array.from(el.querySelectorAll<HTMLElement>('*')).some((c) =>
      matchedSet.has(c)
    )
    if (!hasInnerMatch) {
      el.setAttribute('data-search-field-hit', 'true')
      count += 1
    }
  }
  return count
}

function applyCssHighlights(units: HTMLElement[], tokens: string[]): void {
  const reg = getCssHighlightRegistry()
  const HighlightCtor = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight
  if (!reg || typeof HighlightCtor !== 'function') return
  const ranges: Range[] = []
  const MAX_RANGES = 180
  for (const unit of units) {
    if (ranges.length >= MAX_RANGES) break
    const walker = document.createTreeWalker(unit, NodeFilter.SHOW_TEXT)
    let node: Node | null
    while ((node = walker.nextNode()) !== null && ranges.length < MAX_RANGES) {
      const parent = node.parentElement
      if (!parent) continue
      const tag = parent.tagName
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'SVG') continue
      const raw = node.nodeValue ?? ''
      if (!raw.trim()) continue
      const low = raw.toLowerCase()
      for (const tok of tokens) {
        let pos = 0
        while (ranges.length < MAX_RANGES) {
          const idx = low.indexOf(tok, pos)
          if (idx < 0) break
          try {
            const range = document.createRange()
            range.setStart(node, idx)
            range.setEnd(node, idx + tok.length)
            ranges.push(range)
          } catch {
            // ignore detached range edge cases
          }
          pos = idx + tok.length
        }
      }
    }
  }
  try {
    if (ranges.length > 0) {
      reg.set(HIGHLIGHT_NAME, new HighlightCtor(...ranges))
    } else {
      reg.delete(HIGHLIGHT_NAME)
    }
  } catch {
    // ignore unsupported highlight errors
  }
}

export function useTopbarPageSearch(
  container: HTMLElement | null,
  page: NavPage,
  query: string,
  focusTarget: SearchFocusTarget | null,
  onConsumeFocus?: () => void
): TopbarPageSearchStats {
  const [matchCount, setMatchCount] = useState(0)
  const [totalUnits, setTotalUnits] = useState(0)
  const [fieldHitCount, setFieldHitCount] = useState(0)
  const [activeMatchIndex, setActiveMatchIndex] = useState(0)
  const hitElementsRef = useRef<HTMLElement[]>([])
  const pulseTimerRef = useRef<number | null>(null)
  const lastFocusNonceRef = useRef<number | null>(null)

  const pulseElement = useCallback((el: HTMLElement) => {
    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current)
      pulseTimerRef.current = null
    }
    el.setAttribute('data-search-focus-pulse', 'true')
    el.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
    pulseTimerRef.current = window.setTimeout(() => {
      el.removeAttribute('data-search-focus-pulse')
      pulseTimerRef.current = null
    }, 1450)
  }, [])

  const applyFilter = useCallback(() => {
    if (!container) return
    const tokens = tokenizeSearchQuery(query)
    clearSearchDomMarkers(container)
    if (tokens.length === 0) {
      clearCssHighlights()
      hitElementsRef.current = []
      setMatchCount(0)
      setTotalUnits(0)
      setFieldHitCount(0)
      setActiveMatchIndex(0)
      return
    }

    const units = collectFilterUnits(container)
    const hitUnits: HTMLElement[] = []
    let fields = 0
    for (const unit of units) {
      const txt = buildSearchableUnitText(unit)
      if (elementMatchesTokens(txt, tokens)) {
        unit.setAttribute('data-search-match', 'hit')
        hitUnits.push(unit)
        fields += markFieldHits(unit, tokens)
      } else {
        unit.setAttribute('data-search-match', 'miss')
      }
    }
    applyCssHighlights(hitUnits, tokens)
    const fieldHits = hitUnits.flatMap((u) =>
      Array.from(u.querySelectorAll<HTMLElement>('[data-search-field-hit="true"]'))
    )
    hitElementsRef.current = fieldHits.length > 0 ? fieldHits : hitUnits
    setMatchCount(hitUnits.length)
    setTotalUnits(units.length)
    setFieldHitCount(fields)
    setActiveMatchIndex(0)
  }, [container, query])

  useEffect(() => {
    applyFilter()
    if (!container || typeof MutationObserver === 'undefined') return
    if (!query.trim()) return
    let timer: number | null = null
    const mo = new MutationObserver((records) => {
      const onlyOwnAttrs = records.every(
        (r) =>
          r.type === 'attributes' &&
          (r.attributeName === 'data-search-match' ||
            r.attributeName === 'data-search-field-hit' ||
            r.attributeName === 'data-search-focus-pulse')
      )
      if (onlyOwnAttrs) return
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        applyFilter()
      }, 90)
    })
    mo.observe(container, { childList: true, subtree: true })
    return () => {
      mo.disconnect()
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [applyFilter, container, page, query])

  useEffect(() => {
    if (!container || !focusTarget || focusTarget.page !== page) return
    if (lastFocusNonceRef.current === focusTarget.nonce) return
    lastFocusNonceRef.current = focusTarget.nonce
    const timer = window.setTimeout(() => {
      let targetEl: HTMLElement | null = null
      if (focusTarget.sectionId) {
        targetEl =
          container.querySelector<HTMLElement>(`[data-section-id="${focusTarget.sectionId}"]`) ??
          container.querySelector<HTMLElement>(`[data-testid="widget-${focusTarget.sectionId}"]`)
      }
      if (!targetEl && hitElementsRef.current.length > 0) {
        targetEl = hitElementsRef.current[0]
      }
      if (targetEl) {
        pulseElement(targetEl)
      }
      onConsumeFocus?.()
    }, 120)
    return () => window.clearTimeout(timer)
  }, [container, focusTarget, onConsumeFocus, page, pulseElement])

  useEffect(() => {
    return () => {
      clearCssHighlights()
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current)
      }
    }
  }, [])

  const jumpTo = useCallback(
    (delta: number) => {
      const list = hitElementsRef.current
      if (list.length === 0) return
      setActiveMatchIndex((prev) => {
        const next = (prev + delta + list.length) % list.length
        const target = list[next]
        if (target) pulseElement(target)
        return next
      })
    },
    [pulseElement]
  )

  return {
    matchCount,
    totalUnits,
    fieldHitCount,
    activeMatchIndex,
    jumpNext: () => jumpTo(1),
    jumpPrev: () => jumpTo(-1)
  }
}
