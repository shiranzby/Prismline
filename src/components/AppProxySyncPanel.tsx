import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type {
  AppProxySyncAppView,
  AppProxySyncEntryView,
  AppProxySyncSnapshot,
  CustomAppProxyConfig
} from '../types/sparklex'
import { CSelect, type CSelectOption } from './CSelect'
import { Modal } from './Modal'
import { ToggleSwitch } from './ToggleSwitch'

const CUSTOM_SYNC_FORMAT_OPTIONS: CSelectOption[] = [
  { value: 'json_field', label: 'JSON / JSONC 字段（如 VS Code）' },
  { value: 'ini_proxy', label: 'INI 键值（如 .gitconfig / .npmrc）' },
  { value: 'ps1_env', label: 'PowerShell 环境变量 (.ps1)' },
  { value: 'env', label: '.env 环境变量文件' },
  { value: 'cmd', label: 'CMD 批处理脚本 (.cmd)' },
  { value: 'vbs', label: 'VBS 启动脚本 (.vbs)' }
]

const CUSTOM_APP_PRESETS: ReadonlyArray<{
  label: string
  path: string
  format: CustomAppProxyConfig['format']
  jsonKeyPath: string
  processNames: string
}> = [
  {
    label: 'Git',
    path: '%USERPROFILE%\\.gitconfig',
    format: 'ini_proxy',
    jsonKeyPath: '',
    processNames: 'git.exe'
  },
  {
    label: 'npm',
    path: '%USERPROFILE%\\.npmrc',
    format: 'ini_proxy',
    jsonKeyPath: '',
    processNames: 'node.exe'
  },
  {
    label: 'VS Code',
    path: '%APPDATA%\\Code\\User\\settings.json',
    format: 'json_field',
    jsonKeyPath: 'http.proxy',
    processNames: 'Code.exe'
  },
  {
    label: 'Cursor',
    path: '%APPDATA%\\Cursor\\User\\settings.json',
    format: 'json_field',
    jsonKeyPath: 'http.proxy',
    processNames: 'Cursor.exe'
  }
]

export function syncStateBadgeMeta(
  state: AppProxySyncAppView['proxySyncState'] | AppProxySyncEntryView['state']
): { label: string; className: string } {
  switch (state) {
    case 'synced':
      return {
        label: '代理已同步',
        className: 'bg-[var(--green-bg)] text-[var(--green-ink)]'
      }
    case 'drifted':
      return {
        label: '端口漂移',
        className: 'bg-[var(--amber-bg)] text-[var(--amber-ink)]'
      }
    case 'custom_external':
      return {
        label: '自定义外部代理',
        className: 'bg-[var(--brand-soft)] text-[var(--brand-text)]'
      }
    case 'error':
    case 'parse_error':
      return {
        label: '配置解析异常',
        className: 'bg-[var(--red-bg)] text-[var(--red-ink)]'
      }
    case 'unmanaged':
      return {
        label: '未托管',
        className: 'bg-[var(--surface-2)] text-[var(--muted)]'
      }
    default:
      return {
        label: '未发现配置',
        className: 'bg-[var(--surface-2)] text-[var(--muted)]'
      }
  }
}

export function processStatusBadgeMeta(state: AppProxySyncAppView['processStatus']['state']): {
  label: string
  className: string
} {
  switch (state) {
    case 'active_on_target':
      return {
        label: '运行中 · 当前端口',
        className: 'bg-[var(--green-bg)] text-[var(--green-ink)]'
      }
    case 'needs_restart':
      return {
        label: '需手动重启',
        className: 'bg-[var(--amber-bg)] text-[var(--amber-ink)]'
      }
    case 'unconfirmed':
      return {
        label: '运行中 · 待确认',
        className: 'bg-[var(--surface-2)] text-[var(--ink-2)]'
      }
    default:
      return {
        label: '未运行',
        className: 'bg-[var(--surface-2)] text-[var(--muted)]'
      }
  }
}

