import { CheckCircle2, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../services/api'
import { useAppStore } from '../store/useAppStore'
import {
  normalizeAdvancedCustomization,
  type AppSettings,
  type StartupPrivilegeSnapshot
} from '../types/sparklex'
import { Modal } from './Modal'
import { ToggleSwitch } from './ToggleSwitch'

export function shouldShowFirstLaunchPrivilegePrompt(
  settings: AppSettings | null,
  snap: StartupPrivilegeSnapshot | null
): boolean {
  if (!settings || !snap) return false
  const adv = normalizeAdvancedCustomization(settings.advanced)
  if (adv.privilegePromptDismissed) return false
  if (
    snap.isElevated &&
    snap.launchAtLogin &&
    snap.launchAtLoginElevated &&
    snap.registrationInSync
  ) {
    return false
  }
  return true
}

export interface FirstLaunchPrivilegeModalProps {
  open: boolean
  snap: StartupPrivilegeSnapshot | null
  onClose: () => void
  onApplied?: (next: AppSettings) => void
}

export function FirstLaunchPrivilegeModal({
  open,
  snap,
  onClose,
  onApplied
}: FirstLaunchPrivilegeModalProps) {
  const settings = useAppStore((s) => s.settings)
  const adoptSavedSettings = useAppStore((s) => s.adoptSavedSettings)
  const patchAdvanced = useAppStore((s) => s.patchAdvanced)
  const notify = useAppStore((s) => s.notify)

  const [launchAtLogin, setLaunchAtLogin] = useState(true)
  const [launchAtLoginElevated, setLaunchAtLoginElevated] = useState(true)
  const [silentAutostart, setSilentAutostart] = useState(true)
  const [closeToTray, setCloseToTray] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const initializedForOpenRef = useRef(false)

  useEffect(() => {
    if (!open) {
      initializedForOpenRef.current = false
      return
    }
    if (initializedForOpenRef.current || !settings) return
    initializedForOpenRef.current = true
    const dismissed = normalizeAdvancedCustomization(settings.advanced).privilegePromptDismissed
    if (dismissed) {
      setLaunchAtLogin(Boolean(settings.launchAtLogin))
      setLaunchAtLoginElevated(Boolean(settings.launchAtLoginElevated))
      setSilentAutostart(settings.silentAutostart !== false)
      setCloseToTray(settings.closeToTray !== false)
    } else {
      setLaunchAtLogin(true)
      setLaunchAtLoginElevated(true)
      setSilentAutostart(settings.silentAutostart ?? true)
      setCloseToTray(settings.closeToTray ?? true)
    }
  }, [open, settings])

  const isElevated = Boolean(snap?.isElevated)

  const applySetup = async (relaunchAsAdmin: boolean) => {
    if (submitting) return
    setSubmitting(true)
    const effElevated = launchAtLogin && (relaunchAsAdmin || isElevated) ? launchAtLoginElevated : false
    const effSilent = launchAtLogin ? silentAutostart : false
    try {
      const saved = await api.applyFirstLaunchPrivilegeSetup({
        launchAtLogin,
        launchAtLoginElevated: effElevated,
        silentAutostart: effSilent,
        closeToTray,
        relaunchAsAdmin
      })
      await adoptSavedSettings(saved)
      onApplied?.(saved)
      if (relaunchAsAdmin && !isElevated) {
        notify('info', '正在请求管理员权限并重启同步开机自启配置…')
      } else if (!isElevated && launchAtLogin && launchAtLoginElevated) {
        notify('info', '已按标准权限保存开机自启；免 UAC 高权限任务需以管理员重启后生效')
      } else {
        notify('ok', '已保存权限与开机自启配置')
      }
      onClose()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (/取消|UAC/i.test(msg)) {
        notify('info', `已取消授权：${msg}`)
      } else {
        notify('err', `应用权限与自启配置失败：${msg}`)
      }
    } finally {
      setSubmitting(false)
    }
  }

  const handleDismissPermanently = async () => {
    if (submitting) return
    setSubmitting(true)
    try {
      await patchAdvanced({ privilegePromptDismissed: true })
      onClose()
    } catch {
      // patchAdvanced surfaces error toast
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => !submitting && onClose()}
      title="授权管理员权限与开机自启"
      subtitle="首次启动配置建议：开启后可免 UAC 自动拉起高权限实例、静默驻留托盘并解锁完整虚拟网卡能力。"
      widthClass="max-w-xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="sx-btn text-xs"
              data-testid="first-launch-dismiss-btn"
              disabled={submitting}
              onClick={() => void handleDismissPermanently()}
            >
              不再提示
            </button>
            <button
              type="button"
              className="sx-btn text-xs"
              disabled={submitting}
              onClick={onClose}
            >
              稍后再说
            </button>
          </div>

          <div className="flex items-center gap-2">
            {!isElevated ? (
              <>
                <button
                  type="button"
                  className="sx-btn text-xs"
                  data-testid="first-launch-apply-standard-btn"
                  disabled={submitting}
                  onClick={() => void applySetup(false)}
                >
                  仅当前权限保存
                </button>
                <button
                  type="button"
                  className="sx-btn sx-btn-primary text-xs"
                  data-testid="first-launch-apply-admin-btn"
                  disabled={submitting}
                  onClick={() => void applySetup(true)}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>以管理员身份重启并应用</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className="sx-btn sx-btn-primary text-xs"
                data-testid="first-launch-apply-elevated-btn"
                disabled={submitting}
                onClick={() => void applySetup(false)}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>一键应用推荐配置</span>
              </button>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-3" data-testid="first-launch-privilege-modal">
        <div className="sx-card-subtle p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ink)]">
              {isElevated ? (
                <ShieldCheck className="w-4 h-4 text-[var(--green-ink)]" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-[var(--amber-ink)]" />
              )}
              <span>当前运行权限</span>
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                isElevated
                  ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                  : 'bg-[var(--amber-bg)] text-[var(--amber-ink)]'
              }`}
            >
              {isElevated ? '管理员高权限 (High)' : '标准权限 (Medium)'}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-[var(--ink-2)]">
            {[
              '免 UAC 计划任务高权限自启',
              '开机静默隐藏到系统托盘',
              'TUN 虚拟网卡与按需分流',
              '异地组网 Wintun 与网络基线自愈'
            ].map((item) => (
              <div key={item} className="flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[var(--brand-text)] shrink-0" />
                <span>{item}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="font-medium text-[var(--ink)]">开机自动启动 Prismline</div>
              <div className="text-[11px] text-[var(--muted)]">登录 Windows 后自动拉起客户端</div>
            </div>
            <ToggleSwitch
              checked={launchAtLogin}
              ariaLabel="开机自动启动 Prismline"
              testId="first-launch-autostart-toggle"
              onChange={setLaunchAtLogin}
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="font-medium text-[var(--ink)]">管理员权限免 UAC 自启动</div>
              <div className="text-[11px] text-[var(--muted)]">
                写入计划任务 PrismlineAutorun（HighestAvailable），开机免弹窗
              </div>
            </div>
            <ToggleSwitch
              checked={launchAtLogin && launchAtLoginElevated}
              disabled={!launchAtLogin}
              ariaLabel="管理员权限免 UAC 自启动"
              testId="first-launch-elevated-toggle"
              onChange={setLaunchAtLoginElevated}
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="font-medium text-[var(--ink)]">开机自启时静默隐藏到托盘</div>
              <div className="text-[11px] text-[var(--muted)]">
                自动携带 <code className="font-mono">--autostart --silent</code>，不打扰桌面
              </div>
            </div>
            <ToggleSwitch
              checked={launchAtLogin && silentAutostart}
              disabled={!launchAtLogin}
              ariaLabel="开机自启时静默隐藏到托盘"
              testId="first-launch-silent-toggle"
              onChange={setSilentAutostart}
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="font-medium text-[var(--ink)]">关闭窗口时最小化到系统托盘</div>
              <div className="text-[11px] text-[var(--muted)]">保持代理与异地组网在后台持续运行</div>
            </div>
            <ToggleSwitch
              checked={closeToTray}
              ariaLabel="关闭窗口时最小化到系统托盘"
              testId="first-launch-tray-toggle"
              onChange={setCloseToTray}
            />
          </div>
        </div>

        <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-2)]/65 px-3 py-2 text-[11px] text-[var(--muted)] leading-relaxed">
          {isElevated
            ? '当前已具备管理员高权限，点击「一键应用推荐配置」即可立即完成计划任务注册与设置落盘。'
            : '点击「以管理员身份重启并应用」仅会弹出 1 次 UAC 授权框，重启后将自动完成计划任务注册，后续开机不再弹窗。'}
        </div>
      </div>
    </Modal>
  )
}
