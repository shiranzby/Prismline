import {
  Check,
  ClipboardPaste,
  Copy,
  Eraser,
  LayoutGrid,
  Moon,
  PanelLeft,
  RefreshCw,
  Scissors,
  Search,
  Settings,
  Sun,
  Undo2
} from 'lucide-react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { useAppStore } from '../store/useAppStore'
import { copyTextWithFallback } from '../utils/clipboard'
import type { NavPage } from '../types/sparklex'

export interface ContextMenuItem {
  kind?: 'item'
  id: string
  label: string
  icon?: ReactNode
  shortcut?: string
  checked?: boolean
  disabled?: boolean
  tone?: 'default' | 'danger'
  onSelect: () => void | Promise<void>
}

export interface ContextMenuSeparator {
  kind: 'separator'
  id: string
}

export interface ContextMenuLabel {
  kind: 'label'
  id: string
  label: string
}

export type ContextMenuEntry = ContextMenuItem | ContextMenuSeparator | ContextMenuLabel

export interface ContextMenuApi {
  openContextMenu: (
    event: ReactMouseEvent | MouseEvent,
    entries: ContextMenuEntry[]
  ) => void
  closeContextMenu: () => void
  isOpen: boolean
}

const ContextMenuContext = createContext<ContextMenuApi>({
  openContextMenu: () => undefined,
  closeContextMenu: () => undefined,
  isOpen: false
})

export function useContextMenu(): ContextMenuApi {
  return useContext(ContextMenuContext)
}

interface MenuState {
  open: boolean
  x: number
  y: number
  entries: ContextMenuEntry[]
}

const PAGE_LABELS: Record<NavPage, string> = {
  dashboard: '概览',
  proxies: '代理组',
  node_monitor: '节点监控',
  chains: '链式代理',
  proxy_pool: '多端口代理池',
  link_aggregation: '链路聚合',
  overlay_mesh: '异地组网',
  apps: '应用分流',
  profiles: '订阅配置',
  connections: '实时连接',
  traffic: '流量统计',
  rules: '分流规则',
  resources: '外部资源',
  toolbox: '网络工具箱',
  logs: '运行日志',
  settings: '设置'
}

function isEditableTarget(target: EventTarget | null): HTMLInputElement | HTMLTextAreaElement | HTMLElement | null {
  if (!(target instanceof HTMLElement)) return null
  const input = target.closest('input, textarea, [contenteditable="true"]')
  if (!input || !(input instanceof HTMLElement)) return null
  if (input instanceof HTMLInputElement) {
    if (input.disabled) return null
    const nonTextTypes = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'file', 'color', 'hidden'])
    if (nonTextTypes.has(input.type.toLowerCase())) return null
    return input
  }
  if (input instanceof HTMLTextAreaElement) {
    return input.disabled ? null : input
  }
  return input
}

async function readClipboardTextSafe(): Promise<string | null> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      return await navigator.clipboard.readText()
    }
  } catch {
    return null
  }
  return null
}

