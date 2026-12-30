import { ArrowUpRight, ChevronDown, ChevronUp, CornerDownLeft, Search, X } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react'
import { createPortal } from 'react-dom'
import {
  searchGlobalEntries,
  tokenizeSearchQuery,
  type GlobalSearchEntry
} from '../services/globalSearchIndex'

export function HighlightedText({ text, query }: { text: string; query: string }) {
  const tokens = useMemo(() => tokenizeSearchQuery(query), [query])
  if (tokens.length === 0 || !text) return <>{text}</>
  const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi')
  const parts = text.split(regex)
  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <mark key={idx} className="sx-search-mark">
            {part}
          </mark>
        ) : (
          <span key={idx}>{part}</span>
        )
      )}
    </>
  )
}

interface TopbarSearchBoxProps {
  query: string
  page: string
  onQueryChange: (q: string) => void
  globalEntries: GlobalSearchEntry[]
  matchCount: number
  fieldHitCount: number
  activeMatchIndex: number
  onJumpNext: () => void
  onJumpPrev: () => void
  onSelectGlobalEntry: (entry: GlobalSearchEntry) => void
  onOpenGlobalPalette: (initialQuery: string) => void
}

export function TopbarSearchBox({
  query,
  page,
  onQueryChange,
  globalEntries,
  matchCount,
  fieldHitCount,
  activeMatchIndex,
  onJumpNext,
  onJumpPrev,
  onSelectGlobalEntry,
  onOpenGlobalPalette
}: TopbarSearchBoxProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [activeIdx, setActiveIdx] = useState(0)
  const [userNavigatedPopover, setUserNavigatedPopover] = useState(false)
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 48,
    left: 16,
    width: 340
  })

  const results = useMemo(
    () => searchGlobalEntries(globalEntries, query, 14),
    [globalEntries, query]
  )

  const updateCoords = useCallback(() => {
    const el = rootRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const vw = window.innerWidth || 1200
    const width = Math.min(Math.max(rect.width, 320), Math.max(240, vw - 24))
    const left = Math.max(12, Math.min(rect.right - width, vw - width - 12))
    setCoords({
      top: rect.bottom + 6,
      left,
      width
    })
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    updateCoords()
  }, [open, query, results.length, updateCoords])

  useEffect(() => {
    setOpen(false)
    setUserNavigatedPopover(false)
  }, [page])

  useEffect(() => {
    const close = () => setOpen(false)
    window.addEventListener('prismline:open-privilege-prompt', close)
    window.addEventListener('prismline:open-palette', close)
    return () => {
      window.removeEventListener('prismline:open-privilege-prompt', close)
      window.removeEventListener('prismline:open-palette', close)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node
      if (rootRef.current?.contains(target) || popoverRef.current?.contains(target)) return
      setOpen(false)
    }
    const onFocusOut = (e: FocusEvent) => {
      const next = e.relatedTarget as Node | null
      if (!next) return
      if (rootRef.current?.contains(next) || popoverRef.current?.contains(next)) return
      setOpen(false)
    }
    const onResize = () => updateCoords()
    document.addEventListener('mousedown', onOutside)
    document.addEventListener('focusout', onFocusOut, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('mousedown', onOutside)
      document.removeEventListener('focusout', onFocusOut, true)
      window.removeEventListener('resize', onResize)
    }
  }, [open, updateCoords])

  useEffect(() => {
    if (activeIdx >= results.length) {
      setActiveIdx(0)
    }
  }, [activeIdx, results.length])

  const hasQuery = query.trim().length > 0
  const hitLabel = fieldHitCount > 0 ? `${fieldHitCount} 处` : `${matchCount} 项`

  const handleSelectEntry = (entry: GlobalSearchEntry) => {
    setOpen(false)
    onSelectGlobalEntry(entry)
  }

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      if (open) {
        setOpen(false)
      } else if (hasQuery) {
        onQueryChange('')
      } else {
        inputRef.current?.blur()
      }
      return
    }
    if (e.key === 'ArrowDown' && open && results.length > 0) {
      e.preventDefault()
      setUserNavigatedPopover(true)
      setActiveIdx((cur) => (cur + 1) % results.length)
      return
    }
    if (e.key === 'ArrowUp' && open && results.length > 0) {
      e.preventDefault()
      setUserNavigatedPopover(true)
      setActiveIdx((cur) => (cur - 1 + results.length) % results.length)
      return
    }
    if (e.key === 'Enter') {
      if (open && results[activeIdx] && (matchCount === 0 || userNavigatedPopover)) {
        e.preventDefault()
        handleSelectEntry(results[activeIdx])
      } else if (hasQuery && matchCount > 0) {
        e.preventDefault()
        if (e.shiftKey) onJumpPrev()
        else onJumpNext()
      } else if (open && results[activeIdx]) {
        e.preventDefault()
        handleSelectEntry(results[activeIdx])
      }
    }
  }

  const popoverEl = open ? (
    <div
      ref={popoverRef}
      data-testid="topbar-search-popover"
      data-no-drag="true"
      style={{
        position: 'fixed',
        zIndex: 'var(--z-topbar-popover)' as unknown as number,
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        width: `${coords.width}px`,
        backdropFilter: 'var(--popover-blur)',
        WebkitBackdropFilter: 'var(--popover-blur)'
      }}
      className="rounded-xl border border-[var(--line-strong)] bg-[var(--popover-surface)] shadow-[var(--shadow-lg)] overflow-hidden flex flex-col max-h-[60vh]"
    >
      <div className="px-3 py-2 border-b border-[var(--line)] bg-[var(--surface-2)]/65 flex items-center justify-between gap-2 text-[11px]">
        <span className="text-[var(--muted)] truncate">
          {hasQuery
            ? matchCount > 0
              ? `当前页已筛选出 ${matchCount} 个模块（${hitLabel}）`
              : '当前页无直接匹配，试试以下全局结果'
            : '输入即筛选当前页字段并高亮，或直接跨页跳转'}
        </span>
        <button
          type="button"
          data-testid="topbar-open-global-search-btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setOpen(false)
            onOpenGlobalPalette(query)
          }}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[var(--brand-line)] bg-[var(--brand-soft)] text-[var(--brand-text)] font-medium hover:brightness-95 cursor-pointer shrink-0 whitespace-nowrap"
        >
          <span>全局搜索</span>
          <ArrowUpRight className="w-3 h-3" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-1.5 space-y-0.5">
        {results.length === 0 ? (
          <div className="py-5 text-center text-xs text-[var(--muted)]">
            全局未找到与「{query.trim()}」匹配的功能或配置
          </div>
        ) : (
          results.map((entry, idx) => {
            const active = idx === activeIdx
            return (
              <button
                key={entry.id}
                type="button"
                data-testid={`topbar-search-item-${entry.id}`}
                onMouseEnter={() => {
                  setUserNavigatedPopover(true)
                  setActiveIdx(idx)
                }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleSelectEntry(entry)}
                className={`w-full text-left px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-xs border-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[var(--brand-soft)] text-[var(--brand-text)]'
                    : 'bg-transparent text-[var(--ink)] hover:bg-[var(--soft)]'
                }`}
              >
                <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--surface-2)] text-[var(--ink-2)] shrink-0">
                      {entry.group}
                    </span>
                    <span className="truncate font-medium">
                      <HighlightedText text={entry.label} query={query} />
                    </span>
                  </div>
                  {entry.description && (
                    <span className="text-[10px] text-[var(--muted)] truncate">
                      <HighlightedText text={entry.description} query={query} />
                    </span>
                  )}
                </div>
                {active && <CornerDownLeft className="w-3.5 h-3.5 shrink-0 opacity-80" />}
              </button>
            )
          })
        )}
      </div>
    </div>
  ) : null

  return (
    <div
      ref={rootRef}
      data-testid="topbar-search-box"
      data-no-drag="true"
      className="relative flex-1 min-w-[132px] max-w-[340px] ml-auto mr-1"
    >
      <div
        onClick={() => {
          inputRef.current?.focus()
          setOpen(true)
        }}
        className={`flex items-center gap-1.5 min-h-[var(--ctrl-h-sm,28px)] h-[var(--ctrl-h-sm,28px)] px-2.5 rounded-[calc(var(--radius-sm)*var(--ui-scale,1))] border transition-colors cursor-text ${
          open || hasQuery
            ? 'border-[var(--brand)] bg-[var(--popover-surface)] shadow-[0_0_0_2px_var(--brand-soft)]'
            : 'border-[var(--line-strong)] bg-[var(--input-bg)] hover:bg-[var(--soft)]'
        }`}
      >
        <Search className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
        <input
          ref={inputRef}
          type="text"
          data-testid="topbar-search-input"
          aria-label="搜索当前页或全局功能"
          placeholder="搜索本页字段或全局功能..."
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onQueryChange(e.target.value)
            setOpen(true)
            setActiveIdx(0)
            setUserNavigatedPopover(false)
          }}
          onKeyDown={handleKeyDown}
          className="flex-1 min-w-0 bg-transparent border-0 p-0 text-xs text-[var(--ink)] placeholder:text-[var(--muted)] focus:outline-none"
        />

        {hasQuery ? (
          <div className="flex items-center gap-1 shrink-0">
            <span
              data-testid="topbar-search-count"
              className={`text-[10px] font-mono num px-1.5 py-0.5 rounded leading-none ${
                matchCount > 0
                  ? 'bg-[var(--brand-soft)] text-[var(--brand-text)]'
                  : 'bg-[var(--amber-bg)] text-[var(--amber-ink)]'
              }`}
            >
              {matchCount > 0
                ? `${activeMatchIndex + 1}/${Math.max(1, fieldHitCount || matchCount)}`
                : '0'}
            </span>
            {matchCount > 0 && (fieldHitCount || matchCount) > 1 && (
              <>
                <button
                  type="button"
                  aria-label="上一个匹配项"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation()
                    onJumpPrev()
                  }}
                  className="p-0.5 rounded hover:bg-[var(--soft)] text-[var(--muted)] hover:text-[var(--ink)] bg-transparent border-0 cursor-pointer"
                >
                  <ChevronUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  aria-label="下一个匹配项"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation()
                    onJumpNext()
                  }}
                  className="p-0.5 rounded hover:bg-[var(--soft)] text-[var(--muted)] hover:text-[var(--ink)] bg-transparent border-0 cursor-pointer"
                >
                  <ChevronDown className="w-3 h-3" />
                </button>
              </>
            )}
            <button
              type="button"
              aria-label="清空搜索"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation()
                onQueryChange('')
                inputRef.current?.focus()
              }}
              className="p-0.5 rounded hover:bg-[var(--soft)] text-[var(--muted)] hover:text-[var(--ink)] bg-transparent border-0 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        ) : (
          <kbd className="hidden md:inline-flex text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--surface-2)] border border-[var(--line)] text-[var(--muted)] shrink-0 leading-none">
            Ctrl+K
          </kbd>
        )}
      </div>

      {popoverEl &&
        (typeof document !== 'undefined' ? createPortal(popoverEl, document.body) : popoverEl)}
    </div>
  )
}
