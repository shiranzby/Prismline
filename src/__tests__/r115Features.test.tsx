import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EasyTierPanel } from '../components/EasyTierPanel'
import { packMasonryRuns } from '../components/PageSectionHost'
import { StartupPrivilegeCard } from '../components/StartupPrivilegeCard'
import { TailscalePanel } from '../components/TailscalePanel'
import { SettingsPage } from '../pages/Settings'
import { api } from '../services/api'
import {
  getBaselineAuditSnapshot,
  invalidateBaselineAuditCache,
  seedBaselineAuditReport,
  warmBaselineAudit
} from '../services/runtimeWarmCache'
import { useAppStore } from '../store/useAppStore'
import type {
  EasyTierNetworkProfile,
  OverlayMeshConfig,
  OverlayMeshSnapshot,
  SixLayerAuditReport,
  StartupPrivilegeSnapshot
} from '../types/sparklex'

function createSampleProfile(id: string, overrides?: Partial<EasyTierNetworkProfile>): EasyTierNetworkProfile {
  return {
    id,
    instanceName: '测试网络',
    hostname: 'win-test',
    dhcp: false,
    ipv4: '10.144.144.2/24',
    networkLength: 24,
    ipv6: '',
    networkName: 'test-net',
    networkSecret: 'secret',
    peers: ['tcp://public.easytier.top:11010'],
    listeners: ['tcp://0.0.0.0:11010'],
    mappedListeners: [],
    rpcPortalPort: 15999,
    socks5Proxy: '',
    routes: [],
    exitNodes: [],
    tcpWhitelist: [],
    udpWhitelist: [],
    stunServers: [],
    proxyNetworks: [],
    vpnPortal: { enabled: false, wireguardListen: '', wireguardPrivateKey: '', clients: [] },
    portForwards: [],
    acl: { enabled: false, groupDeclares: [], groupMembers: [], chains: [] },
    flags: {
      defaultProtocol: 'tcp',
      devName: '',
      mtu: 1380,
      enableEncryption: true,
      encryptionAlgorithm: 'aes-gcm',
      enableIpv6: true,
      latencyFirst: false,
      enableExitNode: false,
      noTun: false,
      useSmoltcp: false,
      relayNetworkWhitelist: '*',
      disableP2p: false,
      p2pOnly: false,
      relayAllPeerRpc: false,
      disableUdpHolePunching: false,
      disableTcpHolePunching: false,
      disableSymHolePunching: false,
      multiThread: true,
      multiThreadCount: 2,
      dataCompressAlgo: 'None',
      bindDevice: true,
      enableKcpProxy: false,
      disableKcpInput: false,
      disableRelayKcp: false,
      enableQuicProxy: false,
      disableQuicInput: false,
      disableRelayQuic: false,
      proxyForwardBySystem: false,
      acceptDns: false,
      privateMode: false,
      disableUpnp: false,
      disableRelayData: false,
      enableUdpBroadcastRelay: false,
      enableUdpFec: false,
      instanceRecvBpsLimit: 0
    },
    autoStart: false,
    rawTomlOverride: null,
    ...overrides
  }
}

function createSampleOverlayConfig(networks: EasyTierNetworkProfile[]): OverlayMeshConfig {
  return {
    enabled: true,
    mode: 'external_coexist',
    virtualCidrs: ['10.144.144.0/24'],
    meshDomains: [],
    tailscaleDnsServer: '',
    managedEasytierEnabled: false,
    easytierBinaryPath: '',
    easytierSocks5Port: 17902,
    easytierIpv4: '10.144.144.2/24',
    easytierNetworkName: 'test-net',
    easytierNetworkSecret: 'secret',
    easytierPeers: [],
    easytierCoexistEnabled: true,
    tailscaleCoexistEnabled: false,
    easytierRunMode: 'normal',
    easytierConfigServer: '',
    easytierConfigServerEnabled: false,
    easytierMachineId: '',
    easytierLogLevel: 'info',
    easytierRpcPortal: '127.0.0.1:15999',
    easytierConfigDir: '',
    easytierLogDir: '',
    easytierCliPath: '',
    easytierActiveNetworkId: networks[0]?.id ?? '',
    easytierNetworks: networks,
    tailscaleAutoStart: false
  }
}

function createSampleOverlaySnapshot(cfg: OverlayMeshConfig): OverlayMeshSnapshot {
  return {
    config: cfg,
    detectedEasytierNics: [],
    detectedTailscaleNics: [],
    externalEasytierRunning: false,
    externalTailscaleRunning: false,
    detectedEasytierBin: 'C:\\bin\\easytier-core.exe',
    detectedTailscaleBin: 'C:\\tailscale.exe',
    managedEasytierRunning: false,
    managedEasytierPid: null,
    easytierInstances: [],
    cliPreview: '',
    socks5BindWarning: '',
    peers: [],
    injectedRulesPreview: [],
    lastError: null
  }
}

