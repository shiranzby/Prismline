import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenuProvider } from '../components/ContextMenu'
import { IpPureInspector } from '../components/IpPureInspector'
import { PageSectionHost } from '../components/PageSectionHost'
import { DashboardPage } from '../pages/Dashboard'
import { OverlayMeshPage } from '../pages/OverlayMesh'
import { ProxiesPage } from '../pages/Proxies'
import { api } from '../services/api'
import {
  enqueueNodeIppureProbes,
  getNodeProbeSnapshot,
  resetNodeProbeCacheForTests
} from '../services/nodeProbeCache'
import { useAppStore } from '../store/useAppStore'
import { resetRuntimeWarmCacheForTests } from '../services/runtimeWarmCache'
import { normalizeAdvancedCustomization } from '../types/sparklex'

describe('R116 · ICMP 真实测速、悬停灵敏探测、全站无柄长按拖拽、实时悬浮层与出口探测排版优化', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    resetNodeProbeCacheForTests()
    resetRuntimeWarmCacheForTests()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('OverlayMeshPage 默认采用 ICMP 真实延迟测速（剥离 CIDR），切换 TCP 端口模式后才展示端口框并传端口', async () => {
    await useAppStore.getState().bootstrap()
    const pingSpy = vi.spyOn(api, 'pingOverlayPeer').mockResolvedValue(42)

    const origSnapFn = api.getOverlayMeshSnapshot.bind(api)
    const snap = await origSnapFn()
    vi.spyOn(api, 'getOverlayMeshSnapshot').mockResolvedValue({
      ...snap,
      easytierInstances: [
        {
          networkId: 'office-mesh',
          running: true,
          runMode: 'normal',
          pid: 1234,
          rpcPort: 15999,
          upBps: 0,
          downBps: 0,
          txTotalBytes: 1024,
          rxTotalBytes: 2048,
          lastError: null,
          nodeDetail: null,
          events: [],
          peers: [
            {
              peerId: 'p1',
              ipv4: '10.144.144.1/24',
              cidr: '10.144.144.1/24',
              hostname: 'edge-gateway',
              cost: 'p2p',
              latMs: '23.77',
              lossRate: '0.0%',
              txBytes: 1024,
              rxBytes: 2048,
              txBytesText: '1 KB',
              rxBytesText: '2 KB',
              tunnelProto: 'udp',
              natType: 'NoPat',
              version: '2.6.4'
            }
          ]
        }
      ],
      config: {
        ...snap.config,
        easytierActiveNetworkId: 'office-mesh',
        easytierNetworks: [
          {
            ...(snap.config.easytierNetworks?.[0] ?? {
              id: 'office-mesh',
              instanceName: 'hz',
              hostname: 'win',
              dhcp: false,
              ipv4: '10.144.144.2/24',
              networkLength: 24,
              ipv6: '',
              networkName: 'hz-net',
              networkSecret: 's',
              peers: [],
              listeners: [],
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
              rawTomlOverride: null
            }),
            id: 'office-mesh'
          }
        ]
      }
    })

    const view = render(
      <ContextMenuProvider>
        <OverlayMeshPage />
      </ContextMenuProvider>
    )
    const modeTabs = await view.findByTestId('overlay-ping-mode-tabs')
    expect(modeTabs).toBeInTheDocument()
    // Default ICMP mode hides TCP port input
    expect(view.queryByLabelText('探测端口')).toBeNull()

    const pingBtn = await view.findByTestId('overlay-ping-btn-et-p1')
    fireEvent.click(pingBtn)
    await waitFor(() => {
      expect(pingSpy).toHaveBeenCalledWith('10.144.144.1', null)
    })
    expect(await view.findByTestId('overlay-ping-result-et-p1')).toHaveTextContent('42 ms')

    // Switch to TCP mode -> reveals port input and passes explicit port
    fireEvent.click(view.getByRole('tab', { name: 'TCP 端口' }))
    const portInput = await view.findByLabelText('探测端口')
    fireEvent.change(portInput, { target: { value: '443' } })
    fireEvent.click(view.getByTestId('overlay-ping-btn-et-p1'))
    await waitFor(() => {
      expect(pingSpy).toHaveBeenLastCalledWith('10.144.144.1', 443)
    })
    view.unmount()
  })

  it('enqueueNodeIppureProbes 支持 priority 队首插队，且 ProxiesPage 悬停 65ms 与快速滑过均触发探测', async () => {
    const order: string[] = []
    const resolvers: Record<string, () => void> = {}
    vi.spyOn(api, 'probeProxyNodeIppure').mockImplementation((nodeName) => {
      order.push(nodeName)
      return new Promise((resolve) => {
        resolvers[nodeName] = () =>
          resolve({
            ip: '203.0.113.10',
            country: 'US',
            countryCode: 'US',
            city: 'Phoenix',
            asn: 'AS14315',
            org: 'Test',
            isp: 'Test ISP',
            viaProxy: true,
            error: null,
            riskScore: 10
          })
      })
    })

    // Fill all 4 worker slots + 1 queued background item, then enqueue priority item
    enqueueNodeIppureProbes(['BG-1', 'BG-2', 'BG-3', 'BG-4', 'BG-5'], true, false)
    enqueueNodeIppureProbes(['FAST-HOVER'], true, true)
    expect(getNodeProbeSnapshot().queuePending).toBe(6)
    expect(order).toEqual(['BG-1', 'BG-2', 'BG-3', 'BG-4'])

    // Finishing one background worker must pick FAST-HOVER before BG-5
    resolvers['BG-1']()
    await waitFor(() => {
      expect(order).toContain('FAST-HOVER')
    })
    expect(order.indexOf('FAST-HOVER')).toBeLessThan(order.indexOf('BG-5') === -1 ? 99 : order.indexOf('BG-5'))

    for (const r of Object.values(resolvers)) r()
    resetNodeProbeCacheForTests()

    // Now verify ProxiesPage fast hover (65ms) + glide capture (<65ms) + stationary pointerMove
    await useAppStore.getState().bootstrap()
    const baseSettings = useAppStore.getState().settings!
    const baseAdv = normalizeAdvancedCustomization(baseSettings.advanced)
    useAppStore.setState({
      settings: {
        ...baseSettings,
        advanced: { ...baseAdv, autoProbeOnHover: true }
      },
      proxies: {
        coreRunning: true,
        groups: [
          {
            name: 'PROXY',
            groupType: 'Selector',
            now: 'NodeA',
            all: ['NodeA', 'NodeB', 'NodeC'],
            hidden: false,
            icon: null
          }
        ],
        nodes: {
          PROXY: { name: 'PROXY', proxyType: 'Selector', now: 'NodeA', all: ['NodeA', 'NodeB', 'NodeC'], delay: null, dialerProxy: null, udp: true },
          NodeA: { name: 'NodeA', proxyType: 'Vless', now: null, all: [], delay: null, dialerProxy: null, udp: true },
          NodeB: { name: 'NodeB', proxyType: 'Vless', now: null, all: [], delay: null, dialerProxy: null, udp: true },
          NodeC: { name: 'NodeC', proxyType: 'Vless', now: null, all: [], delay: null, dialerProxy: null, udp: true }
        }
      },
      proxyOpenGroups: { PROXY: true }
    })

    const delaySpy = vi.spyOn(api, 'testProxyDelay').mockResolvedValue(88)
    const ipSpy = vi.spyOn(api, 'probeProxyNodeIppure').mockResolvedValue({
      ip: '198.51.100.7',
      country: 'JP',
      countryCode: 'JP',
      city: 'Tokyo',
      asn: 'AS2516',
      org: 'KDDI',
      isp: 'KDDI',
      viaProxy: true,
      error: null,
      riskScore: 12
    })

    vi.useFakeTimers()
    const pv = render(
      <ContextMenuProvider>
        <ProxiesPage />
      </ContextMenuProvider>
    )
    const cardB = pv.getByRole('button', { name: 'NodeB' }).parentElement!
    const cardC = pv.getByRole('button', { name: 'NodeC' }).parentElement!

    // 1. Stationary dwell for 65ms triggers delay + IPPure immediately
    fireEvent.pointerMove(cardB)
    act(() => {
      vi.advanceTimersByTime(70)
    })
    expect(delaySpy).toHaveBeenCalledWith('NodeB')
    expect(ipSpy).toHaveBeenCalledWith('NodeB', false)

    // 2. Fast glide across NodeC (enter -> leave after 25ms) still triggers via trailing glide buffer
    fireEvent.mouseEnter(cardC)
    act(() => {
      vi.advanceTimersByTime(25)
    })
    fireEvent.mouseLeave(cardC)
    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(delaySpy).toHaveBeenCalledWith('NodeC')
    expect(ipSpy).toHaveBeenCalledWith('NodeC', false)
    pv.unmount()
  })

  it('PageSectionHost 移除悬浮柄并支持长按卡片空白区 240ms 拖拽换位，且不误伤内部交互控件', async () => {
    await useAppStore.getState().bootstrap()
    useAppStore.setState({ layoutEditMode: false })

    const defs = [
      { id: 'sec_a', label: '模块 A' },
      { id: 'sec_b', label: '模块 B' }
    ]
    const view = render(
      <PageSectionHost
        pageKey="test_r116_drag"
        defs={defs}
        renderSection={(id) => (
          <div data-testid={`card-${id}`} className="p-4">
            <span data-testid={`text-${id}`}>内容 {id}</span>
            <button type="button" data-testid={`btn-${id}`}>
              操作
            </button>
            <input type="text" aria-label={`输入-${id}`} defaultValue="" />
          </div>
        )}
      />
    )

    // No floating pill drag handle widget exists in normal mode
    expect(view.container.querySelector('[data-section-drag-handle="true"]')).toBeNull()

    const secA = view.container.querySelector('[data-section-id="sec_a"]') as HTMLElement
    const secB = view.container.querySelector('[data-section-id="sec_b"]') as HTMLElement
    secA.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 400, bottom: 100, width: 400, height: 100, x: 0, y: 0, toJSON() {} }) as DOMRect
    secB.getBoundingClientRect = () =>
      ({ left: 0, top: 120, right: 400, bottom: 220, width: 400, height: 100, x: 0, y: 120, toJSON() {} }) as DOMRect

    vi.useFakeTimers()
    // Holding on interactive button/input must NOT arm drag
    fireEvent(view.getByTestId('btn-sec_a'), new MouseEvent('pointerdown', { button: 0, clientX: 20, clientY: 20, bubbles: true }))
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(secA.getAttribute('data-reorder-dragging')).toBeNull()
    fireEvent(window, new MouseEvent('pointerup', { clientX: 20, clientY: 20, bubbles: true }))

    fireEvent(view.getByLabelText('输入-sec_a'), new MouseEvent('pointerdown', { button: 0, clientX: 20, clientY: 20, bubbles: true }))
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(secA.getAttribute('data-reorder-dragging')).toBeNull()
    fireEvent(window, new MouseEvent('pointerup', { clientX: 20, clientY: 20, bubbles: true }))

    // Holding on card body/text for 240ms arms drag and reorders cards
    fireEvent(view.getByTestId('text-sec_a'), new MouseEvent('pointerdown', { button: 0, clientX: 120, clientY: 40, bubbles: true }))
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(secA.getAttribute('data-reorder-dragging')).toBe('true')
    fireEvent(window, new MouseEvent('pointermove', { clientX: 120, clientY: 200, bubbles: true }))
    fireEvent(window, new MouseEvent('pointerup', { clientX: 120, clientY: 200, bubbles: true }))

    vi.useRealTimers()
    await waitFor(() => {
      const ids = Array.from(view.container.querySelectorAll('[data-section-id]')).map((el) =>
        el.getAttribute('data-section-id')
      )
      expect(ids).toEqual(['sec_b', 'sec_a'])
    })
    view.unmount()
  })

  it('DashboardPage 实时状态走势图悬停渲染透明悬浮层（含速率与流量），出口与 AI 探测统一 text-xs 字号与宽容器断点', async () => {
    await useAppStore.getState().bootstrap()
    const baseSettings = useAppStore.getState().settings!
    const baseAdv = normalizeAdvancedCustomization(baseSettings.advanced)
    useAppStore.setState({
      settings: {
        ...baseSettings,
        advanced: {
          ...baseAdv,
          dashboardSubfields: Array.from(
            new Set([
              ...baseAdv.dashboardSubfields,
              'egress_ip_geo',
              'egress_risk_tags',
              'egress_purity_map',
              'egress_ai_badges'
            ])
          )
        }
      }
    })

    const dv = render(
      <ContextMenuProvider>
        <DashboardPage />
      </ContextMenuProvider>
    )
    const chart = await dv.findByTestId('overview-live-chart')
    expect(dv.queryByTestId('overview-live-chart-tooltip')).toBeNull()

    chart.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 440, bottom: 188, width: 440, height: 188, x: 0, y: 0, toJSON() {} }) as DOMRect
    fireEvent.mouseMove(chart, { clientX: 220, clientY: 90 })
    const tip = await dv.findByTestId('overview-live-chart-tooltip')
    expect(tip.className).toContain('backdrop-blur-md')
    expect(tip).toHaveTextContent('下载速率')
    expect(tip).toHaveTextContent('上传速率')
    expect(tip).toHaveTextContent('累计')

    fireEvent.mouseLeave(chart)
    expect(dv.queryByTestId('overview-live-chart-tooltip')).toBeNull()

    // Non-map fallback egress IP also stays text-xs, while split IpPureInspector uses @[540px]
    const pillGrid = await dv.findByTestId('dashboard-ai-pills-grid')
    expect(pillGrid.className).toContain('@[480px]:grid-cols-3')
    dv.unmount()

    const inspector = render(
      <IpPureInspector
        data={{
          ip: '104.251.123.45',
          country: 'United States',
          countryCode: 'US',
          city: 'Phoenix',
          asn: 'AS14315',
          org: 'Example ISP',
          riskScore: 84,
          latitude: 33.45,
          longitude: -112.07
        }}
        showMap
        showExternalLink
      />
    )
    const ipEl = inspector.getByTestId('ippure-ip-value')
    expect(ipEl.className).toContain('text-[13px]')
    expect(ipEl.className).not.toContain('text-[14px]')
    expect(ipEl.className).not.toContain('text-xl')
    expect(inspector.getByText(/United States/)).toHaveClass('line-clamp-2')
    expect(inspector.getByTestId('ippure-split-layout').className).toContain(
      '@[540px]:grid-cols-[minmax(256px,1.02fr)_minmax(216px,0.98fr)]'
    )
    inspector.unmount()
  })
})