export function ThreeStageBadges({
  ruleConfigured,
  proxySyncState,
  trafficHit,
  verifiedHits,
  activeConnections,
  compact = false
}: {
  ruleConfigured: boolean
  proxySyncState: AppProxySyncAppView['proxySyncState']
  trafficHit: boolean
  verifiedHits: number
  activeConnections: number
  compact?: boolean
}) {
  const syncMeta = syncStateBadgeMeta(proxySyncState)
  const hitLabel = trafficHit
    ? compact
      ? '实际流量已命中'
      : `实际流量已命中${verifiedHits > 0 ? ` (${verifiedHits})` : activeConnections > 0 ? ` (活跃 ${activeConnections})` : ''}`
    : '待真实流量命中'

  return (
    <div className="inline-flex flex-wrap items-center gap-1" data-testid="three-stage-badges">
      <span
        className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
          ruleConfigured
            ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
            : 'bg-[var(--surface-2)] text-[var(--muted)]'
        }`}
      >
        {ruleConfigured ? '规则已配置' : '未配规则'}
      </span>
      <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${syncMeta.className}`}>
        {syncMeta.label}
      </span>
      <span
        className={`text-[10px] px-1.5 py-0.5 rounded font-medium num ${
          trafficHit
            ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
            : 'bg-[var(--surface-2)] text-[var(--muted)]'
        }`}
      >
        {hitLabel}
      </span>
    </div>
  )
}

interface AppProxySyncPanelProps {
  snapshot: AppProxySyncSnapshot | null
  loading: boolean
  syncing: boolean
  onRefresh: () => void
  onSyncAll: () => void
  onSyncApp: (appId: string) => void
  onToggleAutoSync: (enabled: boolean) => void
  onToggleAppManaged: (appId: string, managed: boolean) => void
  onToggleEntryManaged: (entryId: string, managed: boolean) => void
  onSaveCustomApp?: (item: CustomAppProxyConfig) => Promise<void>
  onDeleteCustomApp?: (id: string) => Promise<void>
  onNavigateConnections?: (processHint: string) => void
}

