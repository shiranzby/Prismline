import { Check, ChevronDown, Zap } from 'lucide-react'
import { FlagText } from './FlagIcon'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'

export type CSelectBadgeTone = 'neutral' | 'green' | 'amber' | 'red'

export interface CSelectOption {
  value: string
  label: string
  badge?: string
  badgeTone?: CSelectBadgeTone
  secondaryBadge?: string
  hint?: string
  actionLabel?: string
  actionTitle?: string
  actionBusy?: boolean
  onAction?: () => void
}

function resolveBadgeToneClass(tone?: CSelectBadgeTone, isTrigger = false): string {
  switch (tone) {
    case 'green':
      return 'bg-[var(--green-bg)] text-[var(--green-ink)]'
    case 'amber':
      return 'bg-[var(--amber-bg)] text-[var(--amber-ink)]'
    case 'red':
      return 'bg-[var(--red-bg)] text-[var(--red-ink)]'
    default:
      return isTrigger
        ? 'bg-[var(--brand-soft)] text-[var(--brand-text)]'
        : 'bg-[var(--surface-2)] text-[var(--muted)]'
  }
}

interface CSelectProps {
  value: string
  options: CSelectOption[]
  onChange: (value: string) => void
  placeholder?: string
  searchable?: boolean
  disabled?: boolean
  ariaLabel?: string
  testId?: string
  matchTriggerWidth?: boolean
  minMenuWidth?: number
  headerAction?: ReactNode
  footer?: ReactNode
  wrapLabels?: boolean
  showCheckIcon?: boolean
  mergeActionIntoBadge?: boolean
  inferFlags?: boolean
  centerTriggerText?: boolean
  autoFitWidth?: boolean
  maxTriggerWidth?: number
  onOpenChange?: (open: boolean) => void
}

interface MenuCoords {
  left: number
  width: number
  maxHeight: number
  flipped: boolean
  top?: number
  bottom?: number
}

