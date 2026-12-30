import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Waypoints,
  Wrench
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../services/api'
import { useAppStore } from '../store/useAppStore'
import type { StartupPrivilegeSnapshot } from '../types/sparklex'
import { Modal } from './Modal'
import { ToggleSwitch } from './ToggleSwitch'

export function StartupPrivilegeCard() {
  const settings = useAppStore((s) => s.settings)
  const patchSettings = useAppStore((s) => s.patchSettings)
  const setPage = useAppStore((s) => s.setPage)
  const notify = useAppStore((s) => s.notify)

  const [snap, setSnap] = useState<StartupPrivilegeSnapshot | null>(null)
  const [loading, setLoading] = useState(false)
  const [reconciling, setReconciling] = useState(false)
  const [relaunchModalOpen, setRelaunchModalOpen] = useState(false)
  const [relaunching, setRelaunching] = useState(false)
  const [overlayBusyKey, setOverlayBusyKey] = useState<string | null>(null)

  const loadSnapshot = useCallback(async () => {
    setLoading(true)
    try {
      const next = await api.getStartupPrivilegeSnapshot()
      setSnap(next)
    } catch (e) {
      notify('err', `读取权限与启动状态失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setLoading(false)
    }
  }, [notify])

  useEffect(() => {
    void loadSnapshot()
  }, [loadSnapshot])

  const handlePatch = async (patch: Record<string, unknown>) => {
    try {
      await patchSettings(patch)
      await loadSnapshot()
    } catch {
      // patchSettings already shows error toast
    }
  }

  const handleReconcile = async () => {
    if (reconciling) return
    setReconciling(true)
    try {
      const next = await api.reconcileStartupRegistration()
      setSnap(next)
      notify(
        next.registrationInSync ? 'ok' : 'info',
        next.registrationInSync ? '开机自启注册表 / 计划任务已同步' : '已触发同步，请核对当前状态'
      )
    } catch (e) {
      notify('err', `修复同步失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setReconciling(false)
    }
  }

  const handleRestartAsAdmin = async () => {
    if (relaunching) return
    setRelaunching(true)
    try {
      await api.restartAsAdmin()
      notify('info', '正在拉起管理员实例并交接进程…')
      setRelaunchModalOpen(false)
    } catch (e) {
      notify('err', `提权重启失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setRelaunching(false)
    }
  }

  const handleOverlayAutostart = async (
    target: 'network' | 'config_server' | 'managed_easytier' | 'tailscale',
    enabled: boolean,
    networkId?: string
  ) => {
    const key = networkId ? `${target}:${networkId}` : target
    if (overlayBusyKey) return
    setOverlayBusyKey(key)
    try {
      await api.setOverlayAutostart(target, enabled, networkId)
      await loadSnapshot()
      notify('ok', enabled ? '已开启异地组网随软件自启' : '已关闭异地组网随软件自启')
    } catch (e) {
      notify('err', `更新自启状态失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setOverlayBusyKey(null)
    }
  }

  if (!settings) return null

  const auditTimeLabel = snap?.latestAuditAt
    ? new Date(snap.latestAuditAt).toLocaleTimeString('zh-CN', { hour12: false })
    : null

  return (
    <div className="sx-card p-5 space-y-4" data-testid="settings-lifecycle-card">
      <div className="flex flex-wrap items-center justify-between gap-2" data-testid="startup-privilege-card">
        <div className="flex items-center gap-2">
          {snap?.isElevated ? (
            <ShieldCheck className="w-4 h-4 text-[var(--green-ink)]" />
          ) : (
            <ShieldAlert className="w-4 h-4 text-[var(--amber-ink)]" />
          )}
          <h2 className="text-sm font-semibold text-[var(--ink)]">提权管理、开机自启与静默启动</h2>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="sx-btn-sm text-[11px]"
            data-testid="open-privilege-prompt-btn"
            onClick={() => window.dispatchEvent(new CustomEvent('prismline:open-privilege-prompt'))}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>首次权限引导</span>
          </button>
          <button
            type="button"
            className="sx-btn-sm text-[11px]"
            aria-label="刷新权限与启动状态"
            disabled={loading}
            onClick={() => void loadSnapshot()}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>刷新</span>
          </button>
        </div>
      </div>

      {/* 1. Privilege Management */}
      <div className="sx-card-subtle p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-[var(--ink)]">当前运行权限</span>
            <span
              data-testid="privilege-level-badge"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                snap?.isElevated
                  ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                  : 'bg-[var(--amber-bg)] text-[var(--amber-ink)]'
              }`}
            >
              {snap?.isElevated ? '管理员高权限' : '标准权限 (Medium)'}
            </span>
            <span className="text-[11px] text-[var(--muted)] font-mono">
              PID {snap?.currentPid ?? '-'} · {snap?.integrityLabel ?? '检测中'}
            </span>
          </div>

          {snap && !snap.isElevated ? (
            <button
              type="button"
              data-testid="restart-as-admin-btn"
              className="sx-btn-primary text-xs !min-h-[30px] !py-1 !px-3"
              onClick={() => setRelaunchModalOpen(true)}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>以管理员身份重新启动</span>
            </button>
          ) : (
            <span className="text-[11px] text-[var(--green-ink)] inline-flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>已具备完整提权能力</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {[
            { label: 'TUN 虚拟网卡', ok: Boolean(snap?.isElevated || snap?.serviceRunning) },
            { label: 'EasyTier Wintun', ok: Boolean(snap?.isElevated || snap?.serviceRunning) },
            { label: '网卡跃点修改', ok: Boolean(snap?.isElevated || snap?.serviceRunning) },
            { label: '计划任务免 UAC', ok: Boolean(snap?.isElevated) },
            {
              label: snap?.serviceRunning
                ? 'PrismlineService 运行中'
                : snap?.serviceInstalled
                  ? 'PrismlineService 已安装未运行'
                  : 'PrismlineService 未安装（可选）',
              ok: Boolean(snap?.serviceRunning)
            }
          ].map((cap) => (
            <span
              key={cap.label}
              className={`px-2 py-0.5 rounded-md border ${
                cap.ok
                  ? 'border-[var(--green-line)] bg-[var(--green-bg)] text-[var(--green-ink)]'
                  : 'border-[var(--line)] bg-[var(--surface-2)] text-[var(--muted)]'
              }`}
            >
              {cap.label}
            </span>
          ))}
        </div>
      </div>

      {/* 2. Autostart & Silent Start */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-[var(--ink)]">开机自动启动 Prismline</div>
            <div className="text-[11px] text-[var(--muted)]">
              登录 Windows 后自动拉起客户端与托管代理内核
            </div>
          </div>
          <ToggleSwitch
            checked={Boolean(settings.launchAtLogin)}
            ariaLabel="开机自动启动 Prismline"
            testId="settings-launch-at-login-toggle"
            onChange={(v) => void handlePatch({ launchAtLogin: v })}
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-[var(--ink)]">
              管理员权限免 UAC 自启动（计划任务 PrismlineAutorun）
            </div>
            <div className="text-[11px] text-[var(--muted)]">
              使用 Windows 任务计划程序 HighestAvailable 启动，避免每次开机弹出 UAC 确认框
            </div>
          </div>
          <ToggleSwitch
            checked={Boolean(settings.launchAtLogin) && Boolean(settings.launchAtLoginElevated)}
            disabled={!settings.launchAtLogin}
            ariaLabel="管理员权限免 UAC 自启动"
            testId="settings-launch-elevated-toggle"
            onChange={(v) => void handlePatch({ launchAtLoginElevated: v })}
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-[var(--ink)]">开机自启时静默隐藏到托盘</div>
            <div className="text-[11px] text-[var(--muted)]">
              自动携带 <code className="font-mono">--autostart --silent</code> 参数，不弹出主窗口
            </div>
          </div>
          <ToggleSwitch
            checked={Boolean(settings.launchAtLogin) && settings.silentAutostart !== false}
            disabled={!settings.launchAtLogin}
            ariaLabel="开机自启时静默隐藏到托盘"
            testId="settings-silent-autostart-toggle"
            onChange={(v) => void handlePatch({ silentAutostart: v })}
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-[var(--ink)]">手动启动时最小化到系统托盘</span>
          <ToggleSwitch
            checked={Boolean(settings.startMinimized)}
            ariaLabel="手动启动时最小化到系统托盘"
            testId="settings-start-minimized-toggle"
            onChange={(v) => void handlePatch({ startMinimized: v })}
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-[var(--ink)]">关闭窗口时最小化到系统托盘</span>
          <ToggleSwitch
            checked={settings.closeToTray !== false}
            ariaLabel="关闭窗口时最小化到系统托盘"
            testId="settings-close-to-tray-toggle"
            onChange={(v) => void handlePatch({ closeToTray: v })}
          />
        </div>

        {/* Real OS Registration Verification */}
        {snap && (
          <div className="sx-card-subtle p-3 space-y-2 text-[11px]" data-testid="startup-registration-status">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {snap.registrationInSync ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[var(--green-ink)]" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-[var(--amber-ink)]" />
                )}
                <span className="font-medium text-[var(--ink)]">
                  系统注册校验：{snap.registrationInSync ? '已与设置同步' : '存在不一致，建议一键修复'}
                </span>
              </div>
              <button
                type="button"
                data-testid="reconcile-startup-btn"
                className="sx-btn-sm text-[11px]"
                disabled={reconciling}
                onClick={() => void handleReconcile()}
              >
                <Wrench className="w-3 h-3" />
                <span>{reconciling ? '同步中…' : '一键修复同步'}</span>
              </button>
            </div>
            <div className="grid grid-cols-1 gap-1 text-[var(--muted)]">
              <div className="truncate" title={snap.hkcuRunCommand ?? '未注册'}>
                <span className="text-[var(--ink-2)] font-medium">HKCU\...\Run：</span>
                <span className="font-mono">
                  {snap.hkcuRunRegistered ? snap.hkcuRunCommand || '已注册' : '未注册'}
                </span>
              </div>
              <div className="truncate" title={snap.scheduledTaskCommand ?? '未注册'}>
                <span className="text-[var(--ink-2)] font-medium">计划任务 PrismlineAutorun：</span>
                <span className="font-mono">
                  {snap.scheduledTaskRegistered ? snap.scheduledTaskCommand || '已注册' : '未注册'}
                </span>
              </div>
              <div>
                <span className="text-[var(--ink-2)] font-medium">期望参数：</span>
                <span className="font-mono">{snap.expectedArgs}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 3. Startup Linked Tasks */}
      <div className="pt-2 border-t border-[var(--line)] space-y-2.5">
        <div className="text-xs font-semibold text-[var(--ink)]">启动联动任务</div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-[var(--ink-2)]">
                启动 / 开机自启后默认执行 Windows 网络基线体检
              </span>
              <button
                type="button"
                className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[var(--brand-text)] hover:underline cursor-pointer bg-transparent border-0 p-0"
                onClick={() => setPage('toolbox')}
              >
                <span>网络工具箱</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <div className="text-[11px] text-[var(--muted)]">
              {auditTimeLabel
                ? `最近一次体检：${auditTimeLabel}`
                : '静默完成后结果自动同步至网络工具箱'}
            </div>
          </div>
          <ToggleSwitch
            checked={settings.autoRunBaselineAudit !== false}
            ariaLabel="启动后默认执行 Windows 网络基线体检"
            testId="settings-auto-baseline-audit-toggle"
            onChange={(v) => void handlePatch({ autoRunBaselineAudit: v })}
          />
        </div>

        <div className="sx-card-subtle p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-2)]">
              <Waypoints className="w-3.5 h-3.5 text-[var(--brand)]" />
              <span>异地组网随软件自启</span>
            </div>
            <button
              type="button"
              className="sx-btn-sm text-[11px]"
              onClick={() => setPage('overlay_mesh')}
            >
              <span>异地组网</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          <div className="space-y-1.5 text-xs">
            {(snap?.overlayNetworks ?? []).map((net) => (
              <div key={net.id} className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="truncate text-[var(--ink)]">{net.label}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] shrink-0 ${
                      net.running
                        ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                        : 'bg-[var(--surface-2)] text-[var(--muted)]'
                    }`}
                  >
                    {net.running ? '运行中' : '未运行'}
                  </span>
                </div>
                <ToggleSwitch
                  checked={net.autoStart}
                  disabled={overlayBusyKey === `network:${net.id}`}
                  ariaLabel={`EasyTier ${net.label} 随软件自启`}
                  onChange={(v) => void handleOverlayAutostart('network', v, net.id)}
                />
              </div>
            ))}

            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--ink-2)]">EasyTier 配置服务器模式自启</span>
              <ToggleSwitch
                checked={Boolean(snap?.overlayConfigServerEnabled)}
                disabled={overlayBusyKey === 'config_server'}
                ariaLabel="EasyTier 配置服务器模式自启"
                onChange={(v) => void handleOverlayAutostart('config_server', v)}
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--ink-2)]">Mode A 托管 EasyTier 自启</span>
              <ToggleSwitch
                checked={Boolean(snap?.overlayManagedEasytierEnabled)}
                disabled={overlayBusyKey === 'managed_easytier'}
                ariaLabel="Mode A 托管 EasyTier 自启"
                onChange={(v) => void handleOverlayAutostart('managed_easytier', v)}
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--ink-2)]">Tailscale 随软件自动连接</span>
              <ToggleSwitch
                checked={Boolean(snap?.overlayTailscaleAutoStart)}
                disabled={overlayBusyKey === 'tailscale'}
                ariaLabel="Tailscale 随软件自动连接"
                onChange={(v) => void handleOverlayAutostart('tailscale', v)}
              />
            </div>
          </div>
        </div>
      </div>

      <Modal
        open={relaunchModalOpen}
        title="以管理员身份重新启动 Prismline"
        onClose={() => !relaunching && setRelaunchModalOpen(false)}
      >
        <div className="space-y-4 text-xs text-[var(--ink-2)]">
          <p className="leading-relaxed">
            Windows 将弹出 UAC 提权确认框；授权后新管理员实例会自动等待当前实例释放锁与窗口资源，期间代理会短暂重连。
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="sx-btn text-xs"
              disabled={relaunching}
              onClick={() => setRelaunchModalOpen(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="sx-btn-primary text-xs"
              disabled={relaunching}
              onClick={() => void handleRestartAsAdmin()}
            >
              {relaunching ? '正在重启…' : '确认提权重启'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
