import { Columns2, Eye, EyeOff, GripVertical, RotateCcw, Square } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePointerReorder } from '../hooks/usePointerReorder'
import { usePageSectionLayout, type PageSectionDef } from '../hooks/usePageSectionLayout'
import { useAppStore } from '../store/useAppStore'
import type { ModuleToggleItem } from '../types/sparklex'

interface PageSectionHostProps {
  pageKey: string
  defs: PageSectionDef[]
  renderSection: (id: string) => ReactNode
  className?: string
  rootClassName?: string
  itemClassName?: string
  itemClassNameFn?: (id: string) => string
  layoutMode?: 'stack' | 'grid-2' | 'masonry-2'
  allowLongPressDrag?: boolean
  allowQuickDrag?: boolean
  toolbarTitle?: string
}

type MasonryRun =
  | { kind: 'full'; sec: ModuleToggleItem }
  | { kind: 'cols'; key: string; left: ModuleToggleItem[]; right: ModuleToggleItem[] }

export function packMasonryRuns(
  sections: ModuleToggleItem[],
  getSpan: (id: string) => 1 | 2,
  heights: Record<string, number>,
  estimatedHeightFn: (id: string) => number,
  gapPx = 16
): MasonryRun[] {
  const runs: MasonryRun[] = []
  let buffer: ModuleToggleItem[] = []

  const flush = () => {
    if (buffer.length === 0) return
    const left: ModuleToggleItem[] = []
    const right: ModuleToggleItem[] = []
    let leftH = 0
    let rightH = 0
    for (const sec of buffer) {
      const h = (heights[sec.id] ?? estimatedHeightFn(sec.id)) + gapPx
      if (leftH <= rightH) {
        left.push(sec)
        leftH += h
      } else {
        right.push(sec)
        rightH += h
      }
    }
    runs.push({ kind: 'cols', key: buffer.map((b) => b.id).join('|'), left, right })
    buffer = []
  }

  for (const sec of sections) {
    if (getSpan(sec.id) === 2) {
      flush()
      runs.push({ kind: 'full', sec })
    } else {
      buffer.push(sec)
    }
  }
  flush()
  return runs
}

/**
 * Universal per-page section host plugged into the global top-right "自定义布局" mode.
 * Supports `stack`, `grid-2`, and adaptive gapless `masonry-2` (2-col with optional span-2 cards),
 * live preview reordering, and handleless long-press card drag (240ms hold, matching Dashboard).
 */