export function CSelect({
  value,
  options,
  onChange,
  placeholder = '请选择',
  searchable = false,
  disabled = false,
  ariaLabel,
  testId,
  matchTriggerWidth = false,
  minMenuWidth,
  headerAction,
  footer,
  wrapLabels = false,
  showCheckIcon = false,
  mergeActionIntoBadge = false,
  inferFlags = false,
  centerTriggerText = false,
  autoFitWidth = false,
  maxTriggerWidth = 300,
  onOpenChange
}: CSelectProps) {
  const [open, setOpen] = useState(false)
  const openRef = useRef(false)
  openRef.current = open
  const onOpenChangeRef = useRef(onOpenChange)
  onOpenChangeRef.current = onOpenChange
  const [query, setQuery] = useState('')
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const [coords, setCoords] = useState<MenuCoords | null>(null)

  const listId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])

  const selected = useMemo(() => options.find((o) => o.value === value), [options, value])

  const filtered = useMemo(() => {
    if (!searchable || !query.trim()) return options
    const q = query.trim().toLowerCase()
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.hint && o.hint.toLowerCase().includes(q)) ||
        (o.badge && o.badge.toLowerCase().includes(q))
    )
  }, [options, searchable, query])

  const autoFitPx = useMemo(() => {
    if (!autoFitWidth) return undefined
    let longest = (placeholder || '').length
    for (const o of options) {
      const len = o.label.length + (o.badge ? o.badge.length + 3 : 0) + (o.secondaryBadge ? o.secondaryBadge.length + 3 : 0)
      if (len > longest) longest = len
    }
    const approx = Math.round(longest * 7.8 + 56)
    return Math.max(120, Math.min(maxTriggerWidth, approx))
  }, [autoFitWidth, maxTriggerWidth, options, placeholder])

  const updateCoords = useCallback(() => {
    const btn = btnRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const vw = window.innerWidth || 1200
    const vh = window.innerHeight || 800
    const spaceBelow = Math.max(0, vh - rect.bottom - 12)
    const spaceAbove = Math.max(0, rect.top - 12)
    const flipped = spaceBelow < 210 && spaceAbove > spaceBelow
    const maxAvailWidth = Math.max(80, vw - 16)
    const width = matchTriggerWidth
      ? Math.min(Math.max(rect.width, 80), maxAvailWidth)
      : Math.min(
          Math.max(rect.width, minMenuWidth ?? (searchable ? 260 : 160)),
          Math.max(160, maxAvailWidth)
        )
    const left = Math.max(8, Math.min(rect.left, Math.max(8, vw - width - 8)))

    if (flipped) {
      setCoords({
        left,
        width,
        flipped: true,
        bottom: vh - rect.top + 5,
        maxHeight: Math.max(120, Math.min(320, spaceAbove))
      })
    } else {
      setCoords({
        left,
        width,
        flipped: false,
        top: rect.bottom + 5,
        maxHeight: Math.max(140, Math.min(320, spaceBelow))
      })
    }
  }, [matchTriggerWidth, minMenuWidth, searchable])

  const openMenu = useCallback(() => {
    if (disabled) return
    const wasOpen = openRef.current
    setQuery('')
    const activeIdx = options.findIndex((o) => o.value === value)
    setHighlightedIndex(activeIdx >= 0 ? activeIdx : 0)
    updateCoords()
    setOpen(true)
    if (!wasOpen) {
      openRef.current = true
      onOpenChangeRef.current?.(true)
    }
  }, [disabled, options, updateCoords, value])

  const closeMenu = useCallback((returnFocus = false) => {
    const wasOpen = openRef.current
    setOpen(false)
    if (wasOpen) {
      openRef.current = false
      onOpenChangeRef.current?.(false)
    }
    if (returnFocus) {
      btnRef.current?.focus()
    }
  }, [])

  const commitOption = useCallback(
    (opt: CSelectOption) => {
      onChange(opt.value)
      closeMenu(true)
    },
    [closeMenu, onChange]
  )

  useLayoutEffect(() => {
    if (!open) return
    updateCoords()
  }, [open, filtered.length, updateCoords])

  useEffect(() => {
    if (disabled && open) {
      setOpen(false)
      if (openRef.current) {
        openRef.current = false
        onOpenChangeRef.current?.(false)
      }
    }
  }, [disabled, open])

  useEffect(() => {
    if (!open) return
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return
      }
      closeMenu(false)
    }
    const handleEsc = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape') {
        e.stopPropagation()
        closeMenu(true)
      }
    }
    let rafId = 0
    const handleReposition = (e: Event) => {
      if (e.type === 'scroll' && e.target instanceof Node && menuRef.current?.contains(e.target)) {
        return
      }
      if (rafId) return
      rafId = window.requestAnimationFrame(() => {
        rafId = 0
        updateCoords()
      })
    }

    const handleFocusOut = (e: FocusEvent) => {
      const next = e.relatedTarget
      if (next instanceof Node) {
        if (rootRef.current?.contains(next) || menuRef.current?.contains(next)) {
          return
        }
        closeMenu(false)
      }
    }

    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleEsc, true)
    document.addEventListener('focusout', handleFocusOut, true)
    window.addEventListener('resize', handleReposition)
    window.addEventListener('scroll', handleReposition, true)
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleEsc, true)
      document.removeEventListener('focusout', handleFocusOut, true)
      window.removeEventListener('resize', handleReposition)
      window.removeEventListener('scroll', handleReposition, true)
    }
  }, [open, closeMenu, updateCoords])

  useEffect(() => {
    optionRefs.current.length = filtered.length
    if (filtered.length === 0) {
      setHighlightedIndex(-1)
    } else if (highlightedIndex < 0 || highlightedIndex >= filtered.length) {
      setHighlightedIndex(0)
    }
  }, [filtered.length, highlightedIndex])

  useEffect(() => {
    if (!open || highlightedIndex < 0) return
    optionRefs.current[highlightedIndex]?.scrollIntoView?.({ block: 'nearest' })
  }, [open, highlightedIndex])

  const moveHighlight = (delta: number) => {
    if (filtered.length === 0) return
    setHighlightedIndex((prev) => {
      const base = prev < 0 ? 0 : prev
      return (base + delta + filtered.length) % filtered.length
    })
  }

  const handleTriggerKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        if (!open) openMenu()
        else moveHighlight(1)
        break
      case 'ArrowUp':
        e.preventDefault()
        if (!open) openMenu()
        else moveHighlight(-1)
        break
      case 'Home':
        if (open && filtered.length > 0) {
          e.preventDefault()
          setHighlightedIndex(0)
        }
        break
      case 'End':
        if (open && filtered.length > 0) {
          e.preventDefault()
          setHighlightedIndex(filtered.length - 1)
        }
        break
      case 'Enter':
      case ' ':
        e.preventDefault()
        if (!open) {
          openMenu()
        } else if (highlightedIndex >= 0 && filtered[highlightedIndex]) {
          commitOption(filtered[highlightedIndex])
        }
        break
      case 'Escape':
        if (open) {
          e.preventDefault()
          e.stopPropagation()
          closeMenu(true)
        }
        break
      case 'Tab':
        if (open) closeMenu(false)
        break
    }
  }

  const handleSearchKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        moveHighlight(1)
        break
      case 'ArrowUp':
        e.preventDefault()
        moveHighlight(-1)
        break
      case 'Enter':
        e.preventDefault()
        if (highlightedIndex >= 0 && filtered[highlightedIndex]) {
          commitOption(filtered[highlightedIndex])
        }
        break
      case 'Escape':
        e.preventDefault()
        e.stopPropagation()
        closeMenu(true)
        break
      case 'Tab':
        closeMenu(false)
        break
    }
  }

  const activeDescendantId =
    open && highlightedIndex >= 0 && filtered[highlightedIndex]
      ? `${listId}-opt-${highlightedIndex}`
      : undefined

  const menuEl = open ? (
    <div
      ref={menuRef}
      id={listId}
      className="cselect-menu"
      role="listbox"
      aria-label={ariaLabel ? `${ariaLabel}选项` : '选项列表'}
      data-flipped={coords?.flipped ? 'true' : 'false'}
      style={{
        position: 'fixed',
        zIndex: 'var(--z-select-menu)' as unknown as number,
        left: `${coords?.left ?? 0}px`,
        width: `${coords?.width ?? 220}px`,
        minWidth: `${coords?.width ?? 220}px`,
        top: coords?.top !== undefined ? `${coords.top}px` : 'auto',
        bottom: coords?.bottom !== undefined ? `${coords.bottom}px` : 'auto',
        maxHeight: `${coords?.maxHeight ?? 270}px`
      }}
    >
      {(searchable || headerAction) && (
        <div className="p-1 sticky top-0 bg-[var(--surface-solid)] z-10 flex items-center gap-1.5 border-b border-[var(--line)]/60">
          {searchable && (
            <input
              type="text"
              aria-label={ariaLabel ? `搜索${ariaLabel}` : '搜索选项'}
              className="sx-input text-xs py-1.5 min-h-[30px] flex-1 min-w-0"
              placeholder="搜索选项..."
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setHighlightedIndex(0)
              }}
              onKeyDown={handleSearchKeyDown}
              aria-activedescendant={activeDescendantId}
              autoFocus
            />
          )}
          {headerAction ? <div className="shrink-0">{headerAction}</div> : null}
        </div>
      )}
      {filtered.length === 0 ? (
        <div className="px-3 py-2 text-xs text-[var(--muted)]">无匹配项</div>
      ) : (
        filtered.map((opt, idx) => {
          const active = opt.value === value
          const highlighted = idx === highlightedIndex
          const optionBtn = (
            <button
              key={opt.value}
              ref={(el) => {
                optionRefs.current[idx] = el
              }}
              id={`${listId}-opt-${idx}`}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={active}
              data-highlighted={highlighted ? 'true' : 'false'}
              className={`cselect-opt flex-1 min-w-0 ${active ? 'active' : ''}`}
              onMouseEnter={() => setHighlightedIndex(idx)}
              onClick={() => commitOption(opt)}
            >
              <span className="min-w-0 flex flex-col items-start text-left flex-1">
                <span className={wrapLabels ? 'break-words whitespace-normal leading-snug w-full' : 'truncate w-full'}>
                  <FlagText text={opt.label} inferMissingFlag={inferFlags} size="xs" />
                </span>
                {opt.hint && (
                  <span className={`text-[10px] leading-tight text-[var(--muted)] font-normal w-full ${wrapLabels ? 'break-words whitespace-normal' : 'truncate'}`}>
                    {opt.hint}
                  </span>
                )}
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                {opt.secondaryBadge && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded font-medium bg-[var(--surface-2)] text-[var(--muted)]">
                    {opt.secondaryBadge}
                  </span>
                )}
                {mergeActionIntoBadge && opt.onAction ? null : opt.badge ? (
                  <span
                    data-badge-tone={opt.badgeTone ?? 'neutral'}
                    className={`text-[11px] px-1.5 py-0.5 rounded font-medium num ${resolveBadgeToneClass(opt.badgeTone, false)}`}
                  >
                    {opt.badge}
                  </span>
                ) : null}
                {showCheckIcon && active && <Check className="w-3.5 h-3.5 text-[var(--brand-text)]" />}
              </span>
            </button>
          )
          if (!opt.onAction) {
            return optionBtn
          }
          if (mergeActionIntoBadge) {
            return (
              <div key={opt.value} className={`cselect-opt-row ${active ? 'bg-[var(--brand-soft)]/50 rounded-lg' : ''}`} role="presentation">
                {optionBtn}
                <button
                  type="button"
                  tabIndex={-1}
                  data-badge-tone={opt.badge ? opt.badgeTone ?? 'neutral' : 'neutral'}
                  className={`cselect-opt-action !px-1.5 !py-0.5 !min-w-[44px] justify-center rounded font-medium num ${
                    opt.badge ? resolveBadgeToneClass(opt.badgeTone, false) : ''
                  }`}
                  disabled={opt.actionBusy}
                  title={opt.badge ? `点击重新测速（当前 ${opt.badge}）` : opt.actionTitle ?? '测速'}
                  aria-label={opt.actionTitle ?? `${opt.label} ${opt.badge ? '重新测速' : '测速'}`}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                  }}
                  onClick={(e) => {
                    e.stopPropagation()
                    opt.onAction?.()
                  }}
                >
                  {opt.actionBusy ? (
                    <Zap className="w-3 h-3 animate-pulse text-[var(--brand-text)]" />
                  ) : opt.badge ? (
                    <span className="text-[11px] leading-none whitespace-nowrap">{opt.badge}</span>
                  ) : (
                    <Zap className="w-3 h-3" />
                  )}
                </button>
              </div>
            )
          }
          return (
            <div key={opt.value} className="cselect-opt-row" role="presentation">
              {optionBtn}
              <button
                type="button"
                tabIndex={-1}
                className="cselect-opt-action"
                disabled={opt.actionBusy}
                title={opt.actionTitle ?? opt.actionLabel ?? '测速'}
                aria-label={opt.actionTitle ?? `${opt.label} ${opt.actionLabel ?? '测速'}`}
                onMouseDown={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                }}
                onClick={(e) => {
                  e.stopPropagation()
                  opt.onAction?.()
                }}
              >
                <Zap className={`w-3 h-3 ${opt.actionBusy ? 'animate-pulse text-[var(--brand-text)]' : ''}`} />
                {opt.actionLabel ? <span className="text-[10px] whitespace-nowrap">{opt.actionLabel}</span> : null}
              </button>
            </div>
          )
        })
      )}
      {footer ? (
        <div className="sticky bottom-0 bg-[var(--surface-solid)] z-10 border-t border-[var(--line)] p-1.5 mt-0.5">
          {footer}
        </div>
      ) : null}
    </div>
  ) : null

  return (
    <div
      ref={rootRef}
      className={`cselect ${open ? 'open' : ''}`}
      data-testid={testId}
      style={autoFitPx ? { width: `${autoFitPx}px`, maxWidth: '100%' } : undefined}
    >
      <button
        ref={btnRef}
        type="button"
        className={`cselect-btn ${centerTriggerText ? '!justify-center gap-1.5 relative' : ''}`}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={activeDescendantId}
        disabled={disabled}
        title={selected?.label}
        onKeyDown={handleTriggerKeyDown}
        onClick={() => {
          if (disabled) return
          if (open) closeMenu(false)
          else openMenu()
        }}
      >
        <span className={`min-w-0 truncate flex items-center gap-2 ${centerTriggerText ? 'justify-center flex-1' : ''}`}>
          <span className="min-w-0 truncate">
            {selected ? <FlagText text={selected.label} inferMissingFlag={inferFlags} size="xs" /> : placeholder}
          </span>
          {selected?.secondaryBadge ? (
            <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded font-medium bg-[var(--surface-2)] text-[var(--muted)]">
              {selected.secondaryBadge}
            </span>
          ) : null}
          {selected?.badge ? (
            <span
              data-badge-tone={selected.badgeTone ?? 'neutral'}
              className={`shrink-0 text-[11px] px-1.5 py-0.5 rounded font-medium num ${resolveBadgeToneClass(selected.badgeTone, true)}`}
            >
              {selected.badge}
            </span>
          ) : null}
        </span>
        <ChevronDown className={`cselect-arrow ${centerTriggerText ? 'absolute right-2' : ''}`} />
      </button>

      {menuEl &&
        (typeof document !== 'undefined' ? createPortal(menuEl, document.body) : menuEl)}
    </div>
  )
}