describe('R115 · Masonry 瀑布流、启动基线体检竞态、提权与自启管理、异地组网自启持久化', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('packMasonryRuns 按最短列贪心分栏并正确切分 span=2 卡片', () => {
    const sections = [
      { id: 'tall', visible: true },
      { id: 'short_a', visible: true },
      { id: 'short_b', visible: true },
      { id: 'full', visible: true, span: 2 as const },
      { id: 'tail_a', visible: true },
      { id: 'tail_b', visible: true }
    ]
    const heights = { tall: 420, short_a: 180, short_b: 190, full: 200, tail_a: 260, tail_b: 240 }
    const runs = packMasonryRuns(
      sections,
      (id) => (id === 'full' ? 2 : 1),
      heights,
      () => 260,
      16
    )
    expect(runs).toHaveLength(3)
    expect(runs[0].kind).toBe('cols')
    if (runs[0].kind === 'cols') {
      expect(runs[0].left.map((x) => x.id)).toEqual(['tall'])
      expect(runs[0].right.map((x) => x.id)).toEqual(['short_a', 'short_b'])
    }
    expect(runs[1].kind).toBe('full')
    if (runs[1].kind === 'full') {
      expect(runs[1].sec.id).toBe('full')
    }
    expect(runs[2].kind).toBe('cols')
  })

  it('invalidateBaselineAuditCache 清理 loading 并保留旧报告，seedBaselineAuditReport 即时回填', async () => {
    const report: SixLayerAuditReport = {
      checkedAt: '2026-12-29T00:00:00Z',
      overall: 'ok',
      systemProxyEnabled: false,
      systemProxyServer: null,
      wpadEnabled: false,
      dnsServers: ['223.5.5.5'],
      fakeIpResidual: false,
      activePorts: [17890],
      portBindings: [],
      items: [{ layer: 1, title: 'L1 · DNS', status: 'ok', detail: 'ok', fixableId: null }]
    }
    seedBaselineAuditReport(report)
    expect(getBaselineAuditSnapshot().audit?.checkedAt).toBe(report.checkedAt)
    expect(getBaselineAuditSnapshot().loading).toBe(false)

    let resolveAudit!: (r: SixLayerAuditReport) => void
    vi.spyOn(api, 'runSixLayerAudit').mockImplementation(
      () => new Promise<SixLayerAuditReport>((resolve) => { resolveAudit = resolve })
    )
    const inflight = warmBaselineAudit(true)
    expect(getBaselineAuditSnapshot().loading).toBe(true)

    invalidateBaselineAuditCache()
    expect(getBaselineAuditSnapshot().loading).toBe(false)
    expect(getBaselineAuditSnapshot().audit?.checkedAt).toBe(report.checkedAt)

    resolveAudit({ ...report, checkedAt: 'stale' })
    await inflight
    // Stale in-flight response must be discarded while SWR report stays intact
    expect(getBaselineAuditSnapshot().audit?.checkedAt).toBe(report.checkedAt)
  })

  it('Settings 顶栏权限胶囊与 StartupPrivilegeCard 展示真实校验并支持一键修复同步', async () => {
    await useAppStore.getState().bootstrap()
    const mockSnap: StartupPrivilegeSnapshot = {
      isElevated: false,
      integrityRid: 0x2000,
      integrityLabel: '标准权限 Medium (0x2000)',
      currentPid: 9999,
      exePath: 'C:\\Apps\\Prismline.exe',
      serviceInstalled: false,
      serviceRunning: false,
      servicePipeReachable: false,
      launchAtLogin: true,
      launchAtLoginElevated: true,
      silentAutostart: true,
      startMinimized: false,
      closeToTray: true,
      autoStartCore: true,
      autoRunBaselineAudit: true,
      hkcuRunRegistered: true,
      hkcuRunCommand: '"C:\\Apps\\Prismline.exe"',
      scheduledTaskRegistered: false,
      scheduledTaskCommand: null,
      registrationInSync: false,
      expectedArgs: '--autostart --silent',
      latestAuditAt: '2026-12-29T00:00:00Z',
      overlayConfigServerEnabled: false,
      overlayManagedEasytierEnabled: false,
      overlayTailscaleAutoStart: false,
      overlayNetworks: [{ id: 'office-mesh', label: '办公内网', autoStart: true, running: false, noTun: false }]
    }
    vi.spyOn(api, 'getStartupPrivilegeSnapshot').mockResolvedValue(mockSnap)
    const reconcileSpy = vi
      .spyOn(api, 'reconcileStartupRegistration')
      .mockResolvedValue({ ...mockSnap, registrationInSync: true, hkcuRunRegistered: false, scheduledTaskRegistered: true })

    render(<SettingsPage />)
    const pill = await screen.findByTestId('settings-privilege-pill')
    expect(pill).toHaveTextContent('标准权限')

    fireEvent.click(pill)
    expect(await screen.findByTestId('settings-lifecycle-card')).toBeInTheDocument()
    expect(await screen.findByTestId('restart-as-admin-btn')).toBeInTheDocument()
    expect(await screen.findByTestId('startup-registration-status')).toHaveTextContent('存在不一致')

    fireEvent.click(screen.getByTestId('reconcile-startup-btn'))
    await waitFor(() => {
      expect(reconcileSpy).toHaveBeenCalledTimes(1)
    })
  })

  it('StartupPrivilegeCard 支持直接切换异地组网网络自启', async () => {
    await useAppStore.getState().bootstrap()
    const spy = vi.spyOn(api, 'setOverlayAutostart').mockResolvedValue(
      createSampleOverlaySnapshot(createSampleOverlayConfig([createSampleProfile('net-1', { autoStart: true })]))
    )
    vi.spyOn(api, 'getStartupPrivilegeSnapshot').mockResolvedValue({
      isElevated: true,
      integrityRid: 0x3000,
      integrityLabel: '管理员高权限 High (0x3000)',
      currentPid: 1234,
      exePath: 'C:\\Prismline.exe',
      serviceInstalled: false,
      serviceRunning: false,
      servicePipeReachable: false,
      launchAtLogin: false,
      launchAtLoginElevated: false,
      silentAutostart: true,
      startMinimized: false,
      closeToTray: true,
      autoStartCore: true,
      autoRunBaselineAudit: true,
      hkcuRunRegistered: false,
      hkcuRunCommand: null,
      scheduledTaskRegistered: false,
      scheduledTaskCommand: null,
      registrationInSync: true,
      expectedArgs: '--autostart --silent',
      latestAuditAt: null,
      overlayConfigServerEnabled: false,
      overlayManagedEasytierEnabled: false,
      overlayTailscaleAutoStart: false,
      overlayNetworks: [{ id: 'net-1', label: '办公网', autoStart: false, running: false, noTun: false }]
    })

    render(<StartupPrivilegeCard />)
    const netSwitch = await screen.findByRole('switch', { name: 'EasyTier 办公网 随软件自启' })
    fireEvent.click(netSwitch)
    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith('network', true, 'net-1')
    })
  })

  it('EasyTierPanel 编辑态与 TailscalePanel 切换自启即时落盘且保留 rawTomlOverride', async () => {
    const customToml = 'instance_name = "custom"\n'
    const profile = createSampleProfile('office-mesh', { autoStart: false, rawTomlOverride: customToml })
    let draft = createSampleOverlayConfig([profile])
    const snap = createSampleOverlaySnapshot(draft)
    const setAutostartSpy = vi.spyOn(api, 'setOverlayAutostart').mockImplementation(async (target, enabled, id) => {
      if (target === 'network' && id) {
        return createSampleOverlaySnapshot({
          ...draft,
          easytierNetworks: draft.easytierNetworks?.map((n) => (n.id === id ? { ...n, autoStart: enabled } : n))
        })
      }
      return createSampleOverlaySnapshot({ ...draft, tailscaleAutoStart: enabled })
    })

    const onUpdateDraft = vi.fn((fn: (prev: OverlayMeshConfig) => OverlayMeshConfig) => {
      draft = fn(draft)
    })

    const { unmount } = render(
      <EasyTierPanel
        snap={snap}
        draft={draft}
        saving={false}
        setErrorMsg={() => undefined}
        onUpdateDraft={onUpdateDraft}
        onSave={async () => true}
        onApplySnapshot={() => undefined}
        onNotify={() => undefined}
        pingPortText="80"
        setPingPortText={() => undefined}
        pingResults={{}}
        pingingId={null}
        onPingPeer={async () => undefined}
        onInstallEasytierNic={() => undefined}
        etNicBusy={false}
      />
    )

    fireEvent.click(screen.getByTestId('easytier-view-edit'))
    const editToggle = await screen.findByTestId('easytier-edit-autostart-toggle')
    fireEvent.click(editToggle)
    await waitFor(() => {
      expect(setAutostartSpy).toHaveBeenCalledWith('network', true, 'office-mesh')
    })
    expect(draft.easytierNetworks?.[0].autoStart).toBe(true)
    expect(draft.easytierNetworks?.[0].rawTomlOverride).toBe(customToml)
    unmount()

    render(
      <TailscalePanel
        snap={snap}
        draft={draft}
        saving={false}
        setErrorMsg={() => undefined}
        onUpdateDraft={onUpdateDraft}
        onApplySnapshot={() => undefined}
        onNotify={() => undefined}
        pingPortText="80"
        setPingPortText={() => undefined}
        pingResults={{}}
        pingingId={null}
        onPingPeer={async () => undefined}
        onInstallTailscaleNic={() => undefined}
        tsInstallBusy={false}
      />
    )
    fireEvent.click(screen.getByTestId('tailscale-autostart-toggle'))
    await waitFor(() => {
      expect(setAutostartSpy).toHaveBeenCalledWith('tailscale', true)
    })
    expect(draft.tailscaleAutoStart).toBe(true)
  })
})
