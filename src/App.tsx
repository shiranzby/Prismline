import { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { ContextMenuProvider } from './components/ContextMenu'
import {
  FirstLaunchPrivilegeModal,
  shouldShowFirstLaunchPrivilegePrompt
} from './components/FirstLaunchPrivilegeModal'
import { Layout } from './components/Layout'
import { AppProxyPage } from './pages/AppProxy'
import { ChainsPage } from './pages/Chains'
import { ConnectionsPage } from './pages/Connections'
import { DashboardPage } from './pages/Dashboard'
import { LinkAggregationPage } from './pages/LinkAggregation'
import { LogsPage } from './pages/Logs'
import { NodeMonitorPage } from './pages/NodeMonitor'
import { OverlayMeshPage } from './pages/OverlayMesh'
import { ProfilesPage } from './pages/Profiles'
import { ProxiesPage } from './pages/Proxies'
import { ProxyPoolPage } from './pages/ProxyPool'
import { ResourcesPage } from './pages/Resources'
import { RulesPage } from './pages/Rules'
import { SettingsPage } from './pages/Settings'
import { ToolboxPage } from './pages/Toolbox'
import { TrafficStatsPage } from './pages/TrafficStats'
import {
  buildEgressProbeSignature,
  buildExitMatrixSignature,
  warmToolboxExitMatrix
} from './services/exitMatrixCache'
import {
  patchBaselineAuditMeta,
  seedBaselineAuditReport,
  warmAppPicker,
  warmBaselineAudit,
  warmDefaultTrafficStats,
  warmEgressProbe,
  warmLinkAggregation,
  warmLiveTelemetry,
  warmLogsSnapshot,
  warmNodeMonitor,
  warmOverlayMesh,
  warmProxyPool,
  warmRulesRuntime,
  warmSystemConnections,
  warmUwpLoopbackApps
} from './services/runtimeWarmCache'
import { api, isTauriEnv } from './services/api'
import { useAppStore } from './store/useAppStore'
import {
  normalizeAdvancedCustomization,
  type NavPage,
  type StartupPrivilegeSnapshot
} from './types/sparklex'
import { setPendingDeepLinkUrl } from './utils/deepLink'

const VALID_NAV_KEYS: ReadonlySet<NavPage> = new Set([
  'dashboard',
  'proxies',
  'node_monitor',
  'chains',
  'proxy_pool',
  'link_aggregation',
  'overlay_mesh',
  'apps',
  'profiles',
  'connections',
  'traffic',
  'rules',
  'resources',
  'toolbox',
  'logs',
  'settings'
])

let coldStartDeepLinkPromise: Promise<string | null> | null = null

export function App() {
  const {
    page,
    loading,
    settings,
    settingsSaving,
    coreStatus,
    profiles,
    proxies,
    chains,
    userRules,
    bootstrap,
    syncFromBackendEvent,
    setPage
  } = useAppStore(
    useShallow((s) => ({
      page: s.page,
      loading: s.loading,
      settings: s.settings,
      settingsSaving: s.settingsSaving,
      coreStatus: s.coreStatus,
      profiles: s.profiles,
      proxies: s.proxies,
      chains: s.chains,
      userRules: s.userRules,
      bootstrap: s.bootstrap,
      syncFromBackendEvent: s.syncFromBackendEvent,
      setPage: s.setPage
    }))
  )

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  // Support safe ?page=<navKey> or #<navKey> deep-links in browser demo mode
  useEffect(() => {
    if (isTauriEnv() || typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const candidate = (params.get('page') || window.location.hash.replace(/^#/, '')).trim()
    if (candidate && VALID_NAV_KEYS.has(candidate as NavPage)) {
      setPage(candidate as NavPage)
    }
  }, [setPage])

  const exitMatrixSignature = useMemo(
    () => buildExitMatrixSignature({ coreStatus, settings, profiles, proxies, chains, userRules }),
    [coreStatus, settings, profiles, proxies, chains, userRules]
  )
  const egressProbeSignature = useMemo(
    () => buildEgressProbeSignature({ coreStatus, settings, profiles, proxies, chains, userRules }),
    [coreStatus, settings, profiles, proxies, chains, userRules]
  )
  const egressProbeSignatureRef = useRef(egressProbeSignature)
  egressProbeSignatureRef.current = egressProbeSignature

  const hasSettings = Boolean(settings)
  const [privilegeModalOpen, setPrivilegeModalOpen] = useState(false)
  const [privilegeSnap, setPrivilegeSnap] = useState<StartupPrivilegeSnapshot | null>(null)
  const privilegeCheckedRef = useRef(false)
  const activeProfileIdRef = useRef(profiles.activeId)
  activeProfileIdRef.current = profiles.activeId

  // Auto-prompt once on first launch when privilege or elevated autostart is not yet configured
  useEffect(() => {
    if (loading || !hasSettings || !isTauriEnv() || privilegeCheckedRef.current) return
    const curSettings = useAppStore.getState().settings
    if (!curSettings) return
    const adv = normalizeAdvancedCustomization(curSettings.advanced)
    if (adv.privilegePromptDismissed) {
      privilegeCheckedRef.current = true
      return
    }
    let cancelled = false
    let timer: number | null = null
    const runCheck = () => {
      if (cancelled || privilegeCheckedRef.current) return
      privilegeCheckedRef.current = true
      void api
        .getStartupPrivilegeSnapshot()
        .then((snap) => {
          if (cancelled) return
          const latestSettings = useAppStore.getState().settings
          if (!latestSettings) return
          if (shouldShowFirstLaunchPrivilegePrompt(latestSettings, snap)) {
            if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
              privilegeCheckedRef.current = false
              return
            }
            setPrivilegeSnap(snap)
            setPrivilegeModalOpen(true)
          } else if (
            snap.isElevated &&
            snap.launchAtLogin &&
            snap.launchAtLoginElevated &&
            snap.registrationInSync
          ) {
            void useAppStore
              .getState()
              .patchAdvanced({ privilegePromptDismissed: true })
              .catch(() => undefined)
          }
        })
        .catch(() => undefined)
    }
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(runCheck, 450)
    }
    if (document.visibilityState === 'visible') {
      schedule()
      return () => {
        cancelled = true
        if (timer !== null) window.clearTimeout(timer)
      }
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        document.removeEventListener('visibilitychange', onVisible)
        schedule()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [loading, hasSettings])

  // Manual trigger from Settings / OnboardingModal
  useEffect(() => {
    const onOpenPrompt = () => {
      void api
        .getStartupPrivilegeSnapshot()
        .then((snap) => {
          setPrivilegeSnap(snap)
          setPrivilegeModalOpen(true)
        })
        .catch(() => {
          setPrivilegeModalOpen(true)
        })
    }
    window.addEventListener('prismline:open-privilege-prompt', onOpenPrompt)
    return () => window.removeEventListener('prismline:open-privilege-prompt', onOpenPrompt)
  }, [])
  // Staggered one-time startup warm scan so every page renders immediately on first visit
  useEffect(() => {
    if (loading || !hasSettings || !isTauriEnv()) return
    const fastTimer = window.setTimeout(() => {
      void warmDefaultTrafficStats(false)
      void warmRulesRuntime(activeProfileIdRef.current, false)
      void warmSystemConnections(false)
      void warmProxyPool(false)
      void warmLinkAggregation(false)
      void warmOverlayMesh(false)
      void warmNodeMonitor(false)
      void warmLogsSnapshot(false)
    }, 120)
    const heavyTimer = window.setTimeout(() => {
      void warmAppPicker(false)
      if (useAppStore.getState().settings?.autoRunBaselineAudit !== false) {
        void api
          .getLatestSixLayerAudit()
          .then((latest) => {
            if (latest) {
              seedBaselineAuditReport(latest)
              void Promise.allSettled([api.listRepairSnapshots(), api.getWinDivertStatus()]).then(
                ([snapsRes, wdRes]) => {
                  patchBaselineAuditMeta({
                    ...(snapsRes.status === 'fulfilled' ? { snapshots: snapsRes.value } : {}),
                    ...(wdRes.status === 'fulfilled' ? { winDivert: wdRes.value } : {})
                  })
                }
              )
            } else {
              void warmBaselineAudit(false)
            }
          })
          .catch(() => {
            void warmBaselineAudit(false)
          })
      }
      void warmLiveTelemetry(false)
      void warmUwpLoopbackApps(false)
      if (!useAppStore.getState().settingsSaving) {
        void warmEgressProbe('auto', egressProbeSignatureRef.current, false)
      }
    }, 350)
    return () => {
      window.clearTimeout(fastTimer)
      window.clearTimeout(heavyTimer)
    }
  }, [loading, hasSettings])

  useEffect(() => {
    if (loading || !hasSettings || settingsSaving || !isTauriEnv()) return
    const timer = window.setTimeout(() => {
      void warmToolboxExitMatrix(exitMatrixSignature, false)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [loading, hasSettings, settingsSaving, exitMatrixSignature])

  const coreRunning = Boolean(coreStatus?.running)
  const prevCoreRunningRef = useRef<boolean | null>(null)
  useEffect(() => {
    if (loading || !hasSettings || !isTauriEnv()) return
    if (prevCoreRunningRef.current === null) {
      prevCoreRunningRef.current = coreRunning
      return
    }
    if (prevCoreRunningRef.current !== coreRunning) {
      prevCoreRunningRef.current = coreRunning
      if (useAppStore.getState().settings?.autoRunBaselineAudit !== false) {
        const timer = window.setTimeout(() => {
          void warmBaselineAudit(true)
        }, 350)
        return () => window.clearTimeout(timer)
      }
    }
  }, [loading, hasSettings, coreRunning])

  // Catch-up sync in case backend auto-start-core emitted before event listener attached
  useEffect(() => {
    if (loading || !hasSettings || !isTauriEnv()) return
    const snap = useAppStore.getState()
    if (snap.coreStatus?.running || !snap.profiles.activeId) return
    const timer = window.setTimeout(() => {
      void syncFromBackendEvent()
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [loading, hasSettings, syncFromBackendEvent])

  useEffect(() => {
    if (!isTauriEnv()) return
    let disposed = false
    let unlistenState: (() => void) | null = null
    let unlistenDeepLink: (() => void) | null = null
    let unlistenTrayErr: (() => void) | null = null
    let unlistenNavigate: (() => void) | null = null
    let unlistenAudit: (() => void) | null = null
    let receivedWarmDeepLink = false

    void import('@tauri-apps/api/event')
      .then(async ({ listen }) => {
        if (disposed) return
        const fn1 = await listen('prismline://state-changed', () => {
          void syncFromBackendEvent()
        })
        if (disposed) {
          fn1()
          return
        }
        unlistenState = fn1
        const fn2 = await listen<string>('prismline://deep-link-import', (ev) => {
          if (typeof ev.payload === 'string' && ev.payload.trim()) {
            receivedWarmDeepLink = true
            setPendingDeepLinkUrl(ev.payload)
            void api.takePendingDeepLink(ev.payload).catch(() => null)
            setPage('profiles')
          }
        })
        if (disposed) {
          fn2()
          return
        }
        unlistenDeepLink = fn2
        const fn3 = await listen<string>('prismline://tray-error', (ev) => {
          if (typeof ev.payload === 'string' && ev.payload.trim()) {
            useAppStore.getState().notify('err', `托盘操作失败：${ev.payload}`)
          }
        })
        if (disposed) {
          fn3()
          return
        }
        unlistenTrayErr = fn3
        const fn4 = await listen<string>('prismline://navigate', (ev) => {
          if (typeof ev.payload === 'string' && VALID_NAV_KEYS.has(ev.payload as NavPage)) {
            setPage(ev.payload as NavPage)
          }
        })
        if (disposed) {
          fn4()
          return
        }
        unlistenNavigate = fn4
        const fn5 = await listen<import('./types/sparklex').SixLayerAuditReport>(
          'prismline://audit-updated',
          (ev) => {
            if (ev.payload && Array.isArray(ev.payload.items)) {
              seedBaselineAuditReport(ev.payload)
            }
          }
        )
        if (disposed) {
          fn5()
          return
        }
        unlistenAudit = fn5
        if (!coldStartDeepLinkPromise) {
          coldStartDeepLinkPromise = api.takePendingDeepLink().catch(() => null)
        }
        const link = await coldStartDeepLinkPromise
        if (!disposed && link && !receivedWarmDeepLink) {
          setPendingDeepLinkUrl(link)
          setPage('profiles')
        }
      })
      .catch(() => undefined)
    return () => {
      disposed = true
      if (unlistenState) unlistenState()
      if (unlistenDeepLink) unlistenDeepLink()
      if (unlistenTrayErr) unlistenTrayErr()
      if (unlistenNavigate) unlistenNavigate()
      if (unlistenAudit) unlistenAudit()
    }
  }, [syncFromBackendEvent, setPage])

  if (loading) {
    return (
      <div
        role="status"
        className="h-screen w-screen flex items-center justify-center bg-[var(--bg)] text-[var(--muted)] text-sm"
      >
        正在初始化 {settings?.brandName?.trim() || 'Prismline'}...
      </div>
    )
  }

  return (
    <ContextMenuProvider>
      <Layout>
        {page === 'dashboard' && <DashboardPage />}
        {page === 'proxies' && <ProxiesPage />}
        {page === 'node_monitor' && <NodeMonitorPage />}
        {page === 'chains' && <ChainsPage />}
        {page === 'proxy_pool' && <ProxyPoolPage />}
        {page === 'link_aggregation' && <LinkAggregationPage />}
        {page === 'overlay_mesh' && <OverlayMeshPage />}
        {page === 'apps' && <AppProxyPage />}
        {page === 'profiles' && <ProfilesPage />}
        {page === 'connections' && <ConnectionsPage />}
        {page === 'traffic' && <TrafficStatsPage />}
        {page === 'rules' && <RulesPage />}
        {page === 'resources' && <ResourcesPage />}
        {page === 'toolbox' && <ToolboxPage />}
        {page === 'logs' && <LogsPage />}
        {page === 'settings' && <SettingsPage />}
      </Layout>
      <FirstLaunchPrivilegeModal
        open={privilegeModalOpen}
        snap={privilegeSnap}
        onClose={() => setPrivilegeModalOpen(false)}
      />
    </ContextMenuProvider>
  )
}

export default App
