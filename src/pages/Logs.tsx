import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  ArrowUpToLine,
  Check,
  Copy,
  Download,
  RefreshCw,
  Regex,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X
} from 'lucide-react'
import { CSelect } from '../components/CSelect'
import { useContextMenu } from '../components/ContextMenu'
import { FlagText } from '../components/FlagIcon'
import { Modal } from '../components/Modal'
import { ModuleCustomizerPopover } from '../components/ModuleCustomizerPopover'
import { PageSectionHost } from '../components/PageSectionHost'
import { SegmentedTabs } from '../components/SegmentedTabs'
import { ToggleSwitch } from '../components/ToggleSwitch'
import type { LogCacheSummary } from '../types/sparklex'
import { formatBytes } from '../utils/format'
import {
  DEFAULT_LOG_VISIBLE_FIELDS,
  LOG_FIELD_DEFS,
  parseStructuredCoreLog
} from '../utils/logParser'
import { safeCompileRegex } from '../utils/powerFeatures'
import { useDocumentVisible } from '../hooks/useDocumentVisible'
import { api } from '../services/api'
import { getCachedLogsSnapshot, setCachedLogsSnapshot } from '../services/runtimeWarmCache'
import { useAppStore } from '../store/useAppStore'
import { copyTextWithFallback } from '../utils/clipboard'

export type LogLevelFilter = 'all' | 'error' | 'warn' | 'info' | 'debug'
type ParsedLevel = 'error' | 'warn' | 'info' | 'debug'
type LogSourceTab = 'core' | 'app'

interface ParsedLogEntry {
  key: string
  raw: string
  timeDisplay: string
  level: ParsedLevel
  message: string
  source: LogSourceTab
  fresh: boolean
}

