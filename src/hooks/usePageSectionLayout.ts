import { useCallback, useMemo } from 'react'
import { useAppStore } from '../store/useAppStore'
import type { ModuleToggleItem } from '../types/sparklex'

export interface PageSectionDef {
  id: string
  label: string
  defaultVisible?: boolean
  defaultSpan?: 1 | 2
  estimatedHeight?: number
}

export function resolveNormalizedSections(
  saved: ModuleToggleItem[] | undefined,
  defs: PageSectionDef[]
): ModuleToggleItem[] {
  const valid = new Map(defs.map((d) => [d.id, d]))
  const seen = new Set<string>()
  const out: ModuleToggleItem[] = []
  if (Array.isArray(saved)) {
    for (const item of saved) {
      const def = item ? valid.get(item.id) : undefined
      if (item && def && !seen.has(item.id)) {
        seen.add(item.id)
        const span: 1 | 2 | undefined =
          item.span === 1 || item.span === 2 ? item.span : def.defaultSpan
        out.push(
          span
            ? { id: item.id, visible: item.visible !== false, span }
            : { id: item.id, visible: item.visible !== false }
        )
      }
    }
  }
  for (const d of defs) {
    if (!seen.has(d.id)) {
      out.push(
        d.defaultSpan
          ? { id: d.id, visible: d.defaultVisible !== false, span: d.defaultSpan }
          : { id: d.id, visible: d.defaultVisible !== false }
      )
    }
  }
  return out
}

export function usePageSectionLayout(pageKey: string, defs: PageSectionDef[]) {
  const settings = useAppStore((s) => s.settings)
  const patchAdvanced = useAppStore((s) => s.patchAdvanced)
  const layoutEditMode = useAppStore((s) => s.layoutEditMode)

  const rawSaved = settings?.advanced?.pageSections?.[pageKey]
  const sections = useMemo(() => resolveNormalizedSections(rawSaved, defs), [rawSaved, defs])

  const persist = useCallback(
    (next: ModuleToggleItem[]) => {
      const currentMap = useAppStore.getState().settings?.advanced?.pageSections ?? {}
      void patchAdvanced({
        pageSections: {
          ...currentMap,
          [pageKey]: next
        }
      }).catch(() => undefined)
    },
    [pageKey, patchAdvanced]
  )

  const visibleIds = useMemo(
    () => sections.filter((s) => s.visible).map((s) => s.id),
    [sections]
  )

  const isVisible = useCallback(
    (id: string) => {
      const entry = sections.find((s) => s.id === id)
      return entry ? entry.visible : true
    },
    [sections]
  )

  const toggleVisible = useCallback(
    (id: string) => {
      const next = sections.map((s) => (s.id === id ? { ...s, visible: !s.visible } : s))
      persist(next)
    },
    [persist, sections]
  )

  const reorder = useCallback(
    (orderedIds: string[]) => {
      const map = new Map(sections.map((s) => [s.id, s]))
      const seen = new Set<string>()
      const next: ModuleToggleItem[] = []
      for (const id of orderedIds) {
        const found = map.get(id)
        if (found && !seen.has(id)) {
          seen.add(id)
          next.push(found)
        }
      }
      for (const s of sections) {
        if (!seen.has(s.id)) next.push(s)
      }
      persist(next)
    },
    [persist, sections]
  )

  const moveStep = useCallback(
    (id: string, dir: -1 | 1) => {
      const idx = sections.findIndex((s) => s.id === id)
      const swapIdx = idx + dir
      if (idx < 0 || swapIdx < 0 || swapIdx >= sections.length) return
      const next = [...sections]
      ;[next[idx], next[swapIdx]] = [next[swapIdx], next[idx]]
      persist(next)
    },
    [persist, sections]
  )

  const getSpan = useCallback(
    (id: string): 1 | 2 => {
      const entry = sections.find((s) => s.id === id)
      if (entry?.span === 1 || entry?.span === 2) return entry.span
      const def = defs.find((d) => d.id === id)
      return def?.defaultSpan === 2 ? 2 : 1
    },
    [defs, sections]
  )

  const toggleSpan = useCallback(
    (id: string) => {
      const cur = getSpan(id)
      const nextSpan: 1 | 2 = cur === 2 ? 1 : 2
      const next = sections.map((s) => (s.id === id ? { ...s, span: nextSpan } : s))
      persist(next)
    },
    [getSpan, persist, sections]
  )

  const reset = useCallback(() => {
    const next = defs.map((d) =>
      d.defaultSpan
        ? { id: d.id, visible: d.defaultVisible !== false, span: d.defaultSpan }
        : { id: d.id, visible: d.defaultVisible !== false }
    )
    persist(next)
  }, [defs, persist])

  return {
    layoutEditMode,
    sections,
    visibleIds,
    isVisible,
    toggleVisible,
    getSpan,
    toggleSpan,
    reorder,
    moveStep,
    reset
  }
}
