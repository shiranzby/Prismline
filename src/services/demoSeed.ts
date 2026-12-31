import type {
  AppProxyRule,
  AppSettings,
  ChainedProxyRule,
  ConnectionItem,
  EasyTierNetworkProfile,
  ExitIpInfo,
  LinkAggregationConfig,
  NodeMonitorSnapshot,
  OverlayMeshConfig,
  ProfileStore,
  ProxiesSnapshot,
  ProxyPoolConfig,
  SixLayerAuditReport,
  TelemetrySpeedPoint,
  UserRuleOverride
} from '../types/sparklex'

export interface DemoSeedPayload {
  settingsPatch: Partial<AppSettings>
  coreStartedAtMs: number
  uploadTotal: number
  downloadTotal: number
  profiles: ProfileStore
  proxies: ProxiesSnapshot
  chains: ChainedProxyRule[]
  appRules: AppProxyRule[]
  userRules: UserRuleOverride[]
  connections: ConnectionItem[]
  telemetryHistory: TelemetrySpeedPoint[]
  nodeIppure: Record<string, ExitIpInfo>
  overlayMeshConfig: OverlayMeshConfig
  easytierRunningIds: string[]
  linkAggConfig: LinkAggregationConfig
  proxyPool: ProxyPoolConfig
  nodeMonitor: NodeMonitorSnapshot
  latestAuditReport: SixLayerAuditReport
}

