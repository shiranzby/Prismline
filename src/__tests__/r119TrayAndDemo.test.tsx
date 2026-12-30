import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TrayMenuStatusCard } from '../components/TrayHudSettingsPanel'
import { buildDemoSeed } from '../services/demoSeed'
import { useAppStore } from '../store/useAppStore'
import { DEFAULT_TRAY_CONFIG, type AppSettings, type EasyTierNetworkProfile } from '../types/sparklex'
import { assetUrl } from '../utils/assetUrl'

const dummyEt = (overrides?: Partial<EasyTierNetworkProfile>): EasyTierNetworkProfile => ({
  id: overrides?.id ?? 'demo-id',
  instanceName: overrides?.instanceName ?? 'demo-net',
  networkName: overrides?.networkName ?? 'demo-net',
  networkSecret: 'demo-secret',
  dhcp: false,
  ipv4: overrides?.ipv4 ?? '10.126.126.2',
  ipv6: '',
  networkLength: 24,
  hostname: 'demo-host',
  peers: ['tcp://public.easytier.top:11010'],
  listeners: ['tcp://0.0.0.0:11010'],
  mappedListeners: [],
  exitNodes: [],
  routes: [],
  proxyNetworks: [],
  portForwards: [],
  socks5Proxy: '',
  rpcPortalPort: 0,
  tcpWhitelist: [],
  udpWhitelist: [],
  stunServers: [],
  vpnPortal: { enabled: false, wireguardListen: '0.0.0.0:22022', wireguardPrivateKey: '', clients: [] },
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
  autoStart: overrides?.autoStart ?? false,
  rawTomlOverride: null
})

describe('R119 multi-level tray customization & demo seed', () => {
  it('exposes new tray defaults and renders all new controls in TrayMenuStatusCard', () => {
    expect(DEFAULT_TRAY_CONFIG.proxyGroupsMode).toBe('inline')
    expect(DEFAULT_TRAY_CONFIG.showLinkAggItem).toBe(true)
    expect(DEFAULT_TRAY_CONFIG.showProxyPoolItem).toBe(true)
    expect(DEFAULT_TRAY_CONFIG.showOpenDirItem).toBe(true)

    const prev = useAppStore.getState().settings
    useAppStore.setState({
      settings: {
        ...(prev ?? ({} as AppSettings)),
        trayConfig: { ...DEFAULT_TRAY_CONFIG }
      }
    })
    const { unmount } = render(<TrayMenuStatusCard />)
    expect(screen.getByLabelText('显示链路聚合控制子菜单')).toBeInTheDocument()
    expect(screen.getByLabelText('显示多端口代理池控制子菜单')).toBeInTheDocument()
    expect(screen.getByLabelText('显示打开目录与快捷工具子菜单')).toBeInTheDocument()
    expect(screen.getByLabelText('托盘策略组展示方式')).toBeInTheDocument()
    unmount()
    useAppStore.setState({ settings: prev })
  })

  it('produces rich sanitized demo seed across all modules', () => {
    const seed = buildDemoSeed({} as AppSettings, dummyEt)
    expect(seed.profiles.profiles.length).toBeGreaterThanOrEqual(3)
    expect(seed.proxies.groups.length).toBeGreaterThanOrEqual(5)
    expect(seed.proxies.coreRunning).toBe(true)
    expect((seed.overlayMeshConfig.easytierNetworks ?? []).length).toBe(3)
    expect(seed.easytierRunningIds.length).toBe(2)
    expect(seed.linkAggConfig.enabled).toBe(true)
    expect(seed.proxyPool.entries.length).toBe(4)
    expect(seed.nodeMonitor.config.targets.length).toBe(4)

    const json = JSON.stringify(seed)
    for (const forbidden of [
      '10.88.88.',
      '192.168.6.1',
      '10.1.1.1',
      'shiran-hz',
      'hz-vps',
      'et_11_qpcw',
      '小米13Ultra',
      'QWRT-NAS',
      'shyvps'
    ]) {
      expect(json).not.toContain(forbidden)
    }
  })

  it('builds subpath-safe asset URLs cleanly', () => {
    expect(assetUrl('prismline-logo.png')).toMatch(/\/prismline-logo\.png$/)
    expect(assetUrl('/favicon.png')).toMatch(/\/favicon\.png$/)
  })
})