function replaceSelectionText(el: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const start = el.selectionStart ?? el.value.length
  const end = el.selectionEnd ?? el.value.length
  const next = el.value.slice(0, start) + text + el.value.slice(end)
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  if (setter) {
    setter.call(el, next)
  } else {
    el.value = next
  }
  el.dispatchEvent(new Event('input', { bubbles: true }))
  const caret = start + text.length
  try {
    el.setSelectionRange(caret, caret)
  } catch {
    // ignore unsupported input types
  }
}

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<MenuState>({
    open: false,
    x: 0,
    y: 0,
    entries: []
  })
  const [coords, setCoords] = useState<{ left: number; top: number }>({ left: 0, top: 0 })
  const [focusedIdx, setFocusedIdx] = useState<number>(-1)
  const menuRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

  const closeContextMenu = useCallback(() => {
    setState((prev) => (prev.open ? { ...prev, open: false, entries: [] } : prev))
    setFocusedIdx(-1)
  }, [])

  const openContextMenu = useCallback(
    (event: ReactMouseEvent | MouseEvent, rawEntries: ContextMenuEntry[]) => {
      event.preventDefault()
      event.stopPropagation()
      const entries = [...rawEntries]
      const selected =
        typeof window !== 'undefined' ? window.getSelection()?.toString().trim() ?? '' : ''
      if (selected && !entries.some((e) => e.id === '__copy-selection__')) {
        entries.unshift(
          {
            id: '__copy-selection__',
            label: '复制选中文本',
            icon: <Copy className="w-3.5 h-3.5" />,
            shortcut: 'Ctrl+C',
            onSelect: () => {
              void copyTextWithFallback(selected).then((ok) => {
                if (ok) useAppStore.getState().notify('ok', '已复制选中文本')
              })
            }
          },
          { kind: 'separator', id: '__sep-copy-selection__' }
        )
      }
      if (entries.length === 0) return
      setState({
        open: true,
        x: event.clientX,
        y: event.clientY,
        entries
      })
      setCoords({ left: event.clientX, top: event.clientY })
      setFocusedIdx(-1)
    },
    []
  )

  const buildEditableEntries = useCallback(
    (el: HTMLInputElement | HTMLTextAreaElement | HTMLElement): ContextMenuEntry[] => {
      const isTextControl = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
      const isReadOnly = isTextControl && el.readOnly
      const hasSel = isTextControl
        ? (el.selectionEnd ?? 0) > (el.selectionStart ?? 0)
        : Boolean(window.getSelection()?.toString())
      const getSelected = () =>
        isTextControl
          ? el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0)
          : window.getSelection()?.toString() ?? ''
      return [
        { kind: 'label', id: 'edit-hdr', label: '文本编辑' },
        {
          id: 'edit-undo',
          label: '撤销',
          icon: <Undo2 className="w-3.5 h-3.5" />,
          shortcut: 'Ctrl+Z',
          disabled: isReadOnly,
          onSelect: () => {
            el.focus()
            try {
              document.execCommand('undo')
            } catch {
              // ignore
            }
          }
        },
        {
          id: 'edit-cut',
          label: '剪切',
          icon: <Scissors className="w-3.5 h-3.5" />,
          shortcut: 'Ctrl+X',
          disabled: isReadOnly || !hasSel,
          onSelect: () => {
            const text = getSelected()
            if (!text) return
            void copyTextWithFallback(text)
            if (isTextControl && !el.readOnly) {
              el.focus()
              replaceSelectionText(el, '')
            }
          }
        },
        {
          id: 'edit-copy',
          label: '复制',
          icon: <Copy className="w-3.5 h-3.5" />,
          shortcut: 'Ctrl+C',
          disabled: !hasSel,
          onSelect: () => {
            const text = getSelected()
            if (text) void copyTextWithFallback(text)
          }
        },
        {
          id: 'edit-paste',
          label: '粘贴',
          icon: <ClipboardPaste className="w-3.5 h-3.5" />,
          shortcut: 'Ctrl+V',
          disabled: isReadOnly,
          onSelect: () => {
            void readClipboardTextSafe().then((text) => {
              if (text === null) {
                useAppStore.getState().notify('info', '请使用 Ctrl+V 粘贴剪贴板内容')
                return
              }
              if (isTextControl && !el.readOnly) {
                el.focus()
                replaceSelectionText(el, text)
              } else {
                el.focus()
                try {
                  document.execCommand('insertText', false, text)
                } catch {
                  // ignore
                }
              }
            })
          }
        },
        { kind: 'separator', id: 'edit-sep-1' },
        {
          id: 'edit-select-all',
          label: '全选',
          shortcut: 'Ctrl+A',
          onSelect: () => {
            el.focus()
            if (isTextControl) {
              el.select()
            } else {
              const range = document.createRange()
              range.selectNodeContents(el)
              const sel = window.getSelection()
              sel?.removeAllRanges()
              sel?.addRange(range)
            }
          }
        },
        ...(isTextControl && !isReadOnly && el.value.length > 0
          ? [
              {
                id: 'edit-clear',
                label: '清空内容',
                icon: <Eraser className="w-3.5 h-3.5" />,
                tone: 'danger' as const,
                onSelect: () => {
                  el.focus()
                  el.select()
                  replaceSelectionText(el, '')
                }
              }
            ]
          : [])
      ]
    },
    []
  )

  const buildGlobalFallbackEntries = useCallback((): ContextMenuEntry[] => {
    const store = useAppStore.getState()
    const currentPage = store.page
    const curMode = store.settings?.proxyMode ?? 'rule'
    const sysProxyOn = Boolean(store.settings?.systemProxyEnabled)
    const isDark =
      typeof document !== 'undefined' &&
      (document.documentElement.getAttribute('data-theme') === 'dark' ||
        document.documentElement.classList.contains('dark'))
    return [
      {
        kind: 'label',
        id: 'global-hdr',
        label: `${store.settings?.brandName?.trim() || 'Prismline'} · ${PAGE_LABELS[currentPage] ?? currentPage}`
      },
      {
        id: 'global-refresh',
        label: '刷新当前页面',
        icon: <RefreshCw className="w-3.5 h-3.5" />,
        shortcut: 'Ctrl+R',
        onSelect: () => {
          void store.syncFromBackendEvent()
          window.dispatchEvent(new CustomEvent('prismline:context-refresh'))
        }
      },
      {
        id: 'global-palette',
        label: '打开命令面板',
        icon: <Search className="w-3.5 h-3.5" />,
        shortcut: 'Ctrl+K',
        onSelect: () => {
          window.dispatchEvent(new CustomEvent('prismline:open-palette'))
        }
      },
      { kind: 'separator', id: 'global-sep-mode' },
      { kind: 'label', id: 'global-mode-hdr', label: '代理模式' },
      ...(['rule', 'global', 'direct'] as const).map((m) => ({
        id: `global-mode-${m}`,
        label: m === 'rule' ? '规则模式' : m === 'global' ? '全局模式' : '直连模式',
        checked: curMode === m,
        onSelect: () => {
          void store.patchSettings({ proxyMode: m }).catch(() => undefined)
        }
      })),
      {
        id: 'global-sysproxy',
        label: sysProxyOn ? '关闭系统代理' : '开启系统代理',
        checked: sysProxyOn,
        onSelect: () => {
          void store
            .patchSettings({
              systemProxyEnabled: !sysProxyOn
            })
            .catch(() => undefined)
        }
      },
      { kind: 'separator', id: 'global-sep-ui' },
      {
        id: 'global-theme',
        label: isDark ? '切换为浅色主题' : '切换为深色主题',
        icon: isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />,
        onSelect: () => {
          window.dispatchEvent(
            new CustomEvent('prismline:set-theme', { detail: isDark ? 'light' : 'dark' })
          )
        }
      },
      {
        id: 'global-sidebar',
        label: store.sidebarCollapsed ? '展开侧边栏' : '折叠侧边栏',
        icon: <PanelLeft className="w-3.5 h-3.5" />,
        shortcut: 'Ctrl+B',
        onSelect: () => store.toggleSidebar()
      },
      {
        id: 'global-layout',
        label: store.layoutEditMode ? '退出自定义布局' : '自定义布局',
        icon: <LayoutGrid className="w-3.5 h-3.5" />,
        onSelect: () => store.toggleLayoutEditMode()
      },
      { kind: 'separator', id: 'global-sep-settings' },
      {
        id: 'global-settings',
        label: '打开设置',
        icon: <Settings className="w-3.5 h-3.5" />,
        shortcut: 'Ctrl+,',
        onSelect: () => store.setPage('settings')
      }
    ]
  }, [])

  // Intercept WebView2 default browser context menu globally across the app.
  useEffect(() => {
    const onGlobalContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return
      const editable = isEditableTarget(e.target)
      if (editable) {
        openContextMenu(e, buildEditableEntries(editable))
        return
      }
      openContextMenu(e, buildGlobalFallbackEntries())
    }
    document.addEventListener('contextmenu', onGlobalContextMenu)
    return () => {
      document.removeEventListener('contextmenu', onGlobalContextMenu)
    }
  }, [buildEditableEntries, buildGlobalFallbackEntries, openContextMenu])

  useLayoutEffect(() => {
    if (!state.open || !menuRef.current) return
    const rect = menuRef.current.getBoundingClientRect()
    const vw = window.innerWidth || 1280
    const vh = window.innerHeight || 720
    const pad = 8
    const left = Math.max(pad, Math.min(state.x, vw - rect.width - pad))
    const top = Math.max(pad, Math.min(state.y, vh - rect.height - pad))
    setCoords({ left, top })
  }, [state.open, state.x, state.y, state.entries])

  const selectableItems = useMemo(
    () =>
      state.entries.filter(
        (e): e is ContextMenuItem => e.kind !== 'separator' && e.kind !== 'label' && !e.disabled
      ),
    [state.entries]
  )

  useEffect(() => {
    if (!state.open) return
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return
      closeContextMenu()
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        closeContextMenu()
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        if (selectableItems.length === 0) return
        setFocusedIdx((prev) => (prev + 1) % selectableItems.length)
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        if (selectableItems.length === 0) return
        setFocusedIdx((prev) => (prev <= 0 ? selectableItems.length - 1 : prev - 1))
      } else if (e.key === 'Home') {
        e.preventDefault()
        if (selectableItems.length > 0) setFocusedIdx(0)
      } else if (e.key === 'End') {
        e.preventDefault()
        if (selectableItems.length > 0) setFocusedIdx(selectableItems.length - 1)
      } else if (e.key === 'Enter' && focusedIdx >= 0 && selectableItems[focusedIdx]) {
        e.preventDefault()
        const target = selectableItems[focusedIdx]
        closeContextMenu()
        void target.onSelect()
      }
    }
    const handleDismiss = () => closeContextMenu()
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleKey, true)
    window.addEventListener('resize', handleDismiss)
    window.addEventListener('scroll', handleDismiss, true)
    window.addEventListener('blur', handleDismiss)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleKey, true)
      window.removeEventListener('resize', handleDismiss)
      window.removeEventListener('scroll', handleDismiss, true)
      window.removeEventListener('blur', handleDismiss)
    }
  }, [closeContextMenu, focusedIdx, selectableItems, state.open])

  useEffect(() => {
    if (state.open && focusedIdx >= 0) {
      itemRefs.current[focusedIdx]?.focus()
    }
  }, [focusedIdx, state.open])

  const ctxValue = useMemo<ContextMenuApi>(
    () => ({ openContextMenu, closeContextMenu, isOpen: state.open }),
    [openContextMenu, closeContextMenu, state.open]
  )

  let actionCounter = 0
  const menuNode = state.open ? (
    <div
      ref={menuRef}
      role="menu"
      aria-label="上下文操作菜单"
      data-testid="prismline-context-menu"
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      style={{
        position: 'fixed',
        left: `${coords.left}px`,
        top: `${coords.top}px`,
        zIndex: 'var(--z-context-menu)' as unknown as number
      }}
      className="min-w-[208px] max-w-[288px] max-h-[calc(100vh-16px)] overflow-y-auto rounded-xl border border-[var(--line-strong)] bg-[var(--surface-solid)]/95 backdrop-blur-xl shadow-2xl py-1.5 text-xs select-none"
    >
      {state.entries.map((entry) => {
        if (entry.kind === 'separator') {
          return <div key={entry.id} role="separator" className="my-1 h-px bg-[var(--line)]/80" />
        }
        if (entry.kind === 'label') {
          return (
            <div
              key={entry.id}
              className="px-3 py-1 text-[10px] font-semibold tracking-wide text-[var(--muted)] truncate"
            >
              {entry.label}
            </div>
          )
        }
        const myActionIdx = entry.disabled ? -1 : actionCounter++
        const isHighlighted = !entry.disabled && focusedIdx === myActionIdx
        return (
          <button
            key={entry.id}
            ref={(el) => {
              if (myActionIdx >= 0) itemRefs.current[myActionIdx] = el
            }}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            data-testid={`ctx-item-${entry.id}`}
            onMouseEnter={() => {
              if (myActionIdx >= 0) setFocusedIdx(myActionIdx)
            }}
            onClick={() => {
              if (entry.disabled) return
              closeContextMenu()
              void entry.onSelect()
            }}
            className={`w-full px-3 py-1.5 flex items-center justify-between gap-3 text-left border-0 outline-none focus:outline-none focus-visible:outline-none ring-0 focus:ring-0 bg-transparent transition-colors ${
              entry.disabled
                ? 'opacity-45 cursor-not-allowed text-[var(--muted)]'
                : entry.tone === 'danger'
                  ? `cursor-pointer text-[var(--red-ink)] ${isHighlighted ? 'bg-[var(--red-bg)]' : 'hover:bg-[var(--red-bg)]'}`
                  : `cursor-pointer text-[var(--ink)] ${isHighlighted ? 'bg-black/[0.06] dark:bg-white/[0.10]' : 'hover:bg-black/[0.06] dark:hover:bg-white/[0.10]'}`
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <span className="w-4 h-4 flex items-center justify-center shrink-0 text-[var(--muted)]">
                {entry.checked ? <Check className="w-3.5 h-3.5 text-[var(--brand-text)]" /> : entry.icon ?? null}
              </span>
              <span className="truncate font-medium">{entry.label}</span>
            </span>
            {entry.shortcut && (
              <span className="text-[10px] font-mono text-[var(--muted)] shrink-0">
                {entry.shortcut}
              </span>
            )}
          </button>
        )
      })}
    </div>
  ) : null

  return (
    <ContextMenuContext.Provider value={ctxValue}>
      {children}
      {menuNode &&
        (typeof document !== 'undefined' ? createPortal(menuNode, document.body) : menuNode)}
    </ContextMenuContext.Provider>
  )
}