// eslint-disable-next-line no-control-regex
const ANSI_CSI_RE = /\u001b\[[0-9;]*[a-zA-Z]/g

export function stripAnsiSequences(line: string): string {
  return line.replace(ANSI_CSI_RE, '')
}

/**
 * Scrubs subscription tokens, URL basic auth, Bearer credentials, KV secrets, and Windows/Unix usernames
 * before copying or exporting diagnostic logs.
 */
export function sanitizeLogForIssue(text: string): string {
  return text
    .replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^:@/\s]+:[^@/\s]+@/g, '$1***@')
    .replace(
      /([?&](?:token|key|api_?key|secret|password|passwd|pwd|auth|pass|access_token|sub|uuid|sig|signature)=)[^&\s#]+/gi,
      '$1***'
    )
    .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/-]+=*/gi, '$1 ***')
    .replace(
      /\b(controller_secret|access_token|api_?key|password|passwd|secret|token|auth_key)\b\s*([:=])\s*(?:"[^"]*"|'[^']*'|\S+)/gi,
      '$1$2***'
    )
    .replace(/([A-Za-z]:\\+Users\\+)[^\\\r\n\s"]+/gi, '$1<user>')
    .replace(/(\/(?:Users|home)\/)[^/\r\n\s"]+/g, '$1<user>')
}

function normalizeLevel(raw: string): ParsedLevel {
  const lower = raw.trim().toLowerCase()
  if (lower === 'error' || lower === 'err' || lower === 'fatal' || lower === 'panic') {
    return 'error'
  }
  if (lower === 'warn' || lower === 'warning') {
    return 'warn'
  }
  if (lower === 'debug' || lower === 'trace') {
    return 'debug'
  }
  return 'info'
}

function formatTimeHms(isoOrRaw: string): string {
  const parsed = Date.parse(isoOrRaw)
  if (Number.isFinite(parsed)) {
    const d = new Date(parsed)
    return d.toLocaleTimeString('zh-CN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
  }
  return '--:--:--'
}

function parseLogLine(
  rawLine: string,
  index: number,
  source: LogSourceTab,
  seenKeys: Set<string>,
  seedBaseline: boolean
): ParsedLogEntry {
  const clean = stripAnsiSequences(rawLine).trimEnd()
  let working = clean
  let stderrPrefix = false
  if (working.startsWith('[stderr]')) {
    stderrPrefix = true
    working = working.slice('[stderr]'.length).trimStart()
  }

  let timeDisplay = '--:--:--'
  let level: ParsedLevel = stderrPrefix ? 'error' : 'info'
  let message = working

  if (source === 'core') {
    const m1 = working.match(/^time=(?:"([^"]+)"|(\S+))\s+level=(\w+)\s+msg=(.*)$/i)
    if (m1) {
      timeDisplay = formatTimeHms(m1[1] || m1[2] || '')
      level = normalizeLevel(m1[3] || (stderrPrefix ? 'error' : 'info'))
      let msgBody = (m1[4] || '').trim()
      if (msgBody.startsWith('"') && msgBody.endsWith('"')) {
        try {
          msgBody = JSON.parse(msgBody) as string
        } catch {
          msgBody = msgBody.slice(1, -1)
        }
      }
      message = msgBody
    } else {
      const m2 = working.match(/^level=(\w+)\s+msg=(.*)$/i)
      if (m2) {
        level = normalizeLevel(m2[1] || 'info')
        message = (m2[2] || '').trim().replace(/^"(.*)"$/, '$1')
      } else {
        const mBracket = working.match(/^\[(\d{4}-\d{2}-\d{2}T[\d:.]+Z?)\]\s*(.*)$/)
        if (mBracket) {
          timeDisplay = formatTimeHms(mBracket[1])
          message = mBracket[2]
        }
        if (/fatal|error|panic|failed/i.test(working)) level = 'error'
        else if (/warn/i.test(working)) level = 'warn'
        else if (/debug/i.test(working)) level = 'debug'
      }
    }
  } else {
    const mIso = working.match(
      /^\[?(\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2}))\]?\s*(ERROR|WARN|INFO|DEBUG|TRACE)?\s*(.*)$/i
    )
    if (mIso) {
      timeDisplay = formatTimeHms(mIso[1])
      level = normalizeLevel(mIso[2] || (/fatal|error/i.test(mIso[3]) ? 'error' : 'info'))
      message = (mIso[3] || '').trim() || working
    } else if (/fatal|error|failed/i.test(working)) {
      level = 'error'
    } else if (/warn/i.test(working)) {
      level = 'warn'
    }
  }

  const key = `${source}:${index}:${clean}`
  const isFresh = !seedBaseline && !seenKeys.has(clean)
  return { key, raw: clean, timeDisplay, level, message, source, fresh: isFresh }
}

const LOGS_SECTION_DEFS = [
  { id: 'toolbar', label: '日志筛选与控制栏' },
  { id: 'console', label: '日志实时控制台' }
]

export function LogsPage() {
  const { openContextMenu } = useContextMenu()
  const { settings, coreStatus, patchSettings, patchAdvanced, notify } = useAppStore()
  const logVisibleFields = useMemo(() => {
    const raw = settings?.advanced?.logVisibleFields
    return Array.isArray(raw) && raw.length > 0 ? raw : DEFAULT_LOG_VISIBLE_FIELDS
  }, [settings?.advanced?.logVisibleFields])
  const [logFieldOrder, setLogFieldOrder] = useState<string[]>(() => {
    const allIds = LOG_FIELD_DEFS.map((d) => d.id)
    try {
      const saved = window.localStorage.getItem('prismline.logs.fieldOrder')
      if (saved) {
        const parsed = JSON.parse(saved)
        if (Array.isArray(parsed)) {
          const valid = parsed.filter((id): id is string => typeof id === 'string' && allIds.includes(id))
          for (const id of allIds) {
            if (!valid.includes(id)) valid.push(id)
          }
          return valid
        }
      }
    } catch {
      // Ignore storage access errors in restricted webviews.
    }
    const seed = [...logVisibleFields]
    for (const id of allIds) {
      if (!seed.includes(id)) seed.push(id)
    }
    return seed
  })
  const logFieldSet = useMemo(() => new Set(logVisibleFields), [logVisibleFields])
  const effectiveOrderedVisibleFields = useMemo(
    () => logFieldOrder.filter((id) => logFieldSet.has(id)),
    [logFieldOrder, logFieldSet]
  )
  const [tab, setTab] = useState<LogSourceTab>('core')
  const [coreLines, setCoreLines] = useState<string[]>(
    () => getCachedLogsSnapshot()?.coreLines ?? []
  )
  const [appLines, setAppLines] = useState<string[]>(
    () => getCachedLogsSnapshot()?.appLines ?? []
  )
  const [paused, setPaused] = useState(false)
  const [query, setQuery] = useState('')
  const [regexMode, setRegexMode] = useState(false)
  const [autoScrollLock, setAutoScrollLock] = useState(false)
  const [levelFilter, setLevelFilter] = useState<LogLevelFilter>('all')
  const [atTop, setAtTop] = useState(true)
  const [copied, setCopied] = useState(false)
  const [exportedPath, setExportedPath] = useState<string | null>(null)
  const [logSettingsOpen, setLogSettingsOpen] = useState(false)
  const [maxLinesDraft, setMaxLinesDraft] = useState<string>(String(settings?.logMaxLines ?? 1000))
  const [rotateMbDraft, setRotateMbDraft] = useState<string>(String(settings?.logRotateMaxMb ?? 5))
  const [rotateFilesDraft, setRotateFilesDraft] = useState<string>(String(settings?.logRotateMaxFiles ?? 5))
  const [logFontSize, setLogFontSize] = useState<'compact' | 'normal' | 'large'>(() => {
    try {
      const v = window.localStorage.getItem('prismline.logs.fontSize')
      if (v === 'compact' || v === 'large') return v
    } catch {
      // ignore
    }
    return 'normal'
  })
  const [logWrap, setLogWrap] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('prismline.logs.wrap') !== '0'
    } catch {
      return true
    }
  })
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [archiveSummary, setArchiveSummary] = useState<LogCacheSummary | null>(null)
  const [selectedArchive, setSelectedArchive] = useState<string | null>(null)
  const [archiveLines, setArchiveLines] = useState<string[]>([])
  const [archiveLoading, setArchiveLoading] = useState(false)
  const [clearModalOpen, setClearModalOpen] = useState(false)
  const [clearBusy, setClearBusy] = useState(false)

  useEffect(() => {
    setMaxLinesDraft(String(settings?.logMaxLines ?? 1000))
    setRotateMbDraft(String(settings?.logRotateMaxMb ?? 5))
    setRotateFilesDraft(String(settings?.logRotateMaxFiles ?? 5))
  }, [settings?.logMaxLines, settings?.logRotateMaxMb, settings?.logRotateMaxFiles])

  const openArchiveViewer = useCallback(async () => {
    setArchiveOpen(true)
    setArchiveLoading(true)
    try {
      const summary = await api.listLogArchives()
      setArchiveSummary(summary)
      if (summary.archives.length > 0 && !selectedArchive) {
        const first = summary.archives[0].fileName
        setSelectedArchive(first)
        const lines = await api.readLogArchive(first, 500)
        setArchiveLines(lines)
      }
    } catch (e) {
      notify('err', `读取日志归档失败：${String(e)}`)
    } finally {
      setArchiveLoading(false)
    }
  }, [notify, selectedArchive])

  const loadArchiveFile = useCallback(async (fileName: string) => {
    setSelectedArchive(fileName)
    setArchiveLoading(true)
    try {
      const lines = await api.readLogArchive(fileName, 500)
      setArchiveLines(lines)
    } catch (e) {
      notify('err', `读取归档文件失败：${String(e)}`)
    } finally {
      setArchiveLoading(false)
    }
  }, [notify])

  const handleSaveLogPolicy = async () => {
    const maxLines = Math.max(200, Math.min(20000, Math.round(Number(maxLinesDraft) || 1000)))
    const maxMb = Math.max(1, Math.min(100, Math.round(Number(rotateMbDraft) || 5)))
    const maxFiles = Math.max(1, Math.min(50, Math.round(Number(rotateFilesDraft) || 5)))
    try {
      await patchSettings({
        logMaxLines: maxLines,
        logRotateMaxMb: maxMb,
        logRotateMaxFiles: maxFiles
      })
      setMaxLinesDraft(String(maxLines))
      setRotateMbDraft(String(maxMb))
      setRotateFilesDraft(String(maxFiles))
      setLogSettingsOpen(false)
      notify('ok', `日志策略已保存（上限 ${maxLines} 行 · 单文件 ${maxMb} MB · 保留 ${maxFiles} 份）`)
    } catch (e) {
      notify('err', `保存日志策略失败：${String(e)}`)
    }
  }

  const handleScopedClear = async (scope: 'memory' | 'active' | 'all_disk') => {
    setClearBusy(true)
    try {
      const freed = await api.clearLogCache(scope)
      if (scope === 'memory') {
        if (tab === 'core') {
          setCoreLines([])
          setCachedLogsSnapshot({ coreLines: [] })
        } else {
          setAppLines([])
          setCachedLogsSnapshot({ appLines: [] })
        }
      } else {
        setCoreLines([])
        setAppLines([])
        setCachedLogsSnapshot({ coreLines: [], appLines: [] })
      }
      seenKeysRef.current.core.clear()
      seenKeysRef.current.app.clear()
      prevScrollHeightRef.current = 0
      prevNewestKeyRef.current = ''
      setClearModalOpen(false)
      if (scope === 'all_disk') {
        setArchiveSummary({ totalBytes: 0, archiveCount: 0, memoryLines: 0, archives: [] })
        setSelectedArchive(null)
        setArchiveLines([])
      }
      notify(
        'ok',
        scope === 'memory'
          ? '已清空当前内存日志视图'
          : scope === 'active'
            ? '已清空内存与当前活跃日志文件'
            : `已清空全部日志与归档（释放 ${formatBytes(freed)}）`
      )
    } catch (e) {
      notify('err', `清理日志失败：${String(e)}`)
    } finally {
      setClearBusy(false)
    }
  }

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const seenKeysRef = useRef<{ core: Set<string>; app: Set<string> }>({
    core: new Set(),
    app: new Set()
  })
  const seededTabsRef = useRef<{ core: boolean; app: boolean }>({ core: false, app: false })
  const mountedRef = useRef(true)
  const inFlightRef = useRef(false)
  const pendingTabRef = useRef<LogSourceTab | null>(null)
  const prevScrollHeightRef = useRef(0)
  const prevNewestKeyRef = useRef('')
  const prevViewSigRef = useRef('')
  const copiedTimerRef = useRef<number | null>(null)
  const docVisible = useDocumentVisible()
  const prevActiveRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
    }
  }, [])

  const loadLogs = useCallback(async (overrideTab?: LogSourceTab) => {
    const reqTab = overrideTab ?? tab
    if (inFlightRef.current) {
      if (overrideTab) pendingTabRef.current = overrideTab
      return
    }
    inFlightRef.current = true
    try {
      const [core, app] = await Promise.all([
        api.getCoreLogs(),
        reqTab === 'app' ? api.getAppLogs() : Promise.resolve<string[] | null>(null)
      ])
      if (!mountedRef.current) return
      setCachedLogsSnapshot(app !== null ? { coreLines: core, appLines: app } : { coreLines: core })
      setCoreLines(core)
      if (app !== null) setAppLines(app)
    } catch {
      // ignore transient poll failures while core stops
    } finally {
      inFlightRef.current = false
      const pending = pendingTabRef.current
      if (pending && mountedRef.current) {
        pendingTabRef.current = null
        void loadLogs(pending)
      }
    }
  }, [tab])

  useEffect(() => {
    void loadLogs(tab)
  }, [loadLogs, tab])

  useEffect(() => {
    const active = !paused && docVisible
    const justResumed = !prevActiveRef.current && active
    prevActiveRef.current = active
    if (!active) return
    if (justResumed) void loadLogs()
    const timer = setInterval(() => {
      void loadLogs()
    }, 1500)
    return () => clearInterval(timer)
  }, [loadLogs, paused, docVisible])

  useEffect(() => {
    if (viewportRef.current) {
      viewportRef.current.scrollTop = 0
    }
    setAtTop(true)
  }, [tab])

  const maxVisibleLines = Math.max(200, Math.min(20000, settings?.logMaxLines ?? 1000))
  const parsedEntries = useMemo<ParsedLogEntry[]>(() => {
    const rawList = tab === 'core' ? coreLines : appLines
    const sliced = rawList.length > maxVisibleLines ? rawList.slice(-maxVisibleLines) : rawList
    const seedBaseline = !seededTabsRef.current[tab]
    const tabSeen = seenKeysRef.current[tab]
    return sliced.map((line, i) =>
      parseLogLine(line, i, tab, tabSeen, seedBaseline)
    )
  }, [tab, coreLines, appLines, maxVisibleLines])

  useEffect(() => {
    if (parsedEntries.length > 0) {
      seededTabsRef.current[tab] = true
      const tabSeen = seenKeysRef.current[tab]
      if (tabSeen.size > 4000) {
        seenKeysRef.current[tab] = new Set(parsedEntries.slice(-1500).map((e) => e.raw))
      } else {
        for (const e of parsedEntries) {
          tabSeen.add(e.raw)
        }
      }
    }
  }, [parsedEntries, tab])

  const levelCounts = useMemo(() => {
    const counts: Record<LogLevelFilter, number> = {
      all: parsedEntries.length,
      error: 0,
      warn: 0,
      info: 0,
      debug: 0
    }
    for (const e of parsedEntries) {
      counts[e.level] += 1
    }
    return counts
  }, [parsedEntries])

  const compiledRegex = useMemo(
    () => (regexMode ? safeCompileRegex(query, 128, 'i') : { regex: null, error: null }),
    [regexMode, query]
  )

  const filteredNewestFirst = useMemo(() => {
    const q = query.trim().toLowerCase()
    const matched = parsedEntries.filter((e) => {
      if (levelFilter !== 'all' && e.level !== levelFilter) return false
      if (!q) return true
      if (regexMode) {
        if (compiledRegex.error || !compiledRegex.regex) return false
        return compiledRegex.regex.test(e.raw) || compiledRegex.regex.test(e.message)
      }
      return e.raw.toLowerCase().includes(q) || e.message.toLowerCase().includes(q)
    })
    return matched.slice().reverse()
  }, [parsedEntries, query, levelFilter, regexMode, compiledRegex])

  const newestEntryKey = filteredNewestFirst[0]?.raw ?? ''
  const viewSig = `${tab}|${query}|${levelFilter}|${regexMode}`
  useLayoutEffect(() => {
    const vp = viewportRef.current
    if (!vp) return
    const nextScrollHeight = vp.scrollHeight
    const prevScrollHeight = prevScrollHeightRef.current
    const prevNewestKey = prevNewestKeyRef.current
    const sigChanged = prevViewSigRef.current !== viewSig
    if (sigChanged) {
      prevViewSigRef.current = viewSig
      prevScrollHeightRef.current = nextScrollHeight
      prevNewestKeyRef.current = newestEntryKey
      return
    }
    if (
      prevNewestKey &&
      newestEntryKey &&
      newestEntryKey !== prevNewestKey &&
      nextScrollHeight > prevScrollHeight &&
      (autoScrollLock || !atTop)
    ) {
      vp.scrollTop += nextScrollHeight - prevScrollHeight
    } else if (!autoScrollLock && atTop && newestEntryKey !== prevNewestKey) {
      vp.scrollTop = 0
    }
    prevScrollHeightRef.current = nextScrollHeight
    prevNewestKeyRef.current = newestEntryKey
  }, [viewSig, newestEntryKey, filteredNewestFirst.length, autoScrollLock, atTop])

  const buildDiagnosticHeader = useCallback(() => {
    const lines = [
      `=== Prismline Diagnostic Bundle ===`,
      `GeneratedAt: ${new Date().toISOString()}`,
      `CoreRunning: ${coreStatus?.running ? 'true' : 'false'}`,
      `CoreVersion: ${coreStatus?.version ?? 'unknown'}`,
      `CorePID: ${coreStatus?.pid ?? 'none'}`,
      `Mode: ${settings?.proxyMode ?? 'rule'} | LogLevel: ${settings?.advanced?.logLevel ?? 'info'} | MixedPort: ${settings?.mixedPort ?? 17890} | ControllerPort: ${settings?.controllerPort ?? 17897}`,
      `TunEnabled: ${settings?.tunEnabled ? 'true' : 'false'} | SysProxy: ${settings?.systemProxyEnabled ? 'true' : 'false'}`,
      `LastError: ${coreStatus?.lastError ? sanitizeLogForIssue(coreStatus.lastError) : 'none'}`,
      ``
    ]
    return lines.join('\n')
  }, [coreStatus, settings])

  const copySanitizedLogs = async () => {
    const body = filteredNewestFirst
      .map((e) => `[${e.source}] ${sanitizeLogForIssue(e.raw)}`)
      .join('\n')
    const payload = `${buildDiagnosticHeader()}${body}`
    const ok = await copyTextWithFallback(payload)
    if (ok) {
      setCopied(true)
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = window.setTimeout(() => setCopied(false), 2000)
      notify('ok', `已复制 ${filteredNewestFirst.length} 条脱敏日志到剪贴板`)
    } else {
      notify('err', '复制失败，请使用「导出诊断包」')
    }
  }

  const exportDiagnosticBundle = async () => {
    try {
      const [freshCore, freshApp] = await Promise.all([api.getCoreLogs(), api.getAppLogs()])
      const sections = [
        buildDiagnosticHeader(),
        `--- Mihomo Core Logs (${freshCore.length} lines) ---`,
        ...freshCore.map((l) => sanitizeLogForIssue(stripAnsiSequences(l))),
        ``,
        `--- Desktop Startup / App Logs (${freshApp.length} lines) ---`,
        ...freshApp.map((l) => sanitizeLogForIssue(stripAnsiSequences(l)))
      ]
      const savedPath = await api.exportDiagnosticBundle(sections.join('\n'))
      setExportedPath(savedPath)
      notify('ok', `诊断包已保存：${savedPath}`)
    } catch (e) {
      notify('err', String(e))
    }
  }

  const handleClearLogs = async () => {
    try {
      if (tab === 'core') {
        await api.clearCoreLogs()
        setCoreLines([])
        setCachedLogsSnapshot({ coreLines: [] })
      } else {
        await api.clearAppLogs()
        setAppLines([])
        setCachedLogsSnapshot({ appLines: [] })
      }
      seenKeysRef.current[tab].clear()
      prevScrollHeightRef.current = 0
      prevNewestKeyRef.current = ''
      notify('ok', '当前日志视图已清空')
    } catch (e) {
      notify('err', String(e))
    }
  }

  const jumpToLatest = () => {
    if (viewportRef.current) {
      viewportRef.current.scrollTo({ top: 0, behavior: 'smooth' })
    }
    setAtTop(true)
  }

  return (
    <div className="flex flex-col gap-4 h-[calc(100vh-var(--topbar-h)-2.5rem)] min-h-[480px]">
      <PageSectionHost
        pageKey="logs"
        defs={LOGS_SECTION_DEFS}
        toolbarTitle="运行日志页布局"
        rootClassName="flex flex-col flex-1 min-h-0 gap-3"
        className="flex flex-col flex-1 min-h-0 gap-3"
        itemClassNameFn={(id) => (id === 'console' ? 'flex-1 min-h-0 flex flex-col' : 'shrink-0')}
        renderSection={(sectionId) => {
          if (sectionId === 'toolbar') {
            return (
      <div className="sx-card p-3.5 space-y-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {/* Sub-tab Switcher */}
            <SegmentedTabs<LogSourceTab>
              variant="brand"
              size="sm"
              value={tab}
              onChange={(next) => {
                setTab(next)
                setLevelFilter('all')
              }}
              ariaLabel="日志来源"
              testId="logs-source-tabs"
              options={[
                { value: 'core', label: 'Mihomo 内核日志' },
                { value: 'app', label: '桌面启动日志' }
              ]}
            />

            {/* Level Filter Segmented Switch */}
            <SegmentedTabs<LogLevelFilter>
              size="xs"
              role="group"
              value={levelFilter}
              onChange={setLevelFilter}
              ariaLabel="日志级别过滤"
              testId="logs-level-tabs"
              options={[
                { value: 'all', label: `全部 (${levelCounts.all})` },
                { value: 'error', label: `ERROR (${levelCounts.error})` },
                { value: 'warn', label: `WARN (${levelCounts.warn})` },
                { value: 'info', label: `INFO (${levelCounts.info})` },
                { value: 'debug', label: `DEBUG (${levelCounts.debug})` }
              ]}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ModuleCustomizerPopover
              size="sm"
              buttonLabel="日志字段"
              title="日志字段显示与顺序"
              items={LOG_FIELD_DEFS}
              orderedIds={logFieldOrder}
              visibleIds={logVisibleFields}
              onChangeVisible={(next) => {
                const safe = next.length > 0 ? next : ['time', 'level']
                const nextSet = new Set(safe)
                const orderedVisible = logFieldOrder.filter((id) => nextSet.has(id))
                for (const id of safe) {
                  if (!orderedVisible.includes(id)) orderedVisible.push(id)
                }
                void patchAdvanced({ logVisibleFields: orderedVisible }).catch(() => undefined)
              }}
              onChangeOrder={(next) => {
                setLogFieldOrder(next)
                try {
                  window.localStorage.setItem('prismline.logs.fieldOrder', JSON.stringify(next))
                } catch {
                  // Ignore storage errors.
                }
                const visibleOnly = next.filter((id) => logFieldSet.has(id))
                if (visibleOnly.length > 0) {
                  void patchAdvanced({ logVisibleFields: visibleOnly }).catch(() => undefined)
                }
              }}
              onReset={() => {
                const full = LOG_FIELD_DEFS.map((d) => d.id)
                setLogFieldOrder(full)
                try {
                  window.localStorage.removeItem('prismline.logs.fieldOrder')
                } catch {
                  // Ignore storage errors.
                }
                void patchAdvanced({ logVisibleFields: [...DEFAULT_LOG_VISIBLE_FIELDS] }).catch(
                  () => undefined
                )
              }}
              testId="logs-field-customizer"
            />
            {!atTop && (
              <button
                type="button"
                onClick={jumpToLatest}
                className="sx-btn-sm text-xs border-[var(--brand)]/40 bg-[var(--brand-soft)] text-[var(--brand-text)]"
              >
                <ArrowUpToLine className="w-3.5 h-3.5" /> 回到顶部
              </button>
            )}

            <button
              type="button"
              data-testid="logs-autoscroll-toggle"
              aria-pressed={autoScrollLock}
              onClick={() => setAutoScrollLock((v) => !v)}
              className={`sx-btn-sm text-xs ${
                autoScrollLock
                  ? 'border-[var(--brand-line)] bg-[var(--brand-soft)] text-[var(--brand-text)]'
                  : ''
              }`}
            >
              锁定滚动
            </button>

            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              className="sx-btn-sm text-xs"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  paused ? 'bg-[var(--amber-ink)]' : 'bg-[var(--green-ink)] animate-pulse'
                }`}
              />
              {paused ? '自动刷新已暂停' : '自动刷新中'}
            </button>

            <button
              type="button"
              onClick={() => void loadLogs()}
              className="sx-btn-sm text-xs"
            >
              <RefreshCw className="w-3.5 h-3.5" /> 刷新
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[var(--line)]">
          <div className="flex items-center gap-2 flex-1 min-w-[220px]">
            <input
              type="text"
              data-page-search="true"
              aria-label="过滤日志关键字"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={regexMode ? '输入正则表达式（<= 128 字符）...' : '过滤日志关键字...'}
              className="sx-input max-w-md text-sm"
            />
            <button
              type="button"
              data-testid="logs-regex-toggle"
              aria-label="切换正则表达式过滤"
              aria-pressed={regexMode}
              onClick={() => setRegexMode((v) => !v)}
              className={`sx-btn text-xs inline-flex items-center gap-1.5 shrink-0 ${
                regexMode
                  ? 'border-[var(--brand-line)] bg-[var(--brand-soft)] text-[var(--brand-text)]'
                  : ''
              }`}
              title="切换安全正则表达式过滤（最长 128 字符）"
            >
              <Regex className="w-3.5 h-3.5" />
              <span>正则</span>
            </button>
            {query && (
              <button
                type="button"
                aria-label="清空过滤关键字"
                onClick={() => setQuery('')}
                className="sx-btn px-2 text-[var(--muted)] hover:text-[var(--ink)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-[144px] shrink-0">
              <CSelect
                value={settings?.advanced?.logLevel ?? 'info'}
                disabled={!settings}
                ariaLabel="内核日志级别"
                options={[
                  { value: 'silent', label: 'log: silent' },
                  { value: 'error', label: 'log: error' },
                  { value: 'warning', label: 'log: warning' },
                  { value: 'info', label: 'log: info' },
                  { value: 'debug', label: 'log: debug' }
                ]}
                onChange={(next) => {
                  if (!useAppStore.getState().settings) return
                  void patchAdvanced({ logLevel: next as 'silent' | 'error' | 'warning' | 'info' | 'debug' })
                    .then(() => notify('ok', `日志级别已切换为 ${next}`))
                    .catch(() => undefined)
                }}
              />
            </div>
            <button
              type="button"
              data-testid="logs-policy-btn"
              onClick={() => setLogSettingsOpen((v) => !v)}
              className={`sx-btn text-xs inline-flex items-center gap-1.5 ${
                logSettingsOpen ? 'border-[var(--brand-line)] bg-[var(--brand-soft)] text-[var(--brand-text)]' : ''
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" /> 轮转 ({maxVisibleLines})
            </button>
            <button
              type="button"
              data-testid="logs-archives-btn"
              onClick={() => void openArchiveViewer()}
              className="sx-btn text-xs inline-flex items-center gap-1.5"
            >
              <Archive className="w-3.5 h-3.5" /> 归档
            </button>
            <button
              type="button"
              onClick={() => void copySanitizedLogs()}
              className="sx-btn text-xs hover:border-[var(--brand)]"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[var(--green-ink)]" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? '已复制脱敏日志' : '复制脱敏日志'}
            </button>
            <button
              type="button"
              onClick={() => void exportDiagnosticBundle()}
              className="sx-btn sx-btn-primary text-xs"
            >
              <Download className="w-3.5 h-3.5" /> 导出诊断包
            </button>
            <button
              type="button"
              data-testid="logs-clear-btn"
              onClick={() => {
                void api.listLogArchives().then(setArchiveSummary).catch(() => undefined)
                setClearModalOpen(true)
              }}
              className="sx-btn text-xs text-[var(--red-ink)] hover:bg-[var(--red-bg)]"
            >
              <Trash2 className="w-3.5 h-3.5" /> 清空
            </button>
          </div>
        </div>

        {tab === 'core' && settings?.advanced?.logLevel === 'silent' && (
          <div className="px-3 py-2 rounded-[9px] bg-[var(--amber-bg)] text-[var(--amber-ink)] text-xs">
            当前内核日志等级为 silent，Mihomo 不会输出常规路由记录；可直接在上方「内核日志级别」切换为 info 或 debug。
          </div>
        )}

        {regexMode && compiledRegex.error && (
          <div
            role="alert"
            data-testid="logs-regex-error"
            className="px-3 py-2 rounded-[9px] bg-[var(--red-bg)] text-[var(--red-ink)] text-xs"
          >
            {compiledRegex.error}
          </div>
        )}

        {logSettingsOpen && (
          <div className="sx-card-subtle p-3 flex flex-wrap items-end gap-3 text-xs" data-testid="logs-policy-panel">
            <label className="space-y-1">
              <div className="text-[11px] text-[var(--muted)]">最大保留行数（200–20000）</div>
              <input
                type="number"
                min={200}
                max={20000}
                step={100}
                value={maxLinesDraft}
                onChange={(e) => setMaxLinesDraft(e.target.value)}
                className="sx-input w-32 font-mono text-xs"
              />
            </label>
            <label className="space-y-1">
              <div className="text-[11px] text-[var(--muted)]">单文件轮转上限 (MB)</div>
              <input
                type="number"
                min={1}
                max={100}
                value={rotateMbDraft}
                onChange={(e) => setRotateMbDraft(e.target.value)}
                className="sx-input w-28 font-mono text-xs"
              />
            </label>
            <label className="space-y-1">
              <div className="text-[11px] text-[var(--muted)]">归档保留份数</div>
              <input
                type="number"
                min={1}
                max={50}
                value={rotateFilesDraft}
                onChange={(e) => setRotateFilesDraft(e.target.value)}
                className="sx-input w-24 font-mono text-xs"
              />
            </label>
            <div className="space-y-1">
              <div className="text-[11px] text-[var(--muted)]">显示字号</div>
              <SegmentedTabs<'compact' | 'normal' | 'large'>
                size="xs"
                value={logFontSize}
                onChange={(v) => {
                  setLogFontSize(v)
                  try {
                    window.localStorage.setItem('prismline.logs.fontSize', v)
                  } catch {
                    // ignore
                  }
                }}
                options={[
                  { value: 'compact', label: '紧凑' },
                  { value: 'normal', label: '标准' },
                  { value: 'large', label: '大号' }
                ]}
                ariaLabel="日志字号"
              />
            </div>
            <div className="sx-ctrl-pill-sm h-8">
              <ToggleSwitch
                checked={logWrap}
                onChange={(v) => {
                  setLogWrap(v)
                  try {
                    window.localStorage.setItem('prismline.logs.wrap', v ? '1' : '0')
                  } catch {
                    // ignore
                  }
                }}
                ariaLabel="自动换行"
              />
              <span>自动换行</span>
            </div>
            <button
              type="button"
              className="sx-btn sx-btn-primary text-xs ml-auto"
              onClick={() => void handleSaveLogPolicy()}
            >
              保存策略
            </button>
          </div>
        )}

        {exportedPath && (
          <div className="px-3 py-2 rounded-[9px] bg-[var(--brand-soft)] text-[var(--brand-text)] text-xs flex items-center gap-2 font-mono break-all">
            <ShieldCheck className="w-4 h-4 shrink-0" /> 已安全脱敏并导出诊断日志：{exportedPath}
          </div>
        )}
      </div>
            )
          }

          if (sectionId === 'console') {
            return (
      <div className="sx-card overflow-hidden flex-1 min-h-0 flex flex-col">
        <div
          ref={viewportRef}
          onScroll={(e) => {
            const top = e.currentTarget.scrollTop
            setAtTop(top < 48)
          }}
          className={`flex-1 min-h-0 overflow-y-auto divide-y divide-[var(--line)]/60 font-mono leading-relaxed ${
            logFontSize === 'compact'
              ? 'sx-log-row-compact'
              : logFontSize === 'large'
                ? 'sx-log-row-large'
                : 'sx-log-row-normal'
          } ${logWrap ? '' : 'overflow-x-auto whitespace-nowrap'}`}
        >
          {filteredNewestFirst.length === 0 ? (
            <div className="p-10 text-center text-sm text-[var(--muted)] font-sans">
              暂无匹配日志输出（启动内核或调整等级/关键字过滤后将自动记录）
            </div>
          ) : (
            filteredNewestFirst.map((entry) => {
              const badgeCls =
                entry.level === 'error'
                  ? 'bg-[var(--red-bg)] text-[var(--red-ink)]'
                  : entry.level === 'warn'
                    ? 'bg-[var(--amber-bg)] text-[var(--amber-ink)]'
                    : entry.level === 'debug'
                      ? 'bg-[var(--surface-2)] text-[var(--muted)]'
                      : 'bg-[var(--brand-soft)] text-[var(--brand-text)]'
              const textCls =
                entry.level === 'error'
                  ? 'text-[var(--red-ink)]'
                  : entry.level === 'warn'
                    ? 'text-[var(--amber-ink)]'
                    : 'text-[var(--ink)]'
              const structured =
                entry.source === 'core' ? parseStructuredCoreLog(entry.message || entry.raw) : null
              const fieldOrder = effectiveOrderedVisibleFields

              return (
                <div
                  key={entry.key}
                  onContextMenu={(e) => {
                    openContextMenu(e, [
                      { kind: 'label', id: `lg-hdr-${entry.key}`, label: `日志 · ${entry.level.toUpperCase()}` },
                      {
                        id: `lg-copy-${entry.key}`,
                        label: '复制日志条目',
                        icon: <Copy className="w-3.5 h-3.5" />,
                        onSelect: () => {
                          void copyTextWithFallback(entry.raw).then((ok) => {
                            if (ok) notify('ok', '已复制日志条目')
                          })
                        }
                      },
                      {
                        id: `lg-filter-${entry.key}`,
                        label: `仅看 ${entry.level.toUpperCase()} 级别`,
                        onSelect: () => setLevelFilter(entry.level)
                      },
                      {
                        id: `lg-filter-all-${entry.key}`,
                        label: '显示全部级别',
                        onSelect: () => setLevelFilter('all')
                      },
                      { kind: 'separator', id: `lg-sep-${entry.key}` },
                      {
                        id: `lg-clear-${entry.key}`,
                        label: '清空当前日志',
                        icon: <Trash2 className="w-3.5 h-3.5" />,
                        tone: 'danger',
                        onSelect: () => void handleClearLogs()
                      }
                    ])
                  }}
                  className={`px-3.5 py-2 flex items-start gap-x-2 gap-y-1 hover:bg-[var(--surface-2)]/60 ${
                    logWrap ? 'flex-wrap' : 'flex-nowrap'
                  } ${
                    entry.fresh ? 'sx-log-fresh-in' : ''
                  }`}
                >
                  {structured ? (
                    fieldOrder.map((fid) => {
                      switch (fid) {
                        case 'time':
                          return (
                            <span key="time" className="text-[12px] text-[var(--muted)] shrink-0 num pt-0.5">
                              {entry.timeDisplay}
                            </span>
                          )
                        case 'source':
                          return (
                            <span
                              key="source"
                              className="text-[11px] w-[42px] text-center px-1 py-0.5 rounded bg-[var(--surface-2)] text-[var(--ink-2)] shrink-0 uppercase"
                            >
                              {entry.source === 'core' ? 'CORE' : 'APP'}
                            </span>
                          )
                        case 'level':
                          return (
                            <span
                              key="level"
                              className={`text-[11px] w-[48px] text-center px-1 py-0.5 rounded font-semibold uppercase shrink-0 ${badgeCls}`}
                            >
                              {entry.level}
                            </span>
                          )
                        case 'protocol':
                          return structured.protocol ? (
                            <span
                              key="protocol"
                              className={`text-[11px] px-1.5 py-0.5 rounded font-semibold shrink-0 ${
                                structured.protocol === 'UDP'
                                  ? 'bg-[var(--amber-bg)] text-[var(--amber-ink)]'
                                  : structured.protocol === 'DNS'
                                    ? 'bg-[var(--secondary-soft)] text-[var(--secondary-text)]'
                                    : 'bg-[var(--brand-soft)] text-[var(--brand-text)]'
                              }`}
                            >
                              {structured.protocol}
                            </span>
                          ) : null
                        case 'src':
                          return structured.src ? (
                            <span key="src" className="text-[12.5px] text-[var(--ink-2)] break-all">
                              {structured.src}
                            </span>
                          ) : null
                        case 'arrow':
                          return logFieldSet.has('src') &&
                            logFieldSet.has('dst') &&
                            structured.src &&
                            structured.dst ? (
                            <span key="arrow" className="text-[12px] text-[var(--muted)] shrink-0">
                              →
                            </span>
                          ) : null
                        case 'dst':
                          return structured.dst ? (
                            <span key="dst" className="text-[12.5px] font-medium text-[var(--ink)] break-all">
                              {structured.dst}
                            </span>
                          ) : null
                        case 'rule':
                          return structured.rule ? (
                            <span
                              key="rule"
                              className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--green-bg)] text-[var(--green-ink)] break-all"
                            >
                              {structured.rule}
                            </span>
                          ) : null
                        case 'processPath':
                          return structured.processPath ? (
                            <span
                              key="processPath"
                              className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--surface-2)] text-[var(--muted)] break-all"
                            >
                              {structured.processPath}
                            </span>
                          ) : null
                        case 'group':
                          return structured.group ? (
                            <span
                              key="group"
                              className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--secondary-soft)] text-[var(--secondary-text)] inline-flex items-center gap-1 max-w-full"
                            >
                              <FlagText text={structured.group} inferMissingFlag size="xs" />
                            </span>
                          ) : null
                        case 'node':
                          return structured.node ? (
                            <span
                              key="node"
                              className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--brand-soft)] text-[var(--brand-text)] inline-flex items-center gap-1 max-w-full"
                            >
                              <FlagText text={structured.node} inferMissingFlag size="xs" />
                            </span>
                          ) : null
                        default:
                          return null
                      }
                    })
                  ) : (
                    <>
                      {logFieldSet.has('time') && (
                        <span className="text-[12px] text-[var(--muted)] shrink-0 num pt-0.5">
                          {entry.timeDisplay}
                        </span>
                      )}
                      {logFieldSet.has('source') && (
                        <span className="text-[12px] w-[42px] text-center px-1 py-0.5 rounded bg-[var(--surface-2)] text-[var(--muted)] shrink-0 uppercase">
                          {entry.source === 'core' ? 'CORE' : 'APP'}
                        </span>
                      )}
                      {logFieldSet.has('level') && (
                        <span className={`text-[12px] w-[52px] text-center px-1 py-0.5 rounded font-semibold uppercase shrink-0 ${badgeCls}`}>
                          {entry.level}
                        </span>
                      )}
                      <span className={`break-all leading-relaxed flex-1 ${textCls}`}>
                        <FlagText text={entry.message || entry.raw} inferMissingFlag={false} size="xs" />
                      </span>
                    </>
                  )}
                </div>
              )
            })
          )}
        </div>
      </div>
            )
          }

          return null
        }}
      />

      {/* Log Archive Viewer Modal */}
      <Modal
        open={archiveOpen}
        title="历史日志归档"
        subtitle={
          archiveSummary
            ? `共 ${archiveSummary.archiveCount} 份归档 · 磁盘占用 ${formatBytes(archiveSummary.totalBytes)}`
            : '自动在超过行数或体积上限时轮转归档'
        }
        onClose={() => setArchiveOpen(false)}
        widthClass="max-w-4xl"
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs" data-testid="logs-archive-modal">
          <div className="space-y-1.5 max-h-[52vh] overflow-y-auto pr-1">
            {archiveSummary?.archives.length ? (
              archiveSummary.archives.map((a) => (
                <button
                  key={a.fileName}
                  type="button"
                  onClick={() => void loadArchiveFile(a.fileName)}
                  className={`w-full text-left rounded-lg border px-2.5 py-2 cursor-pointer transition-colors ${
                    selectedArchive === a.fileName
                      ? 'bg-[var(--brand-soft)] border-[var(--brand-line)] text-[var(--brand-text)]'
                      : 'bg-[var(--surface-2)]/50 border-[var(--line)] text-[var(--ink-2)] hover:border-[var(--brand-line)]'
                  }`}
                >
                  <div className="font-mono text-[11px] truncate font-medium">{a.fileName}</div>
                  <div className="text-[10px] text-[var(--muted)] mt-0.5 num flex justify-between gap-2">
                    <span>
                      {a.source === 'core'
                        ? '内核'
                        : a.source === 'app'
                          ? '启动'
                          : a.source === 'diagnostic'
                            ? '诊断'
                            : '其他'}
                    </span>
                    <span>{formatBytes(a.sizeBytes)}</span>
                  </div>
                </button>
              ))
            ) : (
              <div className="text-[var(--muted)] py-6 text-center">暂无轮转归档文件</div>
            )}
          </div>
          <div className="md:col-span-2 rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/40 p-3 max-h-[52vh] overflow-auto font-mono text-[11px] leading-relaxed">
            {archiveLoading ? (
              <div className="text-[var(--muted)] py-6 text-center">正在读取归档内容...</div>
            ) : archiveLines.length > 0 ? (
              archiveLines.map((line, i) => (
                <div key={i} className="whitespace-pre-wrap break-all py-0.5 border-b border-[var(--line)]/40 last:border-0">
                  {line}
                </div>
              ))
            ) : (
              <div className="text-[var(--muted)] py-6 text-center">请在左侧选择一份归档文件预览</div>
            )}
          </div>
        </div>
      </Modal>

      {/* Scoped Log Cache Clear Modal */}
      <Modal
        open={clearModalOpen}
        title="清空日志缓存"
        subtitle={
          archiveSummary
            ? `磁盘归档 ${archiveSummary.archiveCount} 份（${formatBytes(archiveSummary.totalBytes)}）· 内存缓冲 ${coreLines.length + appLines.length} 行`
            : '选择需要清理的日志范围'
        }
        onClose={() => {
          if (!clearBusy) setClearModalOpen(false)
        }}
        widthClass="max-w-md"
      >
        <div className="space-y-2.5 text-xs" data-testid="logs-clear-modal">
          <button
            type="button"
            disabled={clearBusy}
            onClick={() => void handleScopedClear('memory')}
            className="w-full text-left rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/50 hover:border-[var(--brand-line)] p-3 cursor-pointer transition-colors"
          >
            <div className="font-semibold text-[var(--ink)]">仅清空当前内存视图</div>
            <div className="text-[11px] text-[var(--muted)] mt-0.5">保留磁盘活跃日志与所有轮转归档，适合临时清屏观察新流量</div>
          </button>
          <button
            type="button"
            disabled={clearBusy}
            onClick={() => void handleScopedClear('active')}
            className="w-full text-left rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/50 hover:border-[var(--brand-line)] p-3 cursor-pointer transition-colors"
          >
            <div className="font-semibold text-[var(--ink)]">清空内存 + 活跃日志文件</div>
            <div className="text-[11px] text-[var(--muted)] mt-0.5">重置当前 mihomo.log 与 startup.log，保留历史归档</div>
          </button>
          <button
            type="button"
            disabled={clearBusy}
            onClick={() => void handleScopedClear('all_disk')}
            className="w-full text-left rounded-xl border border-[var(--red)]/35 bg-[var(--red-bg)]/60 hover:bg-[var(--red-bg)] p-3 cursor-pointer transition-colors"
          >
            <div className="font-semibold text-[var(--red-ink)]">清空全部内存、活跃日志与历史归档</div>
            <div className="text-[11px] text-[var(--red-ink)]/80 mt-0.5">彻底释放磁盘日志缓存空间，此操作不可恢复</div>
          </button>
        </div>
      </Modal>
    </div>
  )
}