export function AppProxySyncPanel({
  snapshot,
  loading,
  syncing,
  onRefresh,
  onSyncAll,
  onSyncApp,
  onToggleAutoSync,
  onToggleAppManaged,
  onToggleEntryManaged,
  onSaveCustomApp,
  onDeleteCustomApp,
  onNavigateConnections
}: AppProxySyncPanelProps) {
  const [expanded, setExpanded] = useState(false)
  const [autoExpandedOnce, setAutoExpandedOnce] = useState(false)
  const [customModalOpen, setCustomModalOpen] = useState(false)
  const [customLabel, setCustomLabel] = useState('')
  const [customPath, setCustomPath] = useState('')
  const [customFormat, setCustomFormat] = useState<CustomAppProxyConfig['format']>('json_field')
  const [customJsonKey, setCustomJsonKey] = useState('http.proxy')
  const [customProcesses, setCustomProcesses] = useState('')
  const [customError, setCustomError] = useState<string | null>(null)
  const [customSaving, setCustomSaving] = useState(false)
  const [confirmDeleteCustom, setConfirmDeleteCustom] = useState<{ id: string; label: string } | null>(null)
  const [deletingCustom, setDeletingCustom] = useState(false)

  const handleOpenCustomModal = () => {
    setCustomError(null)
    setCustomLabel('')
    setCustomPath('')
    setCustomFormat('json_field')
    setCustomJsonKey('http.proxy')
    setCustomProcesses('')
    setCustomModalOpen(true)
  }

  const handleSubmitCustomApp = async () => {
    if (!onSaveCustomApp) return
    if (!customLabel.trim()) {
      setCustomError('请填写应用名称')
      return
    }
    if (!customPath.trim()) {
      setCustomError('请填写配置文件路径')
      return
    }
    setCustomError(null)
    setCustomSaving(true)
    try {
      await onSaveCustomApp({
        id: '',
        appId: '',
        label: customLabel.trim(),
        path: customPath.trim(),
        format: customFormat,
        jsonKeyPath: customFormat === 'json_field' ? customJsonKey.trim() || 'proxy' : null,
        processNames: customProcesses
          .split(/[,，\s]+/)
          .map((s) => s.trim())
          .filter(Boolean),
        enabled: true
      })
      setCustomModalOpen(false)
      setExpanded(true)
    } catch (e) {
      setCustomError(String(e))
    } finally {
      setCustomSaving(false)
    }
  }

  const driftedCount =
    snapshot?.apps.filter((a) => a.proxySyncState === 'drifted').length ?? 0
  const errorCount =
    snapshot?.apps.filter((a) => a.proxySyncState === 'error').length ?? 0
  const needsRestartCount =
    snapshot?.apps.filter((a) => a.processStatus.state === 'needs_restart').length ?? 0
  const syncedCount =
    snapshot?.apps.filter((a) => a.proxySyncState === 'synced').length ?? 0

  useEffect(() => {
    if (!snapshot || autoExpandedOnce) return
    if (
      snapshot.startupDriftDetected ||
      driftedCount > 0 ||
      errorCount > 0 ||
      needsRestartCount > 0
    ) {
      setExpanded(true)
      setAutoExpandedOnce(true)
    }
  }, [snapshot, autoExpandedOnce, driftedCount, errorCount, needsRestartCount])

  return (
    <div className="sx-card overflow-hidden" data-testid="app-proxy-sync-panel">
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2 bg-transparent border-0 p-0 text-left cursor-pointer min-w-0"
          aria-expanded={expanded}
        >
          {expanded ? (
            <ChevronDown className="w-4 h-4 text-[var(--muted)] shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[var(--muted)] shrink-0" />
          )}
          <ShieldCheck className="w-4 h-4 text-[var(--brand)] shrink-0" />
          <span className="text-sm font-semibold text-[var(--ink)]">
            应用代理配置自动同步
          </span>
          {snapshot && (
            <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--surface-2)] text-[var(--ink-2)] font-mono num">
              :{snapshot.effectivePort}
            </span>
          )}
          {driftedCount > 0 && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--amber-bg)] text-[var(--amber-ink)] font-medium num">
              漂移 {driftedCount}
            </span>
          )}
          {errorCount > 0 && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--red-bg)] text-[var(--red-ink)] font-medium num">
              异常 {errorCount}
            </span>
          )}
          {needsRestartCount > 0 && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--amber-bg)] text-[var(--amber-ink)] font-medium num">
              待重启 {needsRestartCount}
            </span>
          )}
          {driftedCount === 0 && errorCount === 0 && syncedCount > 0 && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--green-bg)] text-[var(--green-ink)] font-medium num inline-flex items-center gap-0.5">
              <CheckCircle2 className="w-3 h-3" />
              <span>已同步 {syncedCount}</span>
            </span>
          )}
        </button>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="sx-ctrl-pill">
            <span>端口变更自动同步</span>
            <ToggleSwitch
              checked={snapshot?.autoSyncOnPortChange ?? true}
              ariaLabel="端口变更自动同步已托管应用"
              testId="auto-sync-port-toggle"
              onChange={(checked) => onToggleAutoSync(checked)}
            />
          </div>
          <button
            type="button"
            className="sx-btn text-xs"
            disabled={loading || syncing}
            onClick={onRefresh}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>刷新检测</span>
          </button>
          {onSaveCustomApp && (
            <button
              type="button"
              className="sx-btn text-xs"
              data-testid="sync-add-custom-app-btn"
              onClick={handleOpenCustomModal}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>自定义应用配置</span>
            </button>
          )}
          <button
            type="button"
            className="sx-btn sx-btn-primary text-xs"
            disabled={syncing || !snapshot}
            onClick={onSyncAll}
          >
            <span>{syncing ? '同步中...' : '同步已托管配置'}</span>
          </button>
        </div>
      </div>

      {snapshot?.startupDriftSummary && (
        <div
          data-testid="startup-drift-banner"
          className="mx-4 mb-3 px-3 py-2 rounded-[var(--radius)] bg-[var(--amber-bg)] text-[var(--amber-ink)] border border-[var(--amber)]/35 text-xs flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{snapshot.startupDriftSummary}（仅只读提示，勾选托管后点击同步才会修改）</span>
        </div>
      )}

      {expanded && (
        <div className="px-4 pb-4 space-y-2.5 border-t border-[var(--line)] pt-3">
          <div className="text-[11px] text-[var(--muted)] leading-relaxed">
            仅对显式开启托管且指向本机回环地址的配置项做局部端口替换；写前自动创建时间戳备份并保留原编码/BOM/换行/注释/其他字段，写后回读校验失败自动回滚。不会强制结束任何运行中进程。
          </div>

          {!snapshot ? (
            <div className="py-6 text-center text-xs text-[var(--muted)]">
              {loading ? '正在检测已安装客户端代理配置...' : '尚未获取应用代理同步状态'}
            </div>
          ) : (
            <div className="space-y-2">
              {snapshot.apps.map((app) => {
                const procMeta = processStatusBadgeMeta(app.processStatus.state)
                const existingEntries = app.entries.filter((e) => e.exists)
                return (
                  <div
                    key={app.appId}
                    data-testid={`sync-app-row-${app.appId}`}
                    className="sx-card-subtle p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="text-xs font-semibold text-[var(--ink)]">
                          {app.appLabel}
                        </span>
                        <ThreeStageBadges
                          ruleConfigured={app.ruleConfigured}
                          proxySyncState={app.proxySyncState}
                          trafficHit={app.trafficHit}
                          verifiedHits={app.verifiedHits}
                          activeConnections={app.activeConnections}
                        />
                        <span
                          title={app.processStatus.detail}
                          className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${procMeta.className}`}
                        >
                          {procMeta.label}
                          {app.processStatus.stalePorts.length > 0
                            ? ` (:${app.processStatus.stalePorts.join(', :')})`
                            : ''}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {app.processStatus.state !== 'not_running' && onNavigateConnections && (
                          <button
                            type="button"
                            className="px-2 py-0.5 rounded text-[11px] border border-[var(--line)] bg-[var(--surface)] text-[var(--ink-2)] hover:border-[var(--brand)] cursor-pointer"
                            onClick={() => onNavigateConnections(app.appId)}
                          >
                            查看连接
                          </button>
                        )}
                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-2)]">
                          <span>托管</span>
                          <ToggleSwitch
                            checked={app.managed}
                            ariaLabel={`托管 ${app.appLabel} 代理配置`}
                            testId={`sync-app-toggle-${app.appId}`}
                            onChange={(checked) => onToggleAppManaged(app.appId, checked)}
                          />
                        </div>
                        <button
                          type="button"
                          className="sx-btn text-[11px] py-1 px-2.5"
                          disabled={!app.managed || syncing || existingEntries.length === 0}
                          onClick={() => onSyncApp(app.appId)}
                        >
                          同步此应用
                        </button>
                        {app.isCustom && app.customEntryId && onDeleteCustomApp && (
                          <button
                            type="button"
                            className="sx-btn px-2 py-1 text-[11px] text-[var(--red-ink)] hover:border-[var(--red)]"
                            aria-label={`删除自定义应用 ${app.appLabel}`}
                            onClick={() =>
                              setConfirmDeleteCustom({
                                id: app.customEntryId!,
                                label: app.appLabel
                              })
                            }
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    {app.processStatus.state === 'needs_restart' && (
                      <div className="text-[11px] text-[var(--amber-ink)] bg-[var(--amber-bg)]/60 border border-[var(--amber)]/25 rounded px-2.5 py-1">
                        {app.processStatus.detail}（PID: {app.processStatus.pids.join(', ')}）
                      </div>
                    )}

                    {existingEntries.length === 0 ? (
                      <div className="text-[11px] text-[var(--muted)]">
                        未在本机发现该客户端的本地代理配置文件
                      </div>
                    ) : (
                      <div className="space-y-1.5 pt-1 border-t border-[var(--line)]/70">
                        {existingEntries.map((entry) => {
                          const em = syncStateBadgeMeta(entry.state)
                          return (
                            <div
                              key={entry.id}
                              data-testid={`sync-entry-${entry.id}`}
                              className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-2 py-1.5 rounded bg-[var(--surface)]/70"
                            >
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <FileCode2 className="w-3 h-3 text-[var(--muted)] shrink-0" />
                                  <span className="font-medium text-[var(--ink)]">{entry.label}</span>
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${em.className}`}
                                  >
                                    {entry.state === 'custom_external'
                                      ? '自定义外部代理（已跳过）'
                                      : em.label}
                                  </span>
                                  {entry.detectedPort !== null && (
                                    <span className="font-mono text-[10px] text-[var(--muted)] num">
                                      :{entry.detectedPort}
                                      {entry.detectedPort !== entry.targetPort
                                        ? ` → :${entry.targetPort}`
                                        : ''}
                                    </span>
                                  )}
                                </div>
                                <div className="font-mono text-[10px] text-[var(--muted)] break-all">
                                  {entry.displayPath}
                                </div>
                                {entry.lastBackupPath && (
                                  <div className="text-[10px] text-[var(--muted)] break-all">
                                    最近备份：{entry.lastBackupPath}
                                  </div>
                                )}
                                {entry.lastError && (
                                  <div className="text-[10px] text-[var(--red-ink)] break-words">
                                    错误：{entry.lastError}
                                  </div>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="text-[10px] text-[var(--muted)]">参与同步</span>
                                <ToggleSwitch
                                  checked={entry.managed}
                                  disabled={!app.managed}
                                  ariaLabel={`同步配置项 ${entry.label}`}
                                  testId={`sync-entry-toggle-${entry.id}`}
                                  onChange={(checked) => onToggleEntryManaged(entry.id, checked)}
                                />
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      <Modal
        open={customModalOpen}
        onClose={() => setCustomModalOpen(false)}
        title="添加自定义应用代理配置"
        subtitle="支持预设一键填入或自定义本地配置文件路径，自动保留原格式并创建时间戳备份"
        widthClass="max-w-lg"
        footer={
          <div className="flex items-center justify-end gap-2">
            <button type="button" className="sx-btn text-xs" onClick={() => setCustomModalOpen(false)}>
              取消
            </button>
            <button
              type="button"
              disabled={customSaving}
              data-testid="sync-custom-app-save-btn"
              className="sx-btn sx-btn-primary text-xs"
              onClick={() => void handleSubmitCustomApp()}
            >
              {customSaving ? '保存中...' : '保存并检测'}
            </button>
          </div>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[var(--muted)] mr-1">快捷预设：</span>
            {CUSTOM_APP_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="sx-btn-sm text-[11px]"
                onClick={() => {
                  setCustomLabel(preset.label)
                  setCustomPath(preset.path)
                  setCustomFormat(preset.format)
                  setCustomJsonKey(preset.jsonKeyPath)
                  setCustomProcesses(preset.processNames)
                  setCustomError(null)
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>

          {customError && (
            <div role="alert" className="rounded-lg border border-[var(--red)]/30 bg-[var(--red-bg)] text-[var(--red-ink)] px-3 py-2">
              {customError}
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor="custom-sync-label" className="block text-[var(--ink-2)]">应用名称</label>
            <input
              id="custom-sync-label"
              type="text"
              value={customLabel}
              onChange={(e) => setCustomLabel(e.target.value)}
              placeholder="例如：VS Code / Git / npm"
              className="sx-input text-xs"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="custom-sync-path" className="block text-[var(--ink-2)]">配置文件路径</label>
            <input
              id="custom-sync-path"
              type="text"
              value={customPath}
              onChange={(e) => setCustomPath(e.target.value)}
              placeholder="%APPDATA%\Code\User\settings.json"
              className="sx-input text-xs font-mono"
            />
          </div>

          <div className="space-y-1">
            <div className="text-[var(--ink-2)]">配置格式</div>
            <CSelect
              value={customFormat}
              options={CUSTOM_SYNC_FORMAT_OPTIONS}
              ariaLabel="自定义配置格式"
              onChange={(v) => setCustomFormat(v as CustomAppProxyConfig['format'])}
            />
          </div>

          {customFormat === 'json_field' && (
            <div className="space-y-1">
              <label htmlFor="custom-sync-json-key" className="block text-[var(--ink-2)]">JSON 键路径（支持点号路径或扁平键）</label>
              <input
                id="custom-sync-json-key"
                type="text"
                value={customJsonKey}
                onChange={(e) => setCustomJsonKey(e.target.value)}
                placeholder="http.proxy"
                className="sx-input text-xs font-mono"
              />
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor="custom-sync-procs" className="block text-[var(--ink-2)]">关联进程名（可选，逗号分隔）</label>
            <input
              id="custom-sync-procs"
              type="text"
              value={customProcesses}
              onChange={(e) => setCustomProcesses(e.target.value)}
              placeholder="Code.exe, git.exe"
              className="sx-input text-xs font-mono"
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(confirmDeleteCustom)}
        onClose={() => !deletingCustom && setConfirmDeleteCustom(null)}
        title="确认删除自定义应用配置"
        subtitle={
          confirmDeleteCustom
            ? `仅从同步列表中移除「${confirmDeleteCustom.label}」，不会删除磁盘上的原始配置文件。`
            : undefined
        }
        widthClass="max-w-md"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="sx-btn text-xs"
              disabled={deletingCustom}
              onClick={() => setConfirmDeleteCustom(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="sx-btn text-xs border-[var(--red)]/40 bg-[var(--red-bg)] text-[var(--red-ink)]"
              disabled={deletingCustom}
              onClick={async () => {
                if (!confirmDeleteCustom || !onDeleteCustomApp) return
                setDeletingCustom(true)
                try {
                  await onDeleteCustomApp(confirmDeleteCustom.id)
                  setConfirmDeleteCustom(null)
                } catch {
                  // Parent surfaces error toast.
                } finally {
                  setDeletingCustom(false)
                }
              }}
            >
              {deletingCustom ? '移除中...' : '确认移除'}
            </button>
          </div>
        }
      >
        <div className="text-xs text-[var(--muted)]">
          确认后该应用将不再参与端口变更自动同步，随时可重新添加。
        </div>
      </Modal>
    </div>
  )
}