export function buildDemoSeed(
  baseSettings: AppSettings,
  makeEtProfile: (overrides?: Partial<EasyTierNetworkProfile>) => EasyTierNetworkProfile
): DemoSeedPayload {
  const now = Date.now()
  const nowIso = new Date(now).toISOString()

  const telemetryHistory: TelemetrySpeedPoint[] = [
    [14_200, 185_000], [16_800, 240_000], [22_100, 410_000], [18_900, 320_000],
    [25_400, 590_000], [31_200, 820_000], [24_600, 480_000], [19_400, 290_000],
    [15_800, 210_000], [28_700, 670_000], [42_500, 1_180_000], [36_200, 940_000],
    [22_900, 445_000], [17_500, 260_000], [21_300, 385_000], [27_800, 530_000],
    [19_100, 315_000], [23_600, 420_000], [34_100, 760_000], [26_400, 510_000],
    [18_200, 280_000], [21_900, 340_000], [20_400, 198_000], [19_763, 94_925]
  ].map(([upBps, downBps], i) => ({
    tsMs: now - (23 - i) * 1000,
    upBps,
    downBps
  }))

  const profiles: ProfileStore = {
    activeId: 'demo-prism-cloud',
    profiles: [
      {
        id: 'demo-prism-cloud',
        name: 'Prism Cloud 全球专线 (演示)',
        url: 'https://sub.example.invalid/prism-cloud',
        updatedAt: nowIso,
        proxyCount: 14,
        groupCount: 5,
        chainedCount: 2,
        ruleCount: 18420,
        providerCount: 3,
        uploadBytes: 18_253_611_008,
        downloadBytes: 94_489_280_512,
        totalBytes: 322_122_547_200,
        expireTs: Math.floor(now / 1000) + 68 * 86400
      },
      {
        id: 'demo-neonet-apac',
        name: 'NeoNet 亚太低延迟 (演示)',
        url: 'https://sub.example.invalid/neonet-apac',
        updatedAt: new Date(now - 6 * 3600_000).toISOString(),
        proxyCount: 10,
        groupCount: 4,
        chainedCount: 1,
        ruleCount: 12180,
        providerCount: 2,
        uploadBytes: 5_368_709_120,
        downloadBytes: 27_917_287_424,
        totalBytes: 161_061_273_600,
        expireTs: Math.floor(now / 1000) + 29 * 86400
      },
      {
        id: 'demo-self-hosted',
        name: 'Self-Hosted 个人节点 (演示)',
        url: 'https://sub.example.invalid/self-hosted',
        updatedAt: new Date(now - 24 * 3600_000).toISOString(),
        proxyCount: 6,
        groupCount: 3,
        chainedCount: 1,
        ruleCount: 6420,
        providerCount: 1,
        uploadBytes: 9_663_676_416,
        downloadBytes: 34_359_738_368,
        totalBytes: 536_870_912_000,
        expireTs: Math.floor(now / 1000) + 180 * 86400
      }
    ]
  }

  const proxies: ProxiesSnapshot = {
    coreRunning: true,
    groups: [
      {
        name: 'PROXY',
        groupType: 'Selector',
        now: '🇸🇬 新加坡专线 01',
        all: [
          '⚡ 自动选择',
          '🇸🇬 新加坡专线 01',
          '🇸🇬 新加坡 IEPL 02',
          '🇯🇵 东京高速 01',
          '🇯🇵 大阪低延迟 02',
          '🇭🇰 香港 BGP 01',
          '🇹🇼 台北家宽 01',
          '🇺🇸 硅谷优化 01',
          '🇺🇸 西雅图住宅 02',
          '🇬🇧 伦敦专线 01',
          '🇩🇪 法兰克福 01',
          '⛓ 链式代理',
          'DIRECT'
        ],
        icon: null,
        hidden: false
      },
      {
        name: '🤖 AI 专用',
        groupType: 'Selector',
        now: '🇺🇸 西雅图住宅 02',
        all: ['🇺🇸 西雅图住宅 02', '🇺🇸 硅谷优化 01', '🇯🇵 东京高速 01', '🇸🇬 新加坡专线 01', '🇬🇧 伦敦专线 01'],
        icon: null,
        hidden: false
      },
      {
        name: '🎬 流媒体解锁',
        groupType: 'Selector',
        now: '🇭🇰 香港 BGP 01',
        all: ['🇭🇰 香港 BGP 01', '🇹🇼 台北家宽 01', '🇯🇵 东京高速 01', '🇸🇬 新加坡专线 01', '🇺🇸 硅谷优化 01'],
        icon: null,
        hidden: false
      },
      {
        name: '⚡ 自建节点',
        groupType: 'Selector',
        now: '🇸🇬 自建 HY2-SG',
        all: ['🇸🇬 自建 HY2-SG', '🇯🇵 自建 Reality-JP', '🇩🇪 法兰克福 01'],
        icon: null,
        hidden: false
      },
      {
        name: '⛓ 链式代理',
        groupType: 'Selector',
        now: '香港中转 → 新加坡专线',
        all: ['香港中转 → 新加坡专线', '东京中转 → 美国住宅'],
        icon: null,
        hidden: false
      }
    ],
    nodes: {
      '⚡ 自动选择': { name: '⚡ 自动选择', proxyType: 'URLTest', now: '🇭🇰 香港 BGP 01', all: ['🇭🇰 香港 BGP 01', '🇸🇬 新加坡专线 01', '🇯🇵 东京高速 01'], delay: 42, dialerProxy: null, udp: true },
      '⛓ 链式代理': { name: '⛓ 链式代理', proxyType: 'Selector', now: '香港中转 → 新加坡专线', all: ['香港中转 → 新加坡专线', '东京中转 → 美国住宅'], delay: 94, dialerProxy: null, udp: true },
      '🇭🇰 香港 BGP 01': { name: '🇭🇰 香港 BGP 01', proxyType: 'Hysteria2', now: null, all: [], delay: 42, dialerProxy: null, udp: true },
      '🇸🇬 新加坡专线 01': { name: '🇸🇬 新加坡专线 01', proxyType: 'VLESS', now: null, all: [], delay: 68, dialerProxy: null, udp: true },
      '🇸🇬 新加坡 IEPL 02': { name: '🇸🇬 新加坡 IEPL 02', proxyType: 'Trojan', now: null, all: [], delay: 74, dialerProxy: null, udp: true },
      '🇸🇬 自建 HY2-SG': { name: '🇸🇬 自建 HY2-SG', proxyType: 'Hysteria2', now: null, all: [], delay: 81, dialerProxy: null, udp: true },
      '🇯🇵 东京高速 01': { name: '🇯🇵 东京高速 01', proxyType: 'Hysteria2', now: null, all: [], delay: 56, dialerProxy: null, udp: true },
      '🇯🇵 大阪低延迟 02': { name: '🇯🇵 大阪低延迟 02', proxyType: 'VLESS', now: null, all: [], delay: 63, dialerProxy: null, udp: true },
      '🇯🇵 自建 Reality-JP': { name: '🇯🇵 自建 Reality-JP', proxyType: 'VLESS', now: null, all: [], delay: 71, dialerProxy: null, udp: true },
      '🇹🇼 台北家宽 01': { name: '🇹🇼 台北家宽 01', proxyType: 'Shadowsocks', now: null, all: [], delay: 59, dialerProxy: null, udp: true },
      '🇺🇸 硅谷优化 01': { name: '🇺🇸 硅谷优化 01', proxyType: 'VLESS', now: null, all: [], delay: 148, dialerProxy: null, udp: true },
      '🇺🇸 西雅图住宅 02': { name: '🇺🇸 西雅图住宅 02', proxyType: 'Hysteria2', now: null, all: [], delay: 162, dialerProxy: null, udp: true },
      '🇬🇧 伦敦专线 01': { name: '🇬🇧 伦敦专线 01', proxyType: 'Trojan', now: null, all: [], delay: 196, dialerProxy: null, udp: true },
      '🇩🇪 法兰克福 01': { name: '🇩🇪 法兰克福 01', proxyType: 'VLESS', now: null, all: [], delay: 214, dialerProxy: null, udp: true },
      '香港中转 → 新加坡专线': { name: '香港中转 → 新加坡专线', proxyType: 'Hysteria2', now: null, all: [], delay: 94, dialerProxy: '🇭🇰 香港 BGP 01', udp: true },
      '东京中转 → 美国住宅': { name: '东京中转 → 美国住宅', proxyType: 'VLESS', now: null, all: [], delay: 178, dialerProxy: '🇯🇵 东京高速 01', udp: true },
      DIRECT: { name: 'DIRECT', proxyType: 'Direct', now: null, all: [], delay: 1, dialerProxy: null, udp: true }
    }
  }

  const nodeIppure: Record<string, ExitIpInfo> = {
    '🇸🇬 新加坡专线 01': {
      ip: '203.0.113.42',
      country: 'Singapore',
      countryCode: 'SG',
      city: 'Singapore',
      isp: 'Demo Cloud Network Pte.',
      asn: 'AS64512',
      riskScore: 18,
      purityScore: 82,
      riskLevel: 'low',
      networkType: 'residential',
      isNative: true,
      isResidential: true,
      latitude: 1.3521,
      longitude: 103.8198,
      viaProxy: true,
      error: null
    },
    '🇺🇸 西雅图住宅 02': {
      ip: '198.51.100.88',
      country: 'United States',
      countryCode: 'US',
      city: 'Seattle',
      isp: 'Demo Fiber Residential LLC',
      asn: 'AS64513',
      riskScore: 12,
      purityScore: 88,
      riskLevel: 'low',
      networkType: 'residential',
      isNative: true,
      isResidential: true,
      latitude: 47.6062,
      longitude: -122.3321,
      viaProxy: true,
      error: null
    },
    '🇭🇰 香港 BGP 01': {
      ip: '192.0.2.55',
      country: 'Hong Kong',
      countryCode: 'HK',
      city: 'Central',
      isp: 'Demo APAC Telecom',
      asn: 'AS64514',
      riskScore: 28,
      purityScore: 72,
      riskLevel: 'low',
      networkType: 'datacenter',
      isNative: true,
      isResidential: false,
      latitude: 22.3193,
      longitude: 114.1694,
      viaProxy: true,
      error: null
    },
    '🇯🇵 东京高速 01': {
      ip: '198.51.100.24',
      country: 'Japan',
      countryCode: 'JP',
      city: 'Tokyo',
      isp: 'Demo Tokyo Transit',
      asn: 'AS64515',
      riskScore: 21,
      purityScore: 79,
      riskLevel: 'low',
      networkType: 'datacenter',
      isNative: true,
      isResidential: false,
      latitude: 35.6762,
      longitude: 139.6503,
      viaProxy: true,
      error: null
    }
  }

  const chains: ChainedProxyRule[] = [
    {
      id: 'demo-chain-1',
      name: '香港中转 → 新加坡专线',
      landingNode: '🇸🇬 新加坡专线 01',
      dialerProxy: '🇭🇰 香港 BGP 01',
      enabled: true,
      note: '国内低延迟入口接高纯净度落地节点'
    },
    {
      id: 'demo-chain-2',
      name: '东京中转 → 美国住宅',
      landingNode: '🇺🇸 西雅图住宅 02',
      dialerProxy: '🇯🇵 东京高速 01',
      enabled: true,
      note: 'AI 与流媒体稳定出口双跳链路'
    }
  ]

  const appRules: AppProxyRule[] = [
    {
      id: 'demo-app-cursor',
      name: 'Cursor',
      enabled: true,
      matchKind: 'installedApp',
      matchValue: 'Cursor.exe',
      exePath: 'C:\\Users\\Demo\\AppData\\Local\\Programs\\cursor\\Cursor.exe',
      iconDataUrl: null,
      includeChildren: true,
      cmdlinePattern: null,
      target: { kind: 'proxyGroup', group: '🤖 AI 专用' },
      verifiedHits: 42,
      lastExitIp: '198.51.100.88'
    },
    {
      id: 'demo-app-claude',
      name: 'Claude Desktop',
      enabled: true,
      matchKind: 'installedApp',
      matchValue: 'Claude.exe',
      exePath: 'C:\\Users\\Demo\\AppData\\Local\\Programs\\Claude\\Claude.exe',
      iconDataUrl: null,
      includeChildren: true,
      cmdlinePattern: null,
      target: { kind: 'proxyNode', group: '🤖 AI 专用', node: '🇺🇸 西雅图住宅 02' },
      verifiedHits: 28,
      lastExitIp: '198.51.100.88'
    },
    {
      id: 'demo-app-discord',
      name: 'Discord',
      enabled: true,
      matchKind: 'installedApp',
      matchValue: 'Discord.exe',
      exePath: 'C:\\Users\\Demo\\AppData\\Local\\Discord\\app-1.0.9\\Discord.exe',
      iconDataUrl: null,
      includeChildren: true,
      cmdlinePattern: null,
      target: { kind: 'proxyGroup', group: 'PROXY' },
      verifiedHits: 64,
      lastExitIp: '203.0.113.42'
    },
    {
      id: 'demo-app-steam',
      name: 'Steam',
      enabled: true,
      matchKind: 'installedApp',
      matchValue: 'steam.exe',
      exePath: 'C:\\Program Files (x86)\\Steam\\steam.exe',
      iconDataUrl: null,
      includeChildren: true,
      cmdlinePattern: null,
      target: { kind: 'direct' },
      verifiedHits: 118,
      lastExitIp: null
    },
    {
      id: 'demo-app-valorant',
      name: 'VALORANT',
      enabled: true,
      matchKind: 'installedApp',
      matchValue: 'VALORANT-Win64-Shipping.exe',
      exePath: 'C:\\Riot Games\\VALORANT\\live\\VALORANT-Win64-Shipping.exe',
      iconDataUrl: null,
      includeChildren: true,
      cmdlinePattern: null,
      target: { kind: 'direct' },
      verifiedHits: 92,
      lastExitIp: null
    }
  ]

  const userRules: UserRuleOverride[] = [
    { id: 'demo-ur-1', enabled: true, ruleType: 'DOMAIN-SUFFIX', payload: 'openai.com', target: '🤖 AI 专用', noResolve: false, comment: 'OpenAI 全家桶' },
    { id: 'demo-ur-2', enabled: true, ruleType: 'DOMAIN-SUFFIX', payload: 'anthropic.com', target: '🤖 AI 专用', noResolve: false, comment: 'Claude 服务' },
    { id: 'demo-ur-3', enabled: true, ruleType: 'DOMAIN-SUFFIX', payload: 'github.com', target: 'PROXY', noResolve: false, comment: 'GitHub 加速' },
    { id: 'demo-ur-4', enabled: true, ruleType: 'DOMAIN-SUFFIX', payload: 'netflix.com', target: '🎬 流媒体解锁', noResolve: false, comment: '流媒体专用组' },
    { id: 'demo-ur-5', enabled: true, ruleType: 'IP-CIDR', payload: '10.126.126.0/24', target: 'DIRECT', noResolve: true, comment: '异地组网直连共存' },
    { id: 'demo-ur-6', enabled: true, ruleType: 'DOMAIN-SUFFIX', payload: 'local', target: 'DIRECT', noResolve: false, comment: '局域网 mDNS' }
  ]

  const connections: ConnectionItem[] = [
    {
      id: 'demo-c1',
      host: 'api.anthropic.com',
      destinationIp: '198.51.100.88',
      destinationPort: '443',
      network: 'tcp',
      process: 'Cursor.exe',
      processPath: 'C:\\Users\\Demo\\AppData\\Local\\Programs\\cursor\\Cursor.exe',
      rule: 'DOMAIN-SUFFIX',
      rulePayload: 'anthropic.com',
      chains: ['🇺🇸 西雅图住宅 02', '🤖 AI 专用'],
      upload: 42_180,
      download: 382_400,
      start: new Date(now - 34_000).toISOString(),
      sourceIp: '127.0.0.1',
      sourcePort: '53210',
      inboundName: 'mixed-in',
      inboundIp: '127.0.0.1',
      inboundPort: '17890',
      connType: 'HTTP',
      dnsMode: 'redir-host',
      sniffHost: 'api.anthropic.com',
      specialProxy: '🤖 AI 专用',
      interfaceName: '以太网'
    },
    {
      id: 'demo-c2',
      host: 'github.com',
      destinationIp: '203.0.113.19',
      destinationPort: '443',
      network: 'tcp',
      process: 'git-remote-https.exe',
      processPath: 'C:\\Program Files\\Git\\mingw64\\bin\\git-remote-https.exe',
      rule: 'DOMAIN-SUFFIX',
      rulePayload: 'github.com',
      chains: ['🇸🇬 新加坡专线 01', 'PROXY'],
      upload: 128_500,
      download: 2_840_000,
      start: new Date(now - 72_000).toISOString(),
      sourceIp: '127.0.0.1',
      sourcePort: '53422',
      inboundName: 'mixed-in',
      inboundIp: '127.0.0.1',
      inboundPort: '17890',
      connType: 'SOCKS5',
      dnsMode: 'redir-host',
      sniffHost: 'github.com',
      specialProxy: 'PROXY',
      interfaceName: 'WLAN'
    },
    {
      id: 'demo-c3',
      host: 'www.netflix.com',
      destinationIp: '192.0.2.55',
      destinationPort: '443',
      network: 'tcp',
      process: 'chrome.exe',
      processPath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      rule: 'DOMAIN-SUFFIX',
      rulePayload: 'netflix.com',
      chains: ['🇭🇰 香港 BGP 01', '🎬 流媒体解锁'],
      upload: 64_000,
      download: 18_420_000,
      start: new Date(now - 140_000).toISOString(),
      sourceIp: '127.0.0.1',
      sourcePort: '54108',
      inboundName: 'mixed-in',
      inboundIp: '127.0.0.1',
      inboundPort: '17890',
      connType: 'HTTP',
      dnsMode: 'redir-host',
      sniffHost: 'www.netflix.com',
      specialProxy: '🎬 流媒体解锁',
      interfaceName: '以太网'
    },
    {
      id: 'demo-c4',
      host: 'discord.com',
      destinationIp: '203.0.113.42',
      destinationPort: '443',
      network: 'udp',
      process: 'Discord.exe',
      processPath: 'C:\\Users\\Demo\\AppData\\Local\\Discord\\Discord.exe',
      rule: 'PROCESS-NAME',
      rulePayload: 'Discord.exe',
      chains: ['🇸🇬 新加坡专线 01', 'PROXY'],
      upload: 312_000,
      download: 980_000,
      start: new Date(now - 260_000).toISOString(),
      sourceIp: '127.0.0.1',
      sourcePort: '54901',
      inboundName: 'tun-in',
      inboundIp: '198.18.0.1',
      inboundPort: '0',
      connType: 'TUN',
      dnsMode: 'normal',
      sniffHost: 'discord.com',
      specialProxy: 'PROXY',
      interfaceName: 'WLAN'
    },
    {
      id: 'demo-c5',
      host: 'cdn.steamstatic.com',
      destinationIp: '192.0.2.88',
      destinationPort: '443',
      network: 'tcp',
      process: 'steam.exe',
      processPath: 'C:\\Program Files (x86)\\Steam\\steam.exe',
      rule: 'PROCESS-NAME',
      rulePayload: 'steam.exe',
      chains: ['DIRECT'],
      upload: 18_400,
      download: 44_200_000,
      start: new Date(now - 95_000).toISOString(),
      sourceIp: '192.168.1.102',
      sourcePort: '60211',
      inboundName: 'tun-in',
      inboundIp: '198.18.0.1',
      inboundPort: '0',
      connType: 'TUN',
      dnsMode: 'normal',
      sniffHost: 'cdn.steamstatic.com',
      specialProxy: '',
      interfaceName: '以太网'
    },
    {
      id: 'demo-c6',
      host: 'api.openai.com',
      destinationIp: '198.51.100.88',
      destinationPort: '443',
      network: 'tcp',
      process: 'node.exe',
      processPath: 'C:\\Program Files\\nodejs\\node.exe',
      rule: 'DOMAIN-SUFFIX',
      rulePayload: 'openai.com',
      chains: ['🇺🇸 西雅图住宅 02', '🤖 AI 专用'],
      upload: 92_400,
      download: 645_000,
      start: new Date(now - 19_000).toISOString(),
      sourceIp: '127.0.0.1',
      sourcePort: '55110',
      inboundName: 'pool-20101',
      inboundIp: '127.0.0.1',
      inboundPort: '20101',
      connType: 'SOCKS5',
      dnsMode: 'redir-host',
      sniffHost: 'api.openai.com',
      specialProxy: '🤖 AI 专用',
      interfaceName: '以太网'
    }
  ]

  const overlayMeshConfig: OverlayMeshConfig = {
    enabled: true,
    mode: 'external_coexist',
    virtualCidrs: ['100.64.0.0/10', '100.100.100.100/32', 'fd7a:115c:a1e0::/48', '10.126.126.0/24', '10.144.144.0/24'],
    meshDomains: ['+.ts.net', '+.mesh.local'],
    tailscaleDnsServer: '100.100.100.100',
    managedEasytierEnabled: false,
    easytierBinaryPath: '',
    easytierSocks5Port: 17902,
    easytierIpv4: '10.126.126.2',
    easytierNetworkName: 'office-mesh',
    easytierNetworkSecret: 'demo-only-key',
    easytierPeers: ['tcp://public.easytier.top:11010'],
    easytierCoexistEnabled: true,
    tailscaleCoexistEnabled: true,
    easytierCidrs: ['10.126.126.0/24', '10.144.144.0/24'],
    easytierDomains: ['+.mesh.local'],
    tailscaleCidrs: ['100.64.0.0/10', '100.100.100.100/32', 'fd7a:115c:a1e0::/48'],
    tailscaleDomains: ['+.ts.net'],
    easytierRunMode: 'normal',
    easytierConfigServer: '',
    easytierConfigServerEnabled: false,
    easytierMachineId: 'demo-machine-0001',
    easytierLogLevel: 'info',
    easytierCliPath: '',
    easytierActiveNetworkId: 'office-mesh',
    easytierNetworks: [
      makeEtProfile({
        id: 'office-mesh',
        instanceName: 'office-mesh（办公内网）',
        networkName: 'office-mesh',
        ipv4: '10.126.126.2',
        autoStart: true
      }),
      makeEtProfile({
        id: 'cloud-cluster',
        instanceName: 'cloud-cluster（云端节点组）',
        networkName: 'cloud-cluster',
        ipv4: '10.144.144.2',
        autoStart: true
      }),
      makeEtProfile({
        id: 'homelab-nas',
        instanceName: 'homelab-nas（家庭存储）',
        networkName: 'homelab-nas',
        ipv4: '10.144.150.2',
        autoStart: false
      })
    ]
  }

  const linkAggConfig: LinkAggregationConfig = {
    enabled: true,
    listenPort: 17901,
    scheduler: 'adaptive_balanced',
    failoverRetries: 2,
    quarantineThreshold: 3,
    quarantineSecs: 12,
    heavyFlowThresholdKib: 64,
    dialTimeoutMs: 4000,
    strictSourceBind: true,
    skipUnsupportedIpFamily: true,
    udpRelayEnabled: true,
    autoRefreshNics: true,
    nicRefreshIntervalSecs: 3,
    legs: [
      { id: 'wlan_main', label: 'WLAN 主网卡', nicAlias: 'WLAN', ifIndex: 11, mode: 'direct', proxyName: '', weight: 10, maxActiveFlows: 0, role: 'primary', enabled: true },
      { id: 'eth_aux', label: '以太网辅助链路', nicAlias: '以太网', ifIndex: 7, mode: 'direct', proxyName: '', weight: 12, maxActiveFlows: 0, role: 'primary', enabled: true },
      { id: 'sg_backup', label: '新加坡备选代理链路', nicAlias: '', ifIndex: 0, mode: 'proxy', proxyName: '🇸🇬 新加坡专线 01', weight: 6, maxActiveFlows: 16, role: 'backup', enabled: true }
    ]
  }

  const proxyPool: ProxyPoolConfig = {
    enabled: true,
    startPort: 20101,
    listenHost: '127.0.0.1',
    protocol: 'mixed',
    authUser: '',
    authPass: '',
    maxRiskScore: 65,
    autoDisableHighRisk: true,
    entries: [
      { id: 'pool-1', port: 20101, proxyName: '🇺🇸 西雅图住宅 02', enabled: true, remark: 'AI / 编程专用出口', lastDelayMs: 162, lastExitIp: nodeIppure['🇺🇸 西雅图住宅 02'], checkedAt: nowIso },
      { id: 'pool-2', port: 20102, proxyName: '🇸🇬 新加坡专线 01', enabled: true, remark: '主力低风险出口', lastDelayMs: 68, lastExitIp: nodeIppure['🇸🇬 新加坡专线 01'], checkedAt: nowIso },
      { id: 'pool-3', port: 20103, proxyName: '🇯🇵 东京高速 01', enabled: true, remark: '亚太研发镜像', lastDelayMs: 56, lastExitIp: nodeIppure['🇯🇵 东京高速 01'], checkedAt: nowIso },
      { id: 'pool-4', port: 20104, proxyName: '🇭🇰 香港 BGP 01', enabled: true, remark: '超低延迟中转', lastDelayMs: 42, lastExitIp: nodeIppure['🇭🇰 香港 BGP 01'], checkedAt: nowIso }
    ]
  }

  const makeSamples = (baseRtt: number, baseScore: number) =>
    Array.from({ length: 16 }, (_, i) => ({
      tsMs: now - (15 - i) * 60_000,
      avgRttMs: Math.max(12, Math.round(baseRtt + Math.sin(i * 0.7) * 8)),
      jitterMs: Math.max(2, Math.round(4 + Math.abs(Math.cos(i * 0.5)) * 4)),
      lossPct: i === 9 ? 5 : 0,
      downMbps: Math.round(92 + Math.cos(i * 0.4) * 24),
      score: Math.min(100, Math.max(60, Math.round(baseScore + Math.sin(i * 0.35) * 4))),
      ok: true
    }))

  const nodeMonitor: NodeMonitorSnapshot = {
    config: {
      targets: [
        { id: 'nm-sg', name: '新加坡专线 01', kind: 'node', proxyGroup: 'PROXY', proxyName: '🇸🇬 新加坡专线 01', enabled: true },
        { id: 'nm-jp', name: '东京高速 01', kind: 'node', proxyGroup: 'PROXY', proxyName: '🇯🇵 东京高速 01', enabled: true },
        { id: 'nm-us', name: '西雅图住宅 02', kind: 'node', proxyGroup: '🤖 AI 专用', proxyName: '🇺🇸 西雅图住宅 02', enabled: true },
        { id: 'nm-vps', name: '示例 VPS-01', kind: 'vps', vpsHost: '203.0.113.100', vpsPort: 443, enabled: true }
      ],
      policy: {
        enabled: true,
        intervalSecs: 60,
        sampleCount: 3,
        bandwidthTestUrl: 'https://speed.cloudflare.com/__down?bytes=4194304',
        bandwidthMaxBytes: 4 * 1024 * 1024,
        autoSwitchEnabled: true,
        targetGroup: 'PROXY',
        failStreakThreshold: 2,
        scoreMargin: 12,
        cooldownSecs: 60
      }
    },
    states: [
      { targetId: 'nm-sg', online: true, avgRttMs: 68, p95RttMs: 79, jitterMs: 4, lossPct: 0, downMbps: 168, score: 94, failStreak: 0, lastCheckedMs: now, ippureCountryCode: 'SG', ippureRiskScore: 18, history: makeSamples(68, 94) },
      { targetId: 'nm-jp', online: true, avgRttMs: 56, p95RttMs: 68, jitterMs: 5, lossPct: 0, downMbps: 182, score: 92, failStreak: 0, lastCheckedMs: now, ippureCountryCode: 'JP', ippureRiskScore: 21, history: makeSamples(56, 92) },
      { targetId: 'nm-us', online: true, avgRttMs: 162, p95RttMs: 184, jitterMs: 9, lossPct: 0, downMbps: 112, score: 86, failStreak: 0, lastCheckedMs: now, ippureCountryCode: 'US', ippureRiskScore: 12, history: makeSamples(162, 86) },
      { targetId: 'nm-vps', online: true, avgRttMs: 74, p95RttMs: 88, jitterMs: 6, lossPct: 0, downMbps: 135, score: 89, failStreak: 0, lastCheckedMs: now, ippureCountryCode: 'SG', ippureRiskScore: 24, history: makeSamples(74, 89) }
    ],
    switchLogs: [
      { tsMs: now - 420_000, group: 'PROXY', fromNode: '🇭🇰 香港 BGP 01', toNode: '🇸🇬 新加坡专线 01', reason: '综合评分提升 +14（低抖动且高纯净度）', scoreFrom: 80, scoreTo: 94 }
    ],
    lastAutoSwitchMs: now - 420_000,
    updatedAtMs: now
  }

  const latestAuditReport: SixLayerAuditReport = {
    checkedAt: nowIso,
    overall: 'ok',
    systemProxyEnabled: true,
    systemProxyServer: '127.0.0.1:17890',
    wpadEnabled: false,
    dnsServers: ['223.5.5.5', '119.29.29.29'],
    fakeIpResidual: false,
    activePorts: [17890, 17897, 17901, 20101, 20102, 20103, 20104],
    portBindings: [
      { port: 17890, pid: 12480, processName: 'mihomo.exe' },
      { port: 17897, pid: 12480, processName: 'mihomo.exe' },
      { port: 17901, pid: 9420, processName: 'prismline.exe' }
    ],
    items: [
      { layer: 1, title: '系统代理与 WinINET 状态', status: 'ok', detail: '已接管 127.0.0.1:17890，PAC 与 WPAD 无冲突', fixableId: null },
      { layer: 2, title: '环境变量与 Git 代理', status: 'ok', detail: '未检测到残留失效 HTTP_PROXY', fixableId: null },
      { layer: 3, title: 'WinHTTP 与系统服务', status: 'ok', detail: 'Direct access 干净无劫持', fixableId: null },
      { layer: 4, title: 'DNS 完整性与 Fake-IP 残留', status: 'ok', detail: 'DNS 上游响应正常，无脏缓存残留', fixableId: null },
      { layer: 5, title: 'TUN / 异地组网网卡共存', status: 'ok', detail: '2 个 EasyTier 网络已通过规则直连共存', fixableId: null },
      { layer: 6, title: '本机监听端口归属校验', status: 'warn', detail: '检测到 1 个历史测试端口 20109 未纳入托管（可安全清理提示）', fixableId: 'clear_sysproxy' }
    ]
  }

  return {
    settingsPatch: {
      ...baseSettings,
      systemProxyEnabled: true,
      systemProxyMode: 'manual',
      proxyMode: 'rule',
      appSplitEnabled: true,
      autoStartCore: true
    },
    coreStartedAtMs: now - 3 * 3600_000 - 14 * 60_000,
    uploadTotal: 194_600_000,
    downloadTotal: 1_842_000_000,
    profiles,
    proxies,
    chains,
    appRules,
    userRules,
    connections,
    telemetryHistory,
    nodeIppure,
    overlayMeshConfig,
    easytierRunningIds: ['office-mesh', 'cloud-cluster'],
    linkAggConfig,
    proxyPool,
    nodeMonitor,
    latestAuditReport
  }
}