export function PageSectionHost({
  pageKey,
  defs,
  renderSection,
  className = '',
  rootClassName = 'space-y-3',
  itemClassName = '',
  itemClassNameFn,
  layoutMode = 'stack',
  allowLongPressDrag = true,
  allowQuickDrag: _allowQuickDrag,
  toolbarTitle = '当前页模块布局'
}: PageSectionHostProps) {
  const layout = usePageSectionLayout(pageKey, defs)
  const setLayoutEditMode = useAppStore((s) => s.setLayoutEditMode)
  const defMap = useMemo(() => new Map(defs.map((d) => [d.id, d])), [defs])

  const orderedIds = useMemo(() => layout.sections.map((s) => s.id), [layout.sections])
  const canLongPress = allowLongPressDrag && orderedIds.length >= 2
  const reorderCtl = usePointerReorder<string>({
    groupId: `page-sections-${pageKey}`,
    items: orderedIds,
    onReorder: layout.reorder,
    disabled: !layout.layoutEditMode && !canLongPress,
    holdMs: layout.layoutEditMode ? 0 : 240,
    slopPx: 6,
    ignoreInteractiveChildren: true
  })

  const [measuredHeights, setMeasuredHeights] = useState<Record<string, number>>({})
  const nodeMapRef = useRef<Map<string, HTMLElement>>(new Map())
  const observerRef = useRef<ResizeObserver | null>(null)
  const isDraggingRef = useRef(false)
  isDraggingRef.current = reorderCtl.isDragging

  useEffect(() => {
    if (layoutMode !== 'masonry-2' || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      if (isDraggingRef.current) return
      setMeasuredHeights((prev) => {
        let changed = false
        let next = prev
        for (const entry of entries) {
          const el = entry.target as HTMLElement
          if (
            el.getAttribute('data-search-match') === 'miss' ||
            el.closest('[data-search-active="true"]')
          ) {
            continue
          }
          const id = el.dataset.sectionId
          if (!id) continue
          const h = Math.round(entry.contentRect.height)
          const prevH = prev[id] ?? 0
          const threshold = prevH === 0 ? 2 : 12
          if (h > 0 && Math.abs(prevH - h) > threshold) {
            if (!changed) {
              next = { ...prev }
              changed = true
            }
            next[id] = h
          }
        }
        return next
      })
    })
    observerRef.current = ro
    for (const el of nodeMapRef.current.values()) {
      ro.observe(el)
    }
    return () => {
      ro.disconnect()
      observerRef.current = null
    }
  }, [layoutMode])

  const attachNodeRef = useCallback(
    (id: string) => (el: HTMLElement | null) => {
      const map = nodeMapRef.current
      const prev = map.get(id)
      if (prev && prev !== el) {
        observerRef.current?.unobserve(prev)
        map.delete(id)
      }
      if (el) {
        map.set(id, el)
        observerRef.current?.observe(el)
      }
    },
    []
  )

  const sectionById = useMemo(
    () => new Map(layout.sections.map((s) => [s.id, s])),
    [layout.sections]
  )
  const effectiveSections = useMemo(() => {
    const ids = reorderCtl.previewOrder ?? orderedIds
    return ids
      .map((id) => sectionById.get(id))
      .filter((s): s is ModuleToggleItem => Boolean(s) && (layout.layoutEditMode || s!.visible))
  }, [layout.layoutEditMode, orderedIds, reorderCtl.previewOrder, sectionById])

  const renderedMap = useMemo(() => {
    const map = new Map<string, ReactNode>()
    for (const sec of effectiveSections) {
      const content = renderSection(sec.id)
      if (content !== null && content !== undefined) {
        map.set(sec.id, content)
      }
    }
    return map
  }, [effectiveSections, renderSection])

  const visibleRenderable = useMemo(
    () => effectiveSections.filter((s) => renderedMap.has(s.id)),
    [effectiveSections, renderedMap]
  )

  const masonryRuns = useMemo(() => {
    if (layoutMode !== 'masonry-2') return []
    return packMasonryRuns(
      visibleRenderable,
      layout.getSpan,
      measuredHeights,
      (id) => defMap.get(id)?.estimatedHeight ?? 260
    )
  }, [defMap, layout.getSpan, layoutMode, measuredHeights, visibleRenderable])

  const renderItem = (sec: ModuleToggleItem, isFullSpan = false) => {
    const content = renderedMap.get(sec.id)
    const label = defMap.get(sec.id)?.label ?? sec.id
    const span = layout.getSpan(sec.id)
    const extraCls = itemClassNameFn ? itemClassNameFn(sec.id) : ''
    const spanCls = isFullSpan ? 'lg:col-span-2' : ''
    const dragProps = reorderCtl.bindDragSource(sec.id)

    if (!layout.layoutEditMode) {
      if (!canLongPress) {
        return (
          <div
            key={sec.id}
            ref={layoutMode === 'masonry-2' ? attachNodeRef(sec.id) : undefined}
            className={`min-w-0 ${spanCls} ${itemClassName} ${extraCls}`}
            data-section-id={sec.id}
            data-section-span={layoutMode === 'masonry-2' ? span : undefined}
          >
            {content}
          </div>
        )
      }
      return (
        <div
          key={sec.id}
          ref={layoutMode === 'masonry-2' ? attachNodeRef(sec.id) : undefined}
          {...dragProps}
          className={`min-w-0 relative ${reorderCtl.draggingId === sec.id ? 'cursor-grabbing' : ''} ${spanCls} ${itemClassName} ${extraCls}`}
          data-section-id={sec.id}
          data-section-span={layoutMode === 'masonry-2' ? span : undefined}
        >
          {content}
        </div>
      )
    }

    return (
      <div
        key={sec.id}
        ref={layoutMode === 'masonry-2' ? attachNodeRef(sec.id) : undefined}
        {...dragProps}
        data-section-id={sec.id}
        data-section-span={layoutMode === 'masonry-2' ? span : undefined}
        className={`min-w-0 relative rounded-2xl ring-1 ring-dashed ring-[var(--brand-line)] p-1 transition-opacity ${
          sec.visible ? '' : 'opacity-45'
        } ${spanCls} ${itemClassName} ${extraCls}`}
      >
        <div className="flex items-center justify-between gap-2 px-2 py-1 mb-1 rounded-lg bg-[var(--surface-2)]/85 text-[11px] text-[var(--muted)] select-none">
          <span
            data-section-drag-handle="true"
            className="inline-flex items-center gap-1.5 font-medium text-[var(--ink-2)] cursor-grab active:cursor-grabbing min-w-0"
          >
            <GripVertical className="w-3.5 h-3.5 text-[var(--brand)] shrink-0" />
            <span className="truncate">{label}</span>
          </span>
          <div className="flex items-center gap-1 shrink-0">
            {layoutMode === 'masonry-2' && (
              <button
                type="button"
                data-reorder-ignore="true"
                data-testid={`page-sec-span-${pageKey}-${sec.id}`}
                onClick={() => layout.toggleSpan(sec.id)}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--soft)] text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer border-0 bg-transparent"
                title={span === 2 ? '切换为单列宽度' : '切换为占 2 列全宽'}
              >
                {span === 2 ? <Square className="w-3 h-3" /> : <Columns2 className="w-3 h-3" />}
                <span>{span === 2 ? '占2列' : '单列'}</span>
              </button>
            )}
            <button
              type="button"
              data-reorder-ignore="true"
              onClick={() => layout.toggleVisible(sec.id)}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--soft)] text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer border-0 bg-transparent"
              title={sec.visible ? `隐藏「${label}」` : `显示「${label}」`}
            >
              {sec.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
              <span>{sec.visible ? '隐藏' : '已隐藏'}</span>
            </button>
          </div>
        </div>
        <div className={sec.visible ? '' : 'pointer-events-none max-h-24 overflow-hidden'}>
          {content}
        </div>
      </div>
    )
  }

  return (
    <div className={rootClassName} data-page-section-host={pageKey}>
      {layout.layoutEditMode && (
        <div
          data-testid={`page-layout-bar-${pageKey}`}
          className="sx-card px-3.5 py-2.5 border-dashed border-[var(--brand-line)] bg-[var(--brand-soft)]/50 flex flex-wrap items-center gap-2 text-xs"
        >
          <span className="font-semibold text-[var(--brand-text)] mr-1">{toolbarTitle}</span>
          <span className="text-[11px] text-[var(--muted)] mr-1">
            {layoutMode === 'masonry-2'
              ? '拖拽卡片排序 · 切换单列/占2列 · 点击开关显隐'
              : '拖拽卡片排序 · 点击开关显隐'}
          </span>
          <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
            {layout.sections.map((sec) => {
              const label = defMap.get(sec.id)?.label ?? sec.id
              return (
                <button
                  key={sec.id}
                  type="button"
                  data-testid={`page-sec-toggle-${pageKey}-${sec.id}`}
                  onClick={() => layout.toggleVisible(sec.id)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border cursor-pointer transition-colors ${
                    sec.visible
                      ? 'bg-[var(--brand-soft)] border-[var(--brand-line)] text-[var(--brand-text)] font-medium'
                      : 'bg-[var(--surface-2)] border-[var(--line)] text-[var(--muted)] line-through opacity-75'
                  }`}
                >
                  {sec.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                  <span>{label}</span>
                </button>
              )
            })}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              className="sx-btn-sm text-[11px]"
              onClick={layout.reset}
              title="恢复此页默认排序与显隐"
            >
              <RotateCcw className="w-3 h-3" />
              <span>恢复默认</span>
            </button>
            <button
              type="button"
              className="sx-btn-primary text-[11px] !min-h-[28px] !py-1 !px-2.5"
              onClick={() => setLayoutEditMode(false)}
            >
              完成
            </button>
          </div>
        </div>
      )}

      {layoutMode === 'masonry-2' ? (
        <div
          className={`grid grid-cols-1 lg:grid-cols-2 gap-4 items-start ${className}`}
          data-masonry-grid="true"
        >
          {masonryRuns.map((run) => {
            if (run.kind === 'full') {
              return renderItem(run.sec, true)
            }
            if (run.left.length === 1 && run.right.length === 0) {
              return renderItem(run.left[0], true)
            }
            return (
              <div
                key={`run-${run.key}`}
                data-masonry-run="true"
                className="lg:col-span-2 grid grid-cols-1 lg:grid-cols-2 gap-4 items-start min-w-0"
              >
                <div className="flex flex-col gap-4 min-w-0" data-masonry-col="left">
                  {run.left.map((sec) => renderItem(sec, false))}
                </div>
                <div className="flex flex-col gap-4 min-w-0" data-masonry-col="right">
                  {run.right.map((sec) => renderItem(sec, false))}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div
          className={
            layoutMode === 'grid-2'
              ? `grid grid-cols-1 lg:grid-cols-2 gap-4 items-start ${className}`
              : `space-y-4 ${className}`
          }
        >
          {visibleRenderable.map((sec) => renderItem(sec, false))}
        </div>
      )}
    </div>
  )
}
