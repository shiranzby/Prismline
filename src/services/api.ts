import {
  BUILTIN_SERVICE_PROBES,
  DEFAULT_ADVANCED_CUSTOMIZATION,
  DEFAULT_DASHBOARD_PROBE_IDS,
  DEFAULT_TOOLBOX_PROBE_IDS,
  MUX_OUTBOUND_NAME,
  OVERLAY_OUTBOUND_NAME,
  isSafePublicHttpUrl,
  normalizeAdvancedCustomization,
  type AppProxyRule,
  type AppProxySyncRunResult,
  type AppProxySyncSnapshot,
  type AppSettings,
  type ChainedProxyRule,
  type CloseConnectionsResult,
  type ConnectionItem,
  type ConnectivityTargetResult,
  type CoreReleaseCheck,
  type CoreStatus,
  type CustomAppProxyConfig,
  type CustomFontMeta,
  type CustomNodeImportResult,
  type CustomProxyNodeView,
  type DeepNetProbesReport,
  type DnsHijackReport,
  type DnsQueryResponse,
  type DnsQueryType,
  type EasyTierInstanceRuntime,
  type EasyTierNetworkProfile,
  type EasyTierReleaseInfo,
  type EasyTierVpnPortalStatus,
  type EgressAiProbeReport,
  type ExitIpInfo,
  type FontInventory,
  type GeoAssetInfo,
  type InstalledAppInfo,
  type LinkAggregationConfig,
  type LinkAggregationSelftestResult,
  type LinkAggregationSnapshot,
  type LiveTelemetrySnapshot,
  type MonitorSwitchLogEntry,
  type NicMetricsSnapshot,
  type NodeMonitorConfig,
  type NodeMonitorSnapshot,
  type OverlayMeshConfig,
  type OverlayMeshSnapshot,
  type TailscaleInstallerInfo,
  type OverrideDiffPreview,
  type OverrideItem,
  type OverrideStore,
  type ParsedRuleRow,
  type ProxyUriBatchResult,
  type ProfileStore,
  type ProxiesSnapshot,
  type ProxyPoolConfig,
  type ProxyProviderView,
  type RepairSnapshotMeta,
  type RuleMatchResult,
  type RuleProviderView,
  type RunningProcessInfo,
  type ServiceStatusSnapshot,
  type UrlSchemeStatus,
  type SixLayerAuditReport,
  type SystemConnectionsSnapshot,
  type TailscaleSelfInfo,
  type TargetLatencyProbe,
  type TelemetrySpeedPoint,
  type TrafficBucketWindow,
  type TrafficStatsReport,
  type UserRuleOverride,
  type UwpLoopbackApp,
  type WinDivertStatus,
  type BandwidthSpeedtestReport,
  type LiveTrayMetrics,
  type LocalBackupEntry,
  type LogCacheSummary,
  type MirrorProbeResult,
  type RouteTraceReport,
  type UnifiedUpdateCheckResult,
  type WebDavBackupEntry,
  type StartupPrivilegeSnapshot
} from '../types/sparklex'
import { buildDemoSeed } from './demoSeed'

export type FileDragDropEvent =
  | { type: 'enter'; paths: string[] }
  | { type: 'over' }
  | { type: 'drop'; paths: string[] }
  | { type: 'leave' }

export function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(cmd, args)
}

function parseAndNormalizeHotkeyCombo(raw: string): string | null {
  const trimmed = (raw || '').trim()
  if (!trimmed) return null
  if (trimmed.length > 64 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new Error('快捷键格式非法')
  }
  let ctrl = false
  let alt = false
  let shift = false
  let win = false
  let mainKey: { label: string; isFkey: boolean } | null = null
  for (const part of trimmed.split('+').map((p) => p.trim()).filter(Boolean)) {
    const upper = part.toUpperCase()
    if (upper === 'CTRL' || upper === 'CONTROL') ctrl = true
    else if (upper === 'ALT') alt = true
    else if (upper === 'SHIFT') shift = true
    else if (upper === 'WIN' || upper === 'META' || upper === 'SUPER') win = true
    else {
      if (mainKey) throw new Error(`快捷键只能包含一个主键: ${trimmed}`)
      let label = ''
      let isFkey = false
      if (/^[A-Z0-9]$/.test(upper)) {
        label = upper
      } else if (/^F([1-9]|1[0-2])$/.test(upper)) {
        label = upper
        isFkey = true
      } else if (upper === 'SPACE') {
        label = 'Space'
      } else if (upper === 'INSERT' || upper === 'INS') {
        label = 'Insert'
      } else if (upper === 'DELETE' || upper === 'DEL') {
        label = 'Delete'
      } else if (upper === 'HOME') {
        label = 'Home'
      } else if (upper === 'END') {
        label = 'End'
      } else if (upper === 'PAGEUP' || upper === 'PGUP') {
        label = 'PageUp'
      } else if (upper === 'PAGEDOWN' || upper === 'PGDN') {
        label = 'PageDown'
      } else {
        throw new Error(`不支持的快捷键按键: ${part}`)
      }
      mainKey = { label, isFkey }
    }
  }
  if (!mainKey) throw new Error(`快捷键缺少主键: ${trimmed}`)
  if (!ctrl && !alt && !shift && !win) {
    throw new Error(`全局快捷键必须至少包含一个修饰键 (Ctrl/Alt/Shift/Win): ${trimmed}`)
  }
  if (!ctrl && !alt && !win && shift && !mainKey.isFkey) {
    throw new Error(`请勿仅使用 Shift + 字符作为全局快捷键（请搭配 Ctrl / Alt / Win）: ${trimmed}`)
  }
  if (
    ctrl &&
    !alt &&
    !shift &&
    !win &&
    ['C', 'V', 'X', 'Z', 'A', 'S', 'W', 'Q'].includes(mainKey.label)
  ) {
    throw new Error(`快捷键 Ctrl+${mainKey.label} 为系统常用编辑键，请改用组合键`)
  }
  const mods: string[] = []
  if (ctrl) mods.push('Ctrl')
  if (alt) mods.push('Alt')
  if (shift) mods.push('Shift')
  if (win) mods.push('Win')
  return [...mods, mainKey.label].join('+')
}

// Rich mock state for Vite browser preview & unit tests
let mockSettings: AppSettings = {
  uiMode: 'simple',
  skin: 'sparkle',
  brandName: 'Prismline',
  brandSubtitle: '按应用分流 · 链式代理 · 自愈工作台',
  mixedPort: 17890,
  controllerPort: 17897,
  controllerSecret: '',
  proxyMode: 'rule',
  dnsEnhancedMode: 'redir-host',
  dnsOverrideProtection: true,
  customNameservers: ['223.5.5.5', '119.29.29.29'],
  engineMode: 'ruleInject',
  systemProxyEnabled: false,
  systemProxyMode: 'off',
  pacPort: 17899,
  pacCustomBypass: ['localhost', '127.0.0.1', '*.local', '*.lan'],
  tunEnabled: false,
  mihomoPath: null,
  font: {
    preference: 'auto',
    customFontId: null,
    fontSize: 14,
    fontWeight: 400,
    clearTypeSharp: true
  },
  webdav: {
    url: 'https://dav.jianguoyun.com/dav/',
    username: '',
    password: '',
    backupPath: 'Prismline'
  },
  delayTestUrl: 'https://www.gstatic.com/generate_204',
  advanced: structuredClone(DEFAULT_ADVANCED_CUSTOMIZATION),
  appSplitEnabled: true,
  appSplitMode: 'auto',
  appDefaultProxyGroup: '',
  appDefaultProxyTarget: null,
  appTunIntegration: false,
  directBypassLanTargets: [],
  directBypassExcludeGateway: true,
  launchAtLogin: false,
  launchAtLoginElevated: false,
  silentAutostart: true,
  startMinimized: false,
  closeToTray: true,
  autoStartCore: true,
  autoRunBaselineAudit: true,
  hotkeys: {
    toggleWindow: '',
    cycleSysproxy: '',
    toggleTun: '',
    cycleProxyMode: ''
  },
  floatingWidgetEnabled: false,
  floatingWidgetX: null,
  floatingWidgetY: null
}

let mockProfiles: ProfileStore = {
  activeId: 'demo-sg',
  profiles: [
    {
      id: 'demo-sg',
      name: '🇸🇬 新加坡与主力混合订阅 (示例)',
      url: 'https://sg.example.invalid/sub',
      updatedAt: new Date().toISOString(),
      proxyCount: 8,
      groupCount: 3,
      chainedCount: 2,
      ruleCount: 16348,
      providerCount: 2,
      uploadBytes: 12_884_901_888,
      downloadBytes: 45_097_156_608,
      totalBytes: 214_748_364_800,
      expireTs: Math.floor(Date.now() / 1000) + 45 * 86400
    }
  ]
}

let mockChains: ChainedProxyRule[] = [
  {
    id: 'chain-1',
    name: '香港中转 → 自有 SG-HY2',
    landingNode: 'SG|SG-HY2 · 自有新加坡',
    dialerProxy: 'HK|HK-HY2 · 香港',
    enabled: true,
    note: '保留原订阅 dialer-proxy 并支持可视化组装'
  }
]

let mockAppRules: AppProxyRule[] = [
  {
    id: 'app-valorant',
    name: '无畏契约 (VALORANT)',
    enabled: true,
    matchKind: 'installedApp',
    matchValue: 'VALORANT-Win64-Shipping.exe',
    exePath: 'C:\\Riot Games\\VALORANT\\live\\ShooterGame\\Binaries\\Win64\\VALORANT-Win64-Shipping.exe',
    iconDataUrl: null,
    includeChildren: true,
    cmdlinePattern: null,
    target: { kind: 'direct' },
    verifiedHits: 0,
    lastExitIp: null
  },
  {
    id: 'app-antigravity',
    name: 'Antigravity',
    enabled: true,
    matchKind: 'installedApp',
    matchValue: 'Antigravity.exe',
    exePath: 'C:\\Users\\Demo\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe',
    iconDataUrl: null,
    includeChildren: true,
    cmdlinePattern: null,
    target: { kind: 'proxyNode', group: 'SG-VPS', node: 'SG|SG-HY2 · 自有新加坡' },
    verifiedHits: 12,
    lastExitIp: '203.0.113.50'
  }
]

let mockUserRules: UserRuleOverride[] = [
  {
    id: 'ur-openai',
    enabled: true,
    ruleType: 'DOMAIN-SUFFIX',
    payload: 'openai.com',
    target: 'PROXY',
    noResolve: false,
    comment: 'OpenAI 走代理组'
  },
  {
    id: 'ur-lan-home',
    enabled: true,
    ruleType: 'IP-CIDR',
    payload: '192.168.50.0/24',
    target: 'DIRECT',
    noResolve: true,
    comment: '家庭内网直连'
  }
]

let mockProxies: ProxiesSnapshot = {
  coreRunning: false,
  groups: [
    {
      name: 'PROXY',
      groupType: 'Selector',
      now: 'SG-VPS',
      all: ['SG-VPS', '⛓ 链式代理', 'HK|HK-HY2 · 香港', 'JP|JP-HY2 · 日本·经港', 'DIRECT'],
      icon: null,
      hidden: false
    },
    {
      name: 'SG-VPS',
      groupType: 'Selector',
      now: 'SG|SG-HY2 · 自有新加坡',
      all: ['SG|SG-HY2 · 自有新加坡', 'SG|AWS新加坡01', 'SG|AWS新加坡02'],
      icon: null,
      hidden: false
    },
    {
      name: '⛓ 链式代理',
      groupType: 'Selector',
      now: '香港中转 → 自有 SG-HY2',
      all: ['香港中转 → 自有 SG-HY2', 'JP|JP-HY2 · 日本·经港'],
      icon: null,
      hidden: false
    }
  ],
  nodes: {
    'SG-VPS': {
      name: 'SG-VPS',
      proxyType: 'Selector',
      now: 'SG|SG-HY2 · 自有新加坡',
      all: ['SG|SG-HY2 · 自有新加坡', 'SG|AWS新加坡01', 'SG|AWS新加坡02'],
      delay: 148,
      dialerProxy: null,
      udp: true
    },
    '⛓ 链式代理': {
      name: '⛓ 链式代理',
      proxyType: 'Selector',
      now: '香港中转 → 自有 SG-HY2',
      all: ['香港中转 → 自有 SG-HY2', 'JP|JP-HY2 · 日本·经港'],
      delay: 162,
      dialerProxy: null,
      udp: true
    },
    'HK|HK-HY2 · 香港': {
      name: 'HK|HK-HY2 · 香港',
      proxyType: 'Hysteria2',
      now: null,
      all: [],
      delay: 98,
      dialerProxy: null,
      udp: true
    },
    'SG|SG-HY2 · 自有新加坡': {
      name: 'SG|SG-HY2 · 自有新加坡',
      proxyType: 'Hysteria2',
      now: null,
      all: [],
      delay: 155,
      dialerProxy: null,
      udp: true
    },
    'SG|AWS新加坡01': {
      name: 'SG|AWS新加坡01',
      proxyType: 'VLESS',
      now: null,
      all: [],
      delay: 186,
      dialerProxy: null,
      udp: true
    },
    'SG|AWS新加坡02': {
      name: 'SG|AWS新加坡02',
      proxyType: 'VLESS',
      now: null,
      all: [],
      delay: 0,
      dialerProxy: null,
      udp: false
    },
    'JP|JP-HY2 · 日本·经港': {
      name: 'JP|JP-HY2 · 日本·经港',
      proxyType: 'Hysteria2',
      now: null,
      all: [],
      delay: 121,
      dialerProxy: 'HK|HK-HY2 · 香港',
      udp: true
    },
    '香港中转 → 自有 SG-HY2': {
      name: '香港中转 → 自有 SG-HY2',
      proxyType: 'Hysteria2',
      now: null,
      all: [],
      delay: 162,
      dialerProxy: 'HK|HK-HY2 · 香港',
      udp: true
    },
    DIRECT: {
      name: 'DIRECT',
      proxyType: 'Direct',
      now: null,
      all: [],
      delay: 1,
      dialerProxy: null,
      udp: true
    }
  }
}

let mockCustomFonts: CustomFontMeta[] = []
const mockFontData = new Map<string, string>()
let mockCoreStartedAtMs: number | null = null
let mockCoreVersion = 'mihomo-preview'
let mockUploadTotal = 18_420_000
let mockDownloadTotal = 142_800_000
let mockTrafficCleared = false
const mockTelemetryHistory: TelemetrySpeedPoint[] = Array.from({ length: 18 }, (_, i) => ({
  tsMs: Date.now() - (17 - i) * 1000,
  upBps: 0,
  downBps: 0
}))
const mockSysTelemetryHistory: TelemetrySpeedPoint[] = Array.from({ length: 18 }, (_, i) => ({
  tsMs: Date.now() - (17 - i) * 1000,
  upBps: Math.round(12_000 + Math.abs(Math.sin(i * 0.5)) * 28_000),
  downBps: Math.round(85_000 + Math.abs(Math.cos(i * 0.45)) * 210_000)
}))

let mockConnections: ConnectionItem[] = [
  {
    id: 'conn-1',
    host: 'generativelanguage.googleapis.com',
    destinationIp: '198.51.100.10',
    destinationPort: '443',
    network: 'tcp',
    process: 'Antigravity.exe',
    processPath: 'C:\\Users\\Demo\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe',
    rule: 'PROCESS-PATH',
    rulePayload: 'C:\\Users\\Demo\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe',
    chains: ['SG|SG-HY2 · 自有新加坡', 'SG-VPS', 'PROXY'],
    upload: 24576,
    download: 184320,
    start: new Date(Date.now() - 48_000).toISOString(),
    sourceIp: '127.0.0.1',
    sourcePort: '52410',
    inboundName: 'mixed-in',
    inboundIp: '127.0.0.1',
    inboundPort: '17890',
    connType: 'HTTP',
    dnsMode: 'redir-host',
    sniffHost: 'generativelanguage.googleapis.com',
    specialProxy: 'PROXY',
    interfaceName: '以太网'
  },
  {
    id: 'conn-2',
    host: 'im.qq.com',
    destinationIp: '203.0.113.2',
    destinationPort: '443',
    network: 'tcp',
    process: 'QQ.exe',
    processPath: 'C:\\Program Files\\Tencent\\QQNT\\QQ.exe',
    rule: 'MATCH',
    rulePayload: '',
    chains: ['DIRECT'],
    upload: 4096,
    download: 12288,
    start: new Date(Date.now() - 125_000).toISOString(),
    sourceIp: '192.168.1.18',
    sourcePort: '61024',
    inboundName: 'tun-in',
    inboundIp: '198.18.0.1',
    inboundPort: '0',
    connType: 'TUN',
    dnsMode: 'normal',
    sniffHost: 'im.qq.com',
    specialProxy: '',
    interfaceName: 'WLAN'
  }
]
let mockCoreLogsCleared = false
let mockAppLogsCleared = false

const mockNodeIppureCache: Record<string, ExitIpInfo> = {}

export function resetMockNodeIppureCacheForTests(): void {
  for (const key of Object.keys(mockNodeIppureCache)) {
    delete mockNodeIppureCache[key]
  }
}

export const api = {
  isDesktop: isTauriEnv,

  async getSettings(): Promise<AppSettings> {
    if (isTauriEnv()) return tauriInvoke('get_settings')
    return structuredClone(mockSettings)
  },

  async saveSettings(settings: AppSettings): Promise<AppSettings> {
    if (isTauriEnv()) return tauriInvoke('save_settings_cmd', { settings })
    const cloned = structuredClone(settings)
    if (cloned.hotkeys) {
      const seen = new Set<string>()
      const fields: Array<[keyof typeof cloned.hotkeys, string]> = [
        ['toggleWindow', '显隐主窗口'],
        ['cycleSysproxy', '切换系统代理模式'],
        ['toggleTun', '切换 TUN 开关'],
        ['cycleProxyMode', '切换代理模式']
      ]
      for (const [k, label] of fields) {
        const normalized = parseAndNormalizeHotkeyCombo(cloned.hotkeys[k] || '')
        cloned.hotkeys[k] = normalized ?? ''
        if (normalized) {
          if (seen.has(normalized)) {
            throw new Error(`快捷键冲突：「${label}」的 ${normalized} 已被其他动作占用`)
          }
          seen.add(normalized)
        }
      }
    }
    if (cloned.appDefaultProxyTarget) {
      if (
        (cloned.appDefaultProxyTarget.kind === 'proxyNode' ||
          cloned.appDefaultProxyTarget.kind === 'proxyGroup') &&
        cloned.appDefaultProxyTarget.group.trim()
      ) {
        cloned.appDefaultProxyGroup = cloned.appDefaultProxyTarget.group.trim()
      }
    }
    mockSettings = cloned
    return structuredClone(mockSettings)
  },

  async cycleProxyMode(): Promise<AppSettings> {
    if (isTauriEnv()) return tauriInvoke('cycle_proxy_mode_cmd')
    const cur = (mockSettings.proxyMode || 'rule').toLowerCase()
    const next = cur === 'rule' ? 'global' : cur === 'global' ? 'direct' : 'rule'
    mockSettings = { ...mockSettings, proxyMode: next }
    return structuredClone(mockSettings)
  },

  async getFontInventory(): Promise<FontInventory> {
    if (isTauriEnv()) return tauriInvoke('get_font_inventory_cmd')
    return {
      pingfangInstalled: false,
      systemFonts: [
        { name: 'Microsoft YaHei UI (TrueType)', family: 'Microsoft YaHei UI', file: 'msyh.ttc', isPingfang: false }
      ],
      customFonts: structuredClone(mockCustomFonts)
    }
  },

  async importCustomFont(sourcePath: string, familyHint?: string): Promise<CustomFontMeta> {
    if (isTauriEnv()) return tauriInvoke('import_custom_font_cmd', { sourcePath, familyHint })
    const item: CustomFontMeta = {
      id: `font-${Date.now()}`,
      displayName: sourcePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || 'PingFangSC',
      familyName: familyHint || 'Prismline-PingFang-Custom',
      fileName: 'PingFangSC-Regular.ttf',
      format: 'truetype',
      sizeBytes: 102400,
      importedAt: new Date().toISOString()
    }
    mockCustomFonts.push(item)
    return item
  },

  async readCustomFontDataUrl(fontId: string): Promise<string> {
    if (isTauriEnv()) return tauriInvoke('read_custom_font_data_url_cmd', { fontId })
    return mockFontData.get(fontId) || ''
  },

  async deleteCustomFont(fontId: string): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('delete_custom_font_cmd', { fontId })
    mockCustomFonts = mockCustomFonts.filter((f) => f.id !== fontId)
  },

  async listProfiles(): Promise<ProfileStore> {
    if (isTauriEnv()) return tauriInvoke('list_profiles_cmd')
    return structuredClone(mockProfiles)
  },

  async importProfileYaml(name: string, yamlContent: string, url?: string): Promise<ProfileStore> {
    if (isTauriEnv()) return tauriInvoke('import_profile_yaml_cmd', { name, yamlContent, url: url ?? null })
    const id = `p-${Date.now()}`
    mockProfiles.profiles.push({
      id,
      name: name || '本地订阅',
      url: url ?? null,
      updatedAt: new Date().toISOString(),
      proxyCount: 8,
      groupCount: 3,
      chainedCount: 1,
      ruleCount: 12,
      providerCount: 0,
      uploadBytes: null,
      downloadBytes: null,
      totalBytes: null,
      expireTs: null
    })
    return structuredClone(mockProfiles)
  },

  async importProfileUrl(
    name: string,
    url: string,
    useProxy = false,
    autoUpdate = true,
    updateIntervalHours?: number | null
  ): Promise<ProfileStore> {
    if (isTauriEnv()) {
      return tauriInvoke('import_profile_url_cmd', {
        name,
        url,
        useProxy,
        autoUpdate,
        updateIntervalHours: updateIntervalHours ?? null
      })
    }
    let autoName = name.trim()
    if (!autoName) {
      try {
        autoName = new URL(url.trim()).hostname || '远程订阅'
      } catch {
        autoName = '远程订阅'
      }
    }
    const store = await this.importProfileYaml(autoName, 'proxies: []', url)
    const added = mockProfiles.profiles[mockProfiles.profiles.length - 1]
    if (added) {
      added.autoUpdate = autoUpdate
      added.updateIntervalHours = updateIntervalHours ?? 24
    }
    return structuredClone({ ...store, profiles: mockProfiles.profiles })
  },

  async getProfileYaml(id: string): Promise<string> {
    if (isTauriEnv()) return tauriInvoke('get_profile_yaml_cmd', { id })
    return `# Profile ${id}\nproxies:\n  - name: "SG|SG-HY2 · 自有新加坡"\n    type: hysteria2\n`
  },

  async saveProfileYaml(id: string, yamlContent: string): Promise<ProfileStore> {
    if (isTauriEnv()) return tauriInvoke('save_profile_yaml_cmd', { id, yamlContent })
    return structuredClone(mockProfiles)
  },

  async activateProfile(id: string): Promise<ProfileStore> {
    if (isTauriEnv()) return tauriInvoke('activate_profile_cmd', { id })
    mockProfiles.activeId = id
    return structuredClone(mockProfiles)
  },

  async deleteProfile(id: string): Promise<ProfileStore> {
    if (isTauriEnv()) return tauriInvoke('delete_profile_cmd', { id })
    mockProfiles.profiles = mockProfiles.profiles.filter((p) => p.id !== id)
    return structuredClone(mockProfiles)
  },

  async updateProfileUrl(id: string, useProxy?: boolean): Promise<ProfileStore> {
    if (isTauriEnv()) return tauriInvoke('update_profile_url_cmd', { id, useProxy })
    return structuredClone(mockProfiles)
  },

  async reorderProfiles(orderedIds: string[]): Promise<ProfileStore> {
    if (isTauriEnv()) return tauriInvoke('reorder_profiles_cmd', { orderedIds })
    const map = new Map(mockProfiles.profiles.map((p) => [p.id, p]))
    const next = orderedIds.map((id) => map.get(id)).filter((x): x is NonNullable<typeof x> => Boolean(x))
    for (const p of mockProfiles.profiles) {
      if (!orderedIds.includes(p.id)) next.push(p)
    }
    mockProfiles.profiles = next
    return structuredClone(mockProfiles)
  },

  async updateProfileInfo(
    id: string,
    name: string,
    url: string | null,
    updateIntervalHours: number | null,
    autoUpdate?: boolean,
    useProxy?: boolean
  ): Promise<ProfileStore> {
    if (isTauriEnv()) {
      return tauriInvoke('update_profile_info_cmd', {
        id,
        name,
        url,
        updateIntervalHours,
        autoUpdate: autoUpdate ?? null,
        useProxy: useProxy ?? null
      })
    }
    const target = mockProfiles.profiles.find((p) => p.id === id)
    if (target) {
      target.name = name.trim()
      target.url = url
      target.updateIntervalHours = updateIntervalHours
      if (autoUpdate !== undefined) target.autoUpdate = autoUpdate
      if (useProxy !== undefined) target.useProxy = Boolean(url) && useProxy
    }
    return structuredClone(mockProfiles)
  },

  async getRuntimeYaml(): Promise<string> {
    if (isTauriEnv()) return tauriInvoke('get_runtime_yaml_cmd')
    return `mixed-port: ${mockSettings.mixedPort}\ndns:\n  enhanced-mode: ${mockSettings.dnsEnhancedMode}\n`
  },

  async getParsedRules(): Promise<ParsedRuleRow[]> {
    if (isTauriEnv()) return tauriInvoke('get_parsed_rules_cmd')
    return []
  },

  async listChains(): Promise<ChainedProxyRule[]> {
    if (isTauriEnv()) return tauriInvoke('list_chains_cmd')
    return structuredClone(mockChains)
  },

  async saveChain(chain: ChainedProxyRule): Promise<ChainedProxyRule[]> {
    if (isTauriEnv()) return tauriInvoke('save_chain_cmd', { chain })
    const idx = mockChains.findIndex((c) => c.id === chain.id)
    if (idx >= 0) mockChains[idx] = chain
    else mockChains.push(chain)
    return structuredClone(mockChains)
  },

  async deleteChain(id: string): Promise<ChainedProxyRule[]> {
    if (isTauriEnv()) return tauriInvoke('delete_chain_cmd', { id })
    mockChains = mockChains.filter((c) => c.id !== id)
    return structuredClone(mockChains)
  },

  async listAppRules(): Promise<AppProxyRule[]> {
    if (isTauriEnv()) return tauriInvoke('list_app_rules_cmd')
    return structuredClone(mockAppRules)
  },

  async saveAppRule(rule: AppProxyRule): Promise<AppProxyRule[]> {
    if (isTauriEnv()) return tauriInvoke('save_app_rule_cmd', { rule })
    const idx = mockAppRules.findIndex((r) => r.id === rule.id)
    if (idx >= 0) mockAppRules[idx] = rule
    else mockAppRules.push(rule)
    return structuredClone(mockAppRules)
  },

  async deleteAppRule(id: string): Promise<AppProxyRule[]> {
    if (isTauriEnv()) return tauriInvoke('delete_app_rule_cmd', { id })
    mockAppRules = mockAppRules.filter((r) => r.id !== id)
    return structuredClone(mockAppRules)
  },

  async getAppProxySyncSnapshot(): Promise<AppProxySyncSnapshot> {
    if (isTauriEnv()) return tauriInvoke('get_app_proxy_sync_snapshot_cmd')
    return buildMockAppProxySyncSnapshot()
  },

  async setAppProxySyncManaged(payload: {
    autoSyncOnPortChange?: boolean
    appId?: string
    appManaged?: boolean
    entryId?: string
    entryManaged?: boolean
  }): Promise<AppProxySyncSnapshot> {
    if (isTauriEnv()) {
      return tauriInvoke('set_app_proxy_sync_managed_cmd', {
        autoSyncOnPortChange: payload.autoSyncOnPortChange,
        appId: payload.appId,
        appManaged: payload.appManaged,
        entryId: payload.entryId,
        entryManaged: payload.entryManaged
      })
    }
    if (typeof payload.autoSyncOnPortChange === 'boolean') {
      mockAppProxySyncState.autoSyncOnPortChange = payload.autoSyncOnPortChange
    }
    if (payload.appId && typeof payload.appManaged === 'boolean') {
      mockAppProxySyncState.managedApps[payload.appId] = payload.appManaged
    }
    if (payload.entryId && typeof payload.entryManaged === 'boolean') {
      mockAppProxySyncState.disabledEntryIds.delete(payload.entryId)
      if (!payload.entryManaged) {
        mockAppProxySyncState.disabledEntryIds.add(payload.entryId)
      }
    }
    return buildMockAppProxySyncSnapshot()
  },

  async syncAppProxyConfigs(appId?: string): Promise<AppProxySyncRunResult> {
    if (isTauriEnv()) {
      return tauriInvoke('sync_app_proxy_configs_cmd', { appId })
    }
    let updatedCount = 0
    let skippedCount = 0
    const messages: string[] = []
    for (const entry of mockAppProxySyncState.entries) {
      if (appId && entry.appId !== appId) continue
      const appManaged = Boolean(mockAppProxySyncState.managedApps[entry.appId])
      const entryManaged = appManaged && !mockAppProxySyncState.disabledEntryIds.has(entry.id)
      if (!entryManaged || entry.isCustomExternal || entry.detectedPort === mockSettings.mixedPort) {
        skippedCount += 1
        continue
      }
      entry.detectedPort = mockSettings.mixedPort
      updatedCount += 1
      messages.push(`已同步 ${entry.label} -> :${mockSettings.mixedPort}`)
    }
    return {
      snapshot: buildMockAppProxySyncSnapshot(),
      updatedCount,
      skippedCount,
      failedCount: 0,
      messages
    }
  },

  async saveCustomAppProxySync(item: CustomAppProxyConfig): Promise<AppProxySyncSnapshot> {
    if (isTauriEnv()) {
      return tauriInvoke('save_custom_app_proxy_sync_cmd', { item })
    }
    const id = item.id.trim() || `mock-${Date.now().toString(36)}`
    const appId = `custom-${id}`
    const existingIdx = mockAppProxySyncState.entries.findIndex((e) => e.id === `custom-${id}`)
    const mockEntry = {
      id: `custom-${id}`,
      appId,
      label: item.label,
      displayPath: item.path,
      format: item.format,
      exists: true,
      detectedPort: mockSettings.mixedPort,
      isCustomExternal: false
    }
    if (existingIdx >= 0) mockAppProxySyncState.entries[existingIdx] = mockEntry
    else mockAppProxySyncState.entries.push(mockEntry)
    mockAppProxySyncState.managedApps[appId] = true
    return buildMockAppProxySyncSnapshot()
  },

  async deleteCustomAppProxySync(id: string): Promise<AppProxySyncSnapshot> {
    if (isTauriEnv()) {
      return tauriInvoke('delete_custom_app_proxy_sync_cmd', { id })
    }
    mockAppProxySyncState.entries = mockAppProxySyncState.entries.filter(
      (e) => e.id !== `custom-${id}`
    )
    return buildMockAppProxySyncSnapshot()
  },

  async listCustomNodes(): Promise<CustomProxyNodeView[]> {
    if (isTauriEnv()) return tauriInvoke('list_custom_nodes_cmd')
    return structuredClone(mockCustomNodes)
  },

  async previewParseProxyUris(text: string): Promise<ProxyUriBatchResult> {
    if (isTauriEnv()) return tauriInvoke('preview_parse_proxy_uris_cmd', { text })
    const parsed: ProxyUriBatchResult['parsed'] = []
    const errors: ProxyUriBatchResult['errors'] = []
    text.split(/\r?\n/).forEach((line, idx) => {
      const t = line.trim()
      if (!t || t.startsWith('#')) return
      const m = t.match(/^(hysteria2|hy2|socks5|socks5h|http|https|vless|trojan|ss|vmess|tuic|anytls):\/\/([^#]*)(?:#(.*))?$/i)
      if (!m) {
        errors.push({ line: idx + 1, redactedInput: t.slice(0, 24), error: '不支持或格式无效的 URI' })
      } else {
        const proto = m[1].toLowerCase() === 'hy2' ? 'hysteria2' : m[1].toLowerCase()
        const label = m[3] ? decodeURIComponent(m[3]) : `${proto.toUpperCase()}-Demo-${idx + 1}`
        parsed.push({
          name: label,
          protocol: proto,
          server: 'proxy.example.invalid',
          port: 443,
          redactedUri: `${proto}://***@proxy.example.invalid:443#${label}`,
          mihomoProxy: { name: label, type: proto, server: 'proxy.example.invalid', port: 443 }
        })
      }
    })
    return { parsed, errors }
  },

  async importCustomNodeUris(text: string): Promise<CustomNodeImportResult> {
    if (isTauriEnv()) return tauriInvoke('import_custom_node_uris_cmd', { text })
    const batch = await api.previewParseProxyUris(text)
    let addedCount = 0
    for (const p of batch.parsed) {
      mockCustomNodes.push({
        id: `cn-${Date.now().toString(36)}-${mockCustomNodes.length + 1}`,
        name: p.name,
        protocol: p.protocol,
        server: p.server,
        port: p.port,
        redactedUri: p.redactedUri,
        enabled: true,
        remark: '',
        createdAtMs: Date.now()
      })
      addedCount += 1
    }
    return {
      addedCount,
      skippedCount: 0,
      errors: batch.errors,
      nodes: structuredClone(mockCustomNodes)
    }
  },

  async saveCustomNode(payload: {
    id?: string
    name: string
    rawUri?: string
    enabled: boolean
    remark: string
  }): Promise<CustomProxyNodeView[]> {
    if (isTauriEnv()) return tauriInvoke('save_custom_node_cmd', payload)
    if (payload.id) {
      const slot = mockCustomNodes.find((n) => n.id === payload.id)
      if (slot) {
        slot.name = payload.name
        slot.enabled = payload.enabled
        slot.remark = payload.remark
      }
    }
    return structuredClone(mockCustomNodes)
  },

  async deleteCustomNode(id: string): Promise<CustomProxyNodeView[]> {
    if (isTauriEnv()) return tauriInvoke('delete_custom_node_cmd', { id })
    mockCustomNodes = mockCustomNodes.filter((n) => n.id !== id)
    return structuredClone(mockCustomNodes)
  },

  async listUserRules(): Promise<UserRuleOverride[]> {
    if (isTauriEnv()) return tauriInvoke('list_user_rules_cmd')
    return structuredClone(mockUserRules)
  },

  async saveUserRules(rules: UserRuleOverride[]): Promise<UserRuleOverride[]> {
    if (isTauriEnv()) return tauriInvoke('save_user_rules_cmd', { rules })
    mockUserRules = structuredClone(rules)
    return structuredClone(mockUserRules)
  },

  async saveUserRule(rule: UserRuleOverride): Promise<UserRuleOverride[]> {
    if (isTauriEnv()) return tauriInvoke('save_user_rule_cmd', { rule })
    const idx = mockUserRules.findIndex((r) => r.id === rule.id)
    if (idx >= 0) mockUserRules[idx] = structuredClone(rule)
    else mockUserRules.unshift(structuredClone(rule))
    return structuredClone(mockUserRules)
  },

  async deleteUserRule(id: string): Promise<UserRuleOverride[]> {
    if (isTauriEnv()) return tauriInvoke('delete_user_rule_cmd', { id })
    mockUserRules = mockUserRules.filter((r) => r.id !== id)
    return structuredClone(mockUserRules)
  },

  async previewAppInjectedRules(): Promise<string[]> {
    if (isTauriEnv()) return tauriInvoke('preview_app_injected_rules_cmd')
    if (mockSettings.appSplitEnabled === false) return []
    const mode = mockSettings.appSplitMode ?? 'auto'
    const lines: string[] = []
    const enabledRules = mockAppRules.filter((r) => r.enabled)
    for (const r of enabledRules) {
      let outbound: string | null = null
      if (mode === 'blacklist') outbound = 'DIRECT'
      else if (r.target.kind === 'direct') outbound = 'DIRECT'
      else if (r.target.kind === 'reject') outbound = 'REJECT'
      else if (r.target.kind === 'proxyGroup') outbound = r.target.group
      else if (r.target.kind === 'proxyNode') outbound = r.target.node
      else if (r.target.kind === 'chainedProxy') outbound = r.target.chainId
      else if (mode === 'whitelist') {
        const def = mockSettings.appDefaultProxyTarget
        outbound =
          def?.kind === 'proxyNode' && def.node.trim()
            ? def.node.trim()
            : def?.kind === 'proxyGroup' && def.group.trim()
              ? def.group.trim()
              : mockSettings.appDefaultProxyGroup || 'PROXY'
      }
      if (!outbound) continue
      const target = r.exePath?.trim() || r.matchValue.trim()
      const kind = target.includes('\\') || target.includes('/') ? 'PROCESS-PATH' : 'PROCESS-NAME'
      lines.push(`${kind},${target},${outbound}`)
    }
    if (lines.length > 0) {
      lines.unshift(
        'IP-CIDR,127.0.0.0/8,DIRECT,no-resolve',
        'IP-CIDR6,::1/128,DIRECT,no-resolve',
        'DOMAIN,localhost,DIRECT'
      )
      if (mode === 'whitelist') lines.push('MATCH,DIRECT')
    }
    return lines
  },

  async getRuleProviders(): Promise<RuleProviderView[]> {
    if (isTauriEnv()) return tauriInvoke('get_rule_providers_cmd')
    return [
      {
        name: 'reject',
        behavior: 'domain',
        vehicleType: 'http',
        ruleCount: 41200,
        updatedAt: new Date(Date.now() - 3600_000).toISOString()
      },
      {
        name: 'direct-cn',
        behavior: 'classical',
        vehicleType: 'http',
        ruleCount: 18500,
        updatedAt: new Date(Date.now() - 7200_000).toISOString()
      }
    ]
  },

  async updateRuleProvider(name: string): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('update_rule_provider_cmd', { name })
  },

  async getProxyProviders(): Promise<ProxyProviderView[]> {
    if (isTauriEnv()) return tauriInvoke('get_proxy_providers_cmd')
    return [
      {
        name: 'sg-airport-pool',
        vehicleType: 'HTTP',
        providerType: 'Proxy',
        proxyCount: 16,
        updatedAt: new Date(Date.now() - 1800_000).toISOString(),
        uploadBytes: 8_589_934_592,
        downloadBytes: 25_769_803_776,
        totalBytes: 214_748_364_800,
        expireTs: Math.floor(Date.now() / 1000) + 30 * 86400,
        proxyNames: ['SG-01', 'SG-02', 'HK-01', 'JP-01', 'US-01']
      },
      {
        name: 'local-backup-nodes',
        vehicleType: 'File',
        providerType: 'Proxy',
        proxyCount: 3,
        updatedAt: new Date(Date.now() - 86_400_000).toISOString(),
        uploadBytes: null,
        downloadBytes: null,
        totalBytes: null,
        expireTs: null,
        proxyNames: ['Backup-SG', 'Backup-JP', 'Backup-US']
      }
    ]
  },

  async updateProxyProvider(name: string): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('update_proxy_provider_cmd', { name })
  },

  async healthcheckProxyProvider(name: string): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('healthcheck_proxy_provider_cmd', { name })
  },

  async getGeoAssets(): Promise<GeoAssetInfo[]> {
    if (isTauriEnv()) return tauriInvoke('get_geo_assets_cmd')
    const nowIso = new Date(Date.now() - 14_400_000).toISOString()
    return [
      { key: 'geoip', fileName: 'geoip.dat', exists: true, sizeBytes: 18_420_000, modifiedAt: nowIso, path: '%LOCALAPPDATA%\\Prismline\\work\\geoip.dat' },
      { key: 'geosite', fileName: 'geosite.dat', exists: true, sizeBytes: 4_850_000, modifiedAt: nowIso, path: '%LOCALAPPDATA%\\Prismline\\work\\geosite.dat' },
      { key: 'mmdb', fileName: 'country.mmdb', exists: true, sizeBytes: 6_120_000, modifiedAt: nowIso, path: '%LOCALAPPDATA%\\Prismline\\work\\country.mmdb' },
      { key: 'asn', fileName: 'GeoLite2-ASN.mmdb', exists: false, sizeBytes: 0, modifiedAt: null, path: '%LOCALAPPDATA%\\Prismline\\work\\GeoLite2-ASN.mmdb' }
    ]
  },

  async checkMihomoUpdate(channel: 'stable' | 'alpha', useProxy: boolean): Promise<CoreReleaseCheck> {
    if (isTauriEnv()) {
      return tauriInvoke('check_mihomo_update_cmd', { channel, useProxy })
    }
    return {
      currentVersion: 'v1.19.33',
      latestVersion: channel === 'alpha' ? 'alpha-preview' : 'v1.19.35',
      publishedAt: new Date(Date.now() - 86_400_000).toISOString(),
      releaseUrl: 'https://github.com/MetaCubeX/mihomo/releases',
      downloadUrl: 'https://github.com/MetaCubeX/mihomo/releases/download/v1.19.35/mihomo-windows-amd64-compatible-v1.19.35.zip',
      assetName: 'mihomo-windows-amd64-compatible-v1.19.35.zip',
      hasUpdate: true,
      channel
    }
  },

  async scanInstalledApps(): Promise<InstalledAppInfo[]> {
    if (isTauriEnv()) return tauriInvoke('scan_installed_apps_cmd')
    return [
      { id: 'anti', name: 'Antigravity', exePath: 'C:\\Users\\Demo\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe', source: 'Registry', publisher: 'Google', iconDataUrl: null },
      { id: 'chrome', name: 'Google Chrome', exePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', source: 'Registry', publisher: 'Google LLC', iconDataUrl: null },
      { id: 'val', name: 'VALORANT', exePath: 'C:\\Riot Games\\VALORANT\\live\\ShooterGame\\Binaries\\Win64\\VALORANT-Win64-Shipping.exe', source: 'Registry', publisher: 'Riot Games', iconDataUrl: null },
      { id: 'wechat', name: '微信 (WeChat)', exePath: 'C:\\Program Files\\Tencent\\Weixin\\Weixin.exe', source: 'Registry', publisher: 'Tencent', iconDataUrl: null }
    ]
  },

  async scanRunningProcesses(): Promise<RunningProcessInfo[]> {
    if (isTauriEnv()) return tauriInvoke('scan_running_processes_cmd')
    return [
      { pid: 1024, name: 'chrome.exe', exePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', cmdline: 'chrome.exe --profile-directory=Default', parentPid: 900, parentName: 'explorer.exe', iconDataUrl: null },
      { pid: 4096, name: 'node.exe', exePath: 'C:\\Program Files\\Cursor\\resources\\app\\bin\\node.exe', cmdline: 'node.exe codex-mcp-server', parentPid: 3200, parentName: 'Cursor.exe', iconDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' },
      { pid: 8192, name: 'QQ.exe', exePath: 'C:\\Program Files\\Tencent\\QQNT\\QQ.exe', cmdline: 'QQ.exe', parentPid: 900, parentName: 'explorer.exe', iconDataUrl: null }
    ]
  },

  async resolveShortcut(path: string): Promise<string> {
    if (isTauriEnv()) return tauriInvoke('resolve_shortcut_cmd', { path })
    return path.replace(/\.lnk$/i, '.exe')
  },

  async extractAppIcon(exePath: string): Promise<string | null> {
    if (isTauriEnv()) return tauriInvoke('extract_app_icon_cmd', { exePath })
    return null
  },

  async subscribeDragDrop(
    handler: (event: FileDragDropEvent) => void
  ): Promise<() => void> {
    if (!isTauriEnv()) {
      return () => {}
    }
    const { getCurrentWebview } = await import('@tauri-apps/api/webview')
    return getCurrentWebview().onDragDropEvent((ev) => {
      const p = ev.payload
      if (p.type === 'enter' || p.type === 'drop') {
        handler({ type: p.type, paths: p.paths })
      } else if (p.type === 'over') {
        handler({ type: 'over' })
      } else {
        handler({ type: 'leave' })
      }
    })
  },

  async getCoreStatus(): Promise<CoreStatus> {
    if (isTauriEnv()) return tauriInvoke('get_core_status_cmd')
    const running = mockProxies.coreRunning
    return {
      running,
      pid: running ? 12345 : null,
      mihomoPath: 'C:\\Users\\Demo\\AppData\\Local\\Prismline\\bin\\mihomo.exe',
      version: mockCoreVersion,
      mixedPort: mockSettings.mixedPort,
      controllerPort: mockSettings.controllerPort,
      configPath: '%LOCALAPPDATA%\\Prismline\\work\\runtime-config.yaml',
      lastError: null
    }
  },

  async startCore(): Promise<CoreStatus> {
    if (isTauriEnv()) return tauriInvoke('start_core_cmd')
    mockProxies.coreRunning = true
    mockCoreStartedAtMs = Date.now()
    return this.getCoreStatus()
  },

  async stopCore(): Promise<CoreStatus> {
    if (isTauriEnv()) return tauriInvoke('stop_core_cmd')
    mockProxies.coreRunning = false
    mockCoreStartedAtMs = null
    return this.getCoreStatus()
  },

  async getProxiesSnapshot(): Promise<ProxiesSnapshot> {
    if (isTauriEnv()) return tauriInvoke('get_proxies_snapshot_cmd')
    return structuredClone(mockProxies)
  },

  async selectProxy(group: string, node: string): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('select_proxy_cmd', { group, node })
    const g = mockProxies.groups.find((x) => x.name === group)
    if (g) g.now = node
    const detail = mockProxies.nodes[group]
    if (detail) detail.now = node
  },

  async testProxyDelay(proxyName: string): Promise<number> {
    if (isTauriEnv()) return tauriInvoke('test_proxy_delay_cmd', { proxyName })
    const ms = 80 + Math.floor(Math.random() * 140)
    if (mockProxies.nodes[proxyName]) {
      mockProxies.nodes[proxyName].delay = ms
    }
    return ms
  },

  async testGroupDelay(
    groupName: string,
    fallbackTargets?: string[]
  ): Promise<Record<string, number>> {
    if (isTauriEnv()) {
      return tauriInvoke('test_group_delay_cmd', { groupName })
    }
    const group = mockProxies.groups.find((g) => g.name === groupName)
    const targets =
      fallbackTargets ??
      (group?.all.filter((n) => n !== 'DIRECT' && n !== 'REJECT') ?? [])
    const results = await Promise.allSettled(targets.map((n) => api.testProxyDelay(n)))
    const out: Record<string, number> = {}
    targets.forEach((name, idx) => {
      const r = results[idx]
      if (r && r.status === 'fulfilled') {
        out[name] = r.value
      }
    })
    return out
  },

  async getConnections(): Promise<ConnectionItem[]> {
    if (isTauriEnv()) return tauriInvoke('get_connections_cmd')
    return structuredClone(mockConnections)
  },

  async getSystemConnections(): Promise<SystemConnectionsSnapshot> {
    if (isTauriEnv()) return tauriInvoke('get_system_connections_cmd')
    const now = new Date().toISOString()
    return {
      capturedAt: now,
      externalProxyPort: 7890,
      externalProxyProcess: 'external-proxy.exe',
      adapters: ['WLAN'],
      estatsAvailable: false,
      nicUpBps: 0,
      nicDownBps: 0,
      nicSessionUpload: 0,
      nicSessionDownload: 0,
      connections: [
        {
          id: 'sys-tcp-1024-51234-7890-0',
          host: '127.0.0.1',
          destinationIp: '127.0.0.1',
          destinationPort: '7890',
          network: 'tcp',
          process: 'chrome.exe',
          processPath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          rule: 'LOCAL-PROXY',
          rulePayload: '127.0.0.1:7890',
          chains: ['外部代理 (:7890 · external-proxy.exe)'],
          upload: 0,
          download: 0,
          start: now,
          sourceIp: '127.0.0.1',
          sourcePort: '51234',
          inboundName: 'ESTAB',
          connType: 'sys-proxy-in',
          dnsMode: 'system',
          interfaceName: '本地代理 :7890',
          uid: 1024
        },
        {
          id: 'sys-tcp-8192-51236-443-1',
          host: '198.51.100.35',
          destinationIp: '198.51.100.35',
          destinationPort: '443',
          network: 'tcp',
          process: 'Weixin.exe',
          processPath: 'C:\\Program Files\\Tencent\\Weixin\\Weixin.exe',
          rule: 'NIC-DIRECT',
          rulePayload: 'WLAN',
          chains: ['DIRECT', '网卡直连 (WLAN)'],
          upload: 0,
          download: 0,
          start: now,
          sourceIp: '192.168.1.20',
          sourcePort: '51236',
          inboundName: 'ESTAB',
          connType: 'sys-nic-direct',
          dnsMode: 'system',
          interfaceName: 'WLAN',
          uid: 8192
        }
      ]
    }
  },

  async closeConnection(connectionId: string): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('close_connection_cmd', { connectionId })
    mockConnections = mockConnections.filter((c) => c.id !== connectionId)
  },

  async closeProcessConnections(
    processName: string,
    processPath?: string | null
  ): Promise<CloseConnectionsResult> {
    if (isTauriEnv()) {
      return tauriInvoke('close_process_connections_cmd', {
        processName,
        processPath: processPath ?? null
      })
    }
    const normPath = (processPath ?? '').trim().replace(/\//g, '\\').toLowerCase()
    const normName = processName.trim().toLowerCase()
    let matched = 0
    mockConnections = mockConnections.filter((c) => {
      const cPath = c.processPath.trim().replace(/\//g, '\\').toLowerCase()
      const hit = normPath
        ? cPath
          ? cPath === normPath
          : c.process.trim().toLowerCase() === normName
        : c.process.trim().toLowerCase() === normName
      if (hit) matched += 1
      return !hit
    })
    return { matched, closed: matched }
  },

  async getCoreLogs(): Promise<string[]> {
    if (isTauriEnv()) return tauriInvoke('get_core_logs_cmd')
    if (mockCoreLogsCleared) return []
    return [
      '[Prismline] Mock preview mode active (Browser / Vitest)',
      'time="2026-12-17T08:00:01Z" level=info msg="[TCP] 127.0.0.1:52410 --> generativelanguage.googleapis.com:443 match PROCESS-PATH(Antigravity.exe) using SG-VPS"',
      'time="2026-12-17T08:00:05Z" level=warning msg="DNS response slowly on https://user:secret@example.com/sub?token=abc123"',
      'time="2026-12-17T08:00:09Z" level=error msg="Dial SG-HY2 failed: password=my-pass-word C:\\\\Users\\\\Alice\\\\key"'
    ]
  },

  async importLocalProfileFile(path: string): Promise<ProfileStore> {
    if (isTauriEnv()) return tauriInvoke('import_local_profile_file_cmd', { path })
    return structuredClone(mockProfiles)
  },

  async exportProfileYamlToFile(id: string, path: string): Promise<string> {
    if (isTauriEnv()) return tauriInvoke('export_profile_yaml_to_file_cmd', { id, path })
    return path
  },

  async takePendingDeepLink(expected?: string): Promise<string | null> {
    if (isTauriEnv()) {
      return tauriInvoke('take_pending_deep_link_cmd', { expected: expected ?? null })
    }
    return null
  },

  async clearAppLogs(): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('clear_app_logs_cmd')
    mockAppLogsCleared = true
  },

  async exportLocalBackupToFile(
    path: string,
    includeWebdavPassword = false
  ): Promise<string> {
    if (isTauriEnv()) {
      return tauriInvoke('export_local_backup_to_file_cmd', { path, includeWebdavPassword })
    }
    return path
  },

  async importLocalBackupFromFile(path: string): Promise<AppSettings> {
    if (isTauriEnv()) return tauriInvoke('import_local_backup_from_file_cmd', { path })
    return structuredClone(mockSettings)
  },

  async clearCoreLogs(): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('clear_core_logs_cmd')
    mockCoreLogsCleared = true
  },

  async getAppLogs(): Promise<string[]> {
    if (isTauriEnv()) return tauriInvoke('get_app_logs_cmd')
    if (mockAppLogsCleared) return []
    return [
      '[2026-12-17T08:00:00Z] Desktop startup integrity=Medium path=C:\\Users\\Alice\\AppData\\Local\\Prismline',
      '[2026-12-17T08:00:02Z] Core started on mixed=17890 controller=17897'
    ]
  },

  async exportDiagnosticBundle(content: string): Promise<string> {
    if (isTauriEnv()) return tauriInvoke('export_diagnostic_bundle_cmd', { content })
    return `C:\\Users\\MockUser\\AppData\\Roaming\\Prismline\\logs\\prismline-diagnostic-mock-${content.length}.log`
  },

  async getWinDivertStatus(): Promise<WinDivertStatus> {
    if (isTauriEnv()) return tauriInvoke('get_windivert_status_cmd')
    return {
      available: false,
      running: false,
      isAdmin: false,
      driverPresent: false,
      driverPath: null,
      message: '当前使用 Mihomo 原生规则置顶 / 按需 TUN 引擎（零驱动冲突）',
      activePlans: []
    }
  },

  async setWinDivertRunning(enable: boolean): Promise<WinDivertStatus> {
    if (isTauriEnv()) return tauriInvoke('set_windivert_running_cmd', { enable })
    return this.getWinDivertStatus()
  },

  async runSixLayerAudit(): Promise<SixLayerAuditReport> {
    if (isTauriEnv()) return tauriInvoke('run_six_layer_audit_cmd')
    const report: SixLayerAuditReport = {
      checkedAt: new Date().toISOString(),
      overall: 'ok',
      systemProxyEnabled: false,
      systemProxyServer: null,
      wpadEnabled: false,
      dnsServers: ['223.5.5.5'],
      fakeIpResidual: false,
      activePorts: [7890, 17890],
      portBindings: [
        { port: 7890, pid: 2400, processName: 'clash-verge.exe' },
        { port: 17890, pid: 5120, processName: 'mihomo.exe' }
      ],
      items: [
        { layer: 1, title: 'L1 · 网卡 DNS 与真实 IP 基线', status: 'ok', detail: '当前 DNS: 223.5.5.5（无 Fake-IP 污染）', fixableId: null },
        { layer: 2, title: 'L2 · Windows 系统代理与 PAC 状态', status: 'ok', detail: '系统代理未开启或由其他主客户端正常接管', fixableId: null },
        { layer: 3, title: 'L3 · 本地代理端口与进程占用', status: 'ok', detail: '存活端口: 7890 (clash-verge.exe · PID 2400), 17890 (mihomo.exe · PID 5120)', fixableId: null },
        { layer: 4, title: 'L4 · 开发工具环境变量 / Git / WinHTTP 审计', status: 'ok', detail: 'HKCU 环境变量、Git 全局代理、WinHTTP 与 SSL_CERT_FILE 均正常', fixableId: null },
        { layer: 5, title: 'L5 · 真实 IP 模式与防覆写基线', status: 'ok', detail: 'redir-host 已锁定', fixableId: null }
      ]
    }
    mockLatestAuditReport = report
    return report
  },

  async getLatestSixLayerAudit(): Promise<SixLayerAuditReport | null> {
    if (isTauriEnv()) return tauriInvoke('get_latest_six_layer_audit_cmd')
    return mockLatestAuditReport ? structuredClone(mockLatestAuditReport) : null
  },

  async executeSafeRepair(actionId: string): Promise<RepairSnapshotMeta> {
    if (isTauriEnv()) return tauriInvoke('execute_safe_repair_cmd', { actionId })
    return {
      id: `snap-${Date.now()}`,
      createdAt: new Date().toISOString(),
      action: actionId,
      description: `快照 ${actionId}`,
      proxyEnable: 0,
      proxyServer: null,
      autoConfigUrl: null,
      proxyOverride: null
    }
  },

  async rollbackRepairSnapshot(snapshotId: string): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('rollback_repair_snapshot_cmd', { snapshotId })
  },

  async listRepairSnapshots(): Promise<RepairSnapshotMeta[]> {
    if (isTauriEnv()) return tauriInvoke('list_repair_snapshots_cmd')
    return []
  },

  async validateCustomProbeUrl(url: string): Promise<string> {
    if (isTauriEnv()) return tauriInvoke('validate_custom_probe_url_cmd', { url })
    const valid = isSafePublicHttpUrl(url)
    if (!valid) {
      throw new Error('自定义检测 URL 必须是公网 http:// 或 https:// 地址，且不允许包含凭据或私网地址')
    }
    return valid
  },

  async runConnectivityMatrix(viaProxy: boolean): Promise<ConnectivityTargetResult[]> {
    if (isTauriEnv()) return tauriInvoke('run_connectivity_matrix_cmd', { viaProxy })
    const adv = normalizeAdvancedCustomization(mockSettings.advanced)
    const ids = (
      adv.toolboxProbeIds.length > 0 ? adv.toolboxProbeIds : DEFAULT_TOOLBOX_PROBE_IDS
    ).slice(0, 24)
    const customMap = new Map(adv.customServiceProbes.map((p) => [p.id, p]))
    const out: ConnectivityTargetResult[] = []
    for (const id of ids) {
      const builtin = BUILTIN_SERVICE_PROBES.find((b) => b.id === id)
      const custom = customMap.get(id)
      if (!builtin && !custom) continue
      const isDomestic = id === 'baidu' || id === 'github' || id === 'cloudflare'
      const ok = viaProxy ? true : isDomestic
      const status =
        id === 'google' || id === 'youtube'
          ? 204
          : id === 'chatgpt'
            ? 401
            : 200
      const baseLatency = 110 + (out.length % 5) * 24
      out.push({
        serviceId: id,
        name: builtin ? builtin.toolboxLabel : custom!.name,
        url: builtin ? builtin.url : custom!.url,
        ok,
        statusCode: ok ? status : null,
        latencyMs: ok ? (viaProxy ? baseLatency : isDomestic ? 42 + out.length * 18 : null) : null,
        viaProxy,
        error: ok ? null : '直连超时',
        iconUrl: custom?.iconUrl ?? null
      })
    }
    return out
  },

  async checkExitIp(viaProxy: boolean): Promise<ExitIpInfo> {
    if (isTauriEnv()) return tauriInvoke('check_exit_ip_cmd', { viaProxy })
    if (import.meta.env.VITE_DEMO_MODE === '1') {
      return {
        ip: viaProxy ? '203.0.113.42' : '198.51.100.10',
        country: viaProxy ? 'Singapore' : 'China',
        countryCode: viaProxy ? 'SG' : 'CN',
        region: viaProxy ? 'Singapore' : 'Shanghai',
        city: viaProxy ? 'Singapore' : 'Shanghai',
        asn: viaProxy ? 'AS64500' : 'AS64501',
        org: viaProxy ? 'Example Edge Network' : 'Example Broadband ISP',
        isp: viaProxy ? 'Example Edge Network' : 'Example Broadband ISP',
        riskScore: viaProxy ? 18 : 3,
        purityScore: viaProxy ? 82 : 97,
        riskLevel: 'low',
        networkType: 'residential',
        isNative: true,
        isResidential: true,
        latitude: viaProxy ? 1.3521 : 31.2304,
        longitude: viaProxy ? 103.8198 : 121.4737,
        viaProxy,
        error: null
      }
    }
    return {
      ip: viaProxy ? '203.0.113.50' : '198.51.100.10',
      country: viaProxy ? 'Singapore' : 'China',
      countryCode: viaProxy ? 'SG' : 'CN',
      region: viaProxy ? 'Singapore' : 'Shanghai',
      city: viaProxy ? 'Singapore' : 'Shanghai',
      asn: viaProxy ? 'AS142433' : 'AS56045',
      org: viaProxy ? 'Example Cloud LLC' : 'China Mobile Communications Corporation',
      isp: viaProxy ? 'Example Cloud LLC' : 'China Mobile',
      riskScore: viaProxy ? 51 : 3,
      purityScore: viaProxy ? 49 : 97,
      riskLevel: viaProxy ? 'medium' : 'low',
      networkType: viaProxy ? 'datacenter' : 'residential',
      isNative: !viaProxy,
      isResidential: !viaProxy,
      latitude: viaProxy ? 1.3521 : 28.68,
      longitude: viaProxy ? 103.8198 : 115.85,
      viaProxy,
      error: null
    }
  },

  async getLiveTelemetry(): Promise<LiveTelemetrySnapshot> {
    if (isTauriEnv()) return tauriInvoke('get_live_telemetry_cmd')
    const now = Date.now()
    const running = mockProxies.coreRunning
    const isDemo = import.meta.env.VITE_DEMO_MODE === '1'
    const upBps = running ? (isDemo ? 19_763 : Math.round(18_000 + Math.random() * 48_000)) : 0
    const downBps = running ? (isDemo ? 94_925 : Math.round(92_000 + Math.random() * 420_000)) : 0
    if (running) {
      mockUploadTotal += upBps
      mockDownloadTotal += downBps
    }
    if (!isDemo) {
      mockTelemetryHistory.push({ tsMs: now, upBps, downBps })
      while (mockTelemetryHistory.length > 300) mockTelemetryHistory.shift()
    }
    const sysUpWlan = Math.round(14_000 + Math.random() * 34_000)
    const sysDownWlan = Math.round(96_000 + Math.random() * 290_000)
    const sysUpEth = Math.round(4_000 + Math.random() * 16_000)
    const sysDownEth = Math.round(28_000 + Math.random() * 110_000)
    const sysUpBps = sysUpWlan + sysUpEth
    const sysDownBps = sysDownWlan + sysDownEth
    mockSysTelemetryHistory.push({ tsMs: now, upBps: sysUpBps, downBps: sysDownBps })
    while (mockSysTelemetryHistory.length > 300) mockSysTelemetryHistory.shift()
    const uniqueApps = new Set(mockAppRules.map((r) => r.matchValue.toLowerCase()))
    const proxiedCount = running
      ? mockConnections.filter((c) => !c.chains.every((x) => x === 'DIRECT' || x === 'REJECT')).length
      : 0
    const uptimeSecs =
      running && mockCoreStartedAtMs !== null ? Math.floor((now - mockCoreStartedAtMs) / 1000) : 0
    return {
      running,
      uptimeSecs,
      upBps,
      downBps,
      uploadTotal: running ? mockUploadTotal : 0,
      downloadTotal: running ? mockDownloadTotal : 0,
      memoryBytes: running ? 25_690_112 : 0,
      activeConnections: running ? mockConnections.length : 0,
      proxiedConnections: proxiedCount,
      directConnections: running ? Math.max(0, mockConnections.length - proxiedCount) : 0,
      blockedConnections: 0,
      trackedAppsCount: uniqueApps.size,
      sampledAtMs: now,
      history: structuredClone(mockTelemetryHistory),
      sysUpBps,
      sysDownBps,
      sysActiveConnections: 24,
      sysHistory: structuredClone(mockSysTelemetryHistory),
      minuteHistory: mockTelemetryHistory.slice(-12),
      sysMinuteHistory: mockSysTelemetryHistory.slice(-12),
      nics: [
        {
          ifIndex: 11,
          alias: 'WLAN',
          isPhysical: true,
          connected: true,
          upBps: sysUpWlan,
          downBps: sysDownWlan,
          rxBytes: 1_280_000_000,
          txBytes: 340_000_000,
          history: mockSysTelemetryHistory.slice(-120).map((p) => ({
            tsMs: p.tsMs,
            upBps: Math.round(p.upBps * 0.72),
            downBps: Math.round(p.downBps * 0.72)
          })),
          minuteHistory: mockSysTelemetryHistory.slice(-12).map((p) => ({
            tsMs: p.tsMs,
            upBps: Math.round(p.upBps * 0.72),
            downBps: Math.round(p.downBps * 0.72)
          }))
        },
        {
          ifIndex: 14,
          alias: '以太网',
          isPhysical: true,
          connected: true,
          upBps: sysUpEth,
          downBps: sysDownEth,
          rxBytes: 420_000_000,
          txBytes: 110_000_000,
          history: mockSysTelemetryHistory.slice(-120).map((p) => ({
            tsMs: p.tsMs,
            upBps: Math.round(p.upBps * 0.28),
            downBps: Math.round(p.downBps * 0.28)
          })),
          minuteHistory: mockSysTelemetryHistory.slice(-12).map((p) => ({
            tsMs: p.tsMs,
            upBps: Math.round(p.upBps * 0.28),
            downBps: Math.round(p.downBps * 0.28)
          }))
        },
        {
          ifIndex: 28,
          alias: 'et_mesh0',
          isPhysical: false,
          connected: true,
          upBps: 2_100,
          downBps: 6_400,
          rxBytes: 18_000_000,
          txBytes: 9_000_000,
          history: mockSysTelemetryHistory.slice(-120).map((p) => ({
            tsMs: p.tsMs,
            upBps: 2_100,
            downBps: 6_400
          })),
          minuteHistory: mockSysTelemetryHistory.slice(-12).map((p) => ({
            tsMs: p.tsMs,
            upBps: 2_100,
            downBps: 6_400
          }))
        }
      ]
    }
  },

  async probeEgressAndAi(
    viaProxy: boolean,
    routeMode?: 'auto' | 'proxy' | 'direct'
  ): Promise<EgressAiProbeReport> {
    if (isTauriEnv()) return tauriInvoke('probe_egress_and_ai_cmd', { viaProxy, routeMode: routeMode ?? null })
    const effectiveProxy = routeMode === 'direct' ? false : routeMode === 'proxy' ? true : viaProxy
    const isDemo = import.meta.env.VITE_DEMO_MODE === '1'
    return {
      viaProxy: effectiveProxy,
      routeMode: effectiveProxy ? 'sysproxy' : 'direct',
      routeLabel: effectiveProxy ? `系统代理 (127.0.0.1:${mockSettings.mixedPort || 17890})` : '网卡直连',
      provider: effectiveProxy ? 'my.ippure.com' : 'ip-api.com',
      ip: effectiveProxy ? (isDemo ? '203.0.113.42' : '203.0.113.50') : '198.51.100.16',
      country: effectiveProxy ? '新加坡' : '中国',
      countryCode: effectiveProxy ? 'SG' : 'CN',
      region: effectiveProxy ? 'Singapore' : '上海市',
      city: effectiveProxy ? 'Singapore' : '上海市',
      asn: effectiveProxy ? (isDemo ? 'AS64500' : 'AS142433') : (isDemo ? 'AS64501' : 'AS9808'),
      org: effectiveProxy ? (isDemo ? 'Example Edge Network' : 'Example Cloud LLC') : (isDemo ? 'Example Broadband ISP' : 'China Mobile'),
      isp: effectiveProxy ? (isDemo ? 'Example Edge Network' : 'Example Cloud LLC') : (isDemo ? 'Example ISP' : '移动'),
      riskScore: effectiveProxy ? (isDemo ? 18 : 51) : 3,
      purityScore: effectiveProxy ? (isDemo ? 82 : 49) : 97,
      riskLevel: effectiveProxy && !isDemo ? 'medium' : 'low',
      networkType: effectiveProxy && !isDemo ? 'datacenter' : 'residential',
      isNative: isDemo ? true : !effectiveProxy,
      isResidential: isDemo ? true : !effectiveProxy,
      latitude: effectiveProxy ? 1.3521 : 28.68,
      longitude: effectiveProxy ? 103.8198 : 115.85,
      checkedAtMs: Date.now(),
      aiChecks: (() => {
        const adv = normalizeAdvancedCustomization(mockSettings.advanced)
        const ids = (
          adv.dashboardProbeIds.length > 0 ? adv.dashboardProbeIds : DEFAULT_DASHBOARD_PROBE_IDS
        ).slice(0, 16)
        const customMap = new Map(adv.customServiceProbes.map((p) => [p.id, p]))
        return ids
          .map((id, idx) => {
            const builtin = BUILTIN_SERVICE_PROBES.find((b) => b.id === id)
            const custom = customMap.get(id)
            if (!builtin && !custom) return null
            const domesticOk = id === 'baidu' || id === 'github' || id === 'cloudflare'
            const avail = effectiveProxy ? true : domesticOk
            return {
              service: id,
              label: builtin ? builtin.label : custom!.name,
              status: avail ? ('available' as const) : ('restricted' as const),
              countryCode: effectiveProxy ? 'SG' : 'CN',
              regionInferred: true,
              detail: avail
                ? `HTTP 200 · ${132 + idx * 19} ms${id === 'gemini' ? ' · 区域策略判定' : ''}`
                : '区域受限 · 68 ms',
              latencyMs: avail ? 132 + idx * 19 : 68,
              iconUrl: custom?.iconUrl ?? null
            }
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
      })(),
      errors: []
    }
  },

  async getTrafficStats(
    windows: TrafficBucketWindow[],
    source: 'nic' | 'proxy' | 'combined' = 'nic',
    nic?: string
  ): Promise<TrafficStatsReport> {
    const selectedNic = nic?.trim() || 'all_physical'
    if (isTauriEnv()) {
      return tauriInvoke(
        'get_traffic_stats_cmd',
        selectedNic !== 'all_physical' ? { windows, source, nic: selectedNic } : { windows, source }
      )
    }
    if (mockTrafficCleared) {
      return {
        totalUploadBytes: 0,
        totalDownloadBytes: 0,
        totalConnections: 0,
        buckets: windows.map((w) => ({ ...w, uploadBytes: 0, downloadBytes: 0 })),
        rules: [],
        proxies: [],
        apps: [],
        nics: [],
        nicTotalUploadBytes: 0,
        nicTotalDownloadBytes: 0,
        source,
        selectedNic,
        firstRecordedHourEpoch: null,
        lastUpdatedMs: Date.now()
      }
    }
    const baseBuckets = windows.map((w, idx) => {
      const wave = Math.max(0.25, Math.sin((idx + 1) * 0.7) * 0.5 + 0.7)
      const down = Math.round(48 * 1024 * 1024 * wave)
      const up = Math.round(9 * 1024 * 1024 * wave)
      return { ...w, uploadBytes: up, downloadBytes: down }
    })
    const proxyTotalUpload = baseBuckets.reduce((acc, b) => acc + b.uploadBytes, 0)
    const proxyTotalDownload = baseBuckets.reduce((acc, b) => acc + b.downloadBytes, 0)
    const physTotalUpload = Math.round(proxyTotalUpload * 1.35)
    const physTotalDownload = Math.round(proxyTotalDownload * 1.35)
    const mockNics = [
      {
        nicName: 'WLAN',
        uploadBytes: Math.round(physTotalUpload * 0.72),
        downloadBytes: Math.round(physTotalDownload * 0.78),
        isPhysical: true,
        connected: true
      },
      {
        nicName: '以太网',
        uploadBytes: Math.round(physTotalUpload * 0.28),
        downloadBytes: Math.round(physTotalDownload * 0.22),
        isPhysical: true,
        connected: true
      },
      {
        nicName: 'et_mesh0',
        uploadBytes: Math.round(physTotalUpload * 0.14),
        downloadBytes: Math.round(physTotalDownload * 0.11),
        isPhysical: false,
        connected: true
      }
    ]
    const allNicsUpload = mockNics.reduce((acc, n) => acc + n.uploadBytes, 0)
    const allNicsDownload = mockNics.reduce((acc, n) => acc + n.downloadBytes, 0)
    const matchedNic = mockNics.find((n) => n.nicName === selectedNic)
    const nicUpFactor =
      selectedNic === 'all_physical'
        ? 1.35
        : selectedNic === 'all_nics'
          ? allNicsUpload / Math.max(1, proxyTotalUpload)
          : matchedNic
            ? matchedNic.uploadBytes / Math.max(1, proxyTotalUpload)
            : 0
    const nicDownFactor =
      selectedNic === 'all_physical'
        ? 1.35
        : selectedNic === 'all_nics'
          ? allNicsDownload / Math.max(1, proxyTotalDownload)
          : matchedNic
            ? matchedNic.downloadBytes / Math.max(1, proxyTotalDownload)
            : 0
    const buckets = baseBuckets.map((b) => {
      if (source === 'nic') {
        return {
          ...b,
          uploadBytes: Math.round(b.uploadBytes * nicUpFactor),
          downloadBytes: Math.round(b.downloadBytes * nicDownFactor)
        }
      }
      if (source === 'combined') {
        return {
          ...b,
          uploadBytes: Math.max(b.uploadBytes, Math.round(b.uploadBytes * nicUpFactor)),
          downloadBytes: Math.max(b.downloadBytes, Math.round(b.downloadBytes * nicDownFactor))
        }
      }
      return b
    })
    const totalUploadBytes = buckets.reduce((acc, b) => acc + b.uploadBytes, 0)
    const totalDownloadBytes = buckets.reduce((acc, b) => acc + b.downloadBytes, 0)
    const nicTotalUploadBytes =
      selectedNic === 'all_physical'
        ? physTotalUpload
        : selectedNic === 'all_nics'
          ? allNicsUpload
          : (matchedNic?.uploadBytes ?? 0)
    const nicTotalDownloadBytes =
      selectedNic === 'all_physical'
        ? physTotalDownload
        : selectedNic === 'all_nics'
          ? allNicsDownload
          : (matchedNic?.downloadBytes ?? 0)
    return {
      totalUploadBytes,
      totalDownloadBytes,
      totalConnections: Math.max(24, buckets.length * 14),
      buckets,
      nics: mockNics,
      nicTotalUploadBytes,
      nicTotalDownloadBytes,
      source,
      selectedNic,
      rules: [
        { rule: 'PROCESS-PATH,Antigravity.exe', action: 'SG-VPS', uploadBytes: Math.round(totalUploadBytes * 0.45), downloadBytes: Math.round(totalDownloadBytes * 0.42), hitCount: 128 },
        { rule: 'DOMAIN-SUFFIX,github.com', action: 'HK|HK-HY2 · 香港', uploadBytes: Math.round(totalUploadBytes * 0.25), downloadBytes: Math.round(totalDownloadBytes * 0.31), hitCount: 94 },
        { rule: 'DOMAIN-SUFFIX,openai.com', action: 'SG|SG-HY2 · 自有新加坡', uploadBytes: Math.round(totalUploadBytes * 0.18), downloadBytes: Math.round(totalDownloadBytes * 0.16), hitCount: 62 },
        { rule: 'MATCH', action: 'PROXY', uploadBytes: Math.round(totalUploadBytes * 0.12), downloadBytes: Math.round(totalDownloadBytes * 0.11), hitCount: 41 }
      ],
      proxies: [
        { proxyName: 'SG|SG-HY2 · 自有新加坡', uploadBytes: Math.round(totalUploadBytes * 0.55), downloadBytes: Math.round(totalDownloadBytes * 0.52), connectionCount: 164 },
        { proxyName: 'HK|HK-HY2 · 香港', uploadBytes: Math.round(totalUploadBytes * 0.30), downloadBytes: Math.round(totalDownloadBytes * 0.34), connectionCount: 109 },
        { proxyName: 'JP|JP-HY2 · 日本·经港', uploadBytes: Math.round(totalUploadBytes * 0.15), downloadBytes: Math.round(totalDownloadBytes * 0.14), connectionCount: 52 }
      ],
      apps: [
        { processName: 'Antigravity.exe', processPath: 'C:\\Users\\Demo\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe', uploadBytes: Math.round(totalUploadBytes * 0.46), downloadBytes: Math.round(totalDownloadBytes * 0.44), connectionCount: 142 },
        { processName: 'Cursor.exe', processPath: 'C:\\Users\\Demo\\AppData\\Local\\Programs\\cursor\\Cursor.exe', uploadBytes: Math.round(totalUploadBytes * 0.31), downloadBytes: Math.round(totalDownloadBytes * 0.28), connectionCount: 89 },
        { processName: 'chrome.exe', processPath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', uploadBytes: Math.round(totalUploadBytes * 0.23), downloadBytes: Math.round(totalDownloadBytes * 0.28), connectionCount: 94 }
      ],
      firstRecordedHourEpoch: windows[0]?.startHourEpoch ?? null,
      lastUpdatedMs: Date.now()
    }
  },

  async clearTrafficStats(): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('clear_traffic_stats_cmd')
    mockTrafficCleared = true
  },

  async probeDnsHijack(host: string): Promise<DnsHijackReport> {
    if (isTauriEnv()) return tauriInvoke('probe_dns_hijack_cmd', { host })
    return {
      host,
      localIps: ['198.18.0.42'],
      dohIps: ['203.0.113.9', '203.0.113.10'],
      fakeIpDetected: true,
      loopbackDetected: false,
      ipv6Present: false,
      hijackSuspected: false,
      provider: 'AliDNS DoH',
      latencyMs: 38,
      summary: '检测到 Fake-IP (198.18.0.0/15)：当前域名的系统解析已由代理内核接管。'
    }
  },

  async probeTargetLatency(url: string, viaProxy: boolean): Promise<TargetLatencyProbe> {
    if (isTauriEnv()) return tauriInvoke('probe_target_latency_cmd', { url, viaProxy })
    return {
      url,
      resolvedIps: ['198.51.100.4'],
      roundsMs: viaProxy ? [148, 162, 155] : [412, 398, 425],
      avgMs: viaProxy ? 155 : 412,
      p95Ms: viaProxy ? 162 : 425,
      jitterMs: viaProxy ? 10 : 21,
      lossPct: 0,
      httpStatus: 200,
      stability: 'stable',
      viaProxy,
      error: null
    }
  },

  async runDeepNetProbes(pmtuHost?: string | null): Promise<DeepNetProbesReport> {
    if (isTauriEnv()) return tauriInvoke('run_deep_net_probes_cmd', { pmtuHost: pmtuHost ?? null })
    return {
      testedAt: new Date().toISOString(),
      wpadEnabled: false,
      wpadAutoDetect: false,
      items: [
        { id: 'udp53', label: 'DNS over UDP (53)', status: 'ok', latencyMs: 24, detail: '223.5.5.5:53 响应 1 条 A 记录（RCODE=0）' },
        { id: 'stun', label: 'STUN 语音 / RTC (UDP 3478)', status: 'ok', latencyMs: 68, detail: 'stun.cloudflare.com:3478 探测成功，公网映射 203.0.113.50:49211' },
        { id: 'quic', label: 'QUIC / HTTP3 (UDP 443)', status: 'ok', latencyMs: 84, detail: 'UDP 443 握手可达（协商版本: 0x00000001）' },
        { id: 'socks5_udp', label: 'SOCKS5 UDP ASSOCIATE', status: 'ok', latencyMs: 4, detail: `本机 127.0.0.1:${mockSettings.mixedPort} 已成功分配 UDP 中继端口` },
        { id: 'captive_portal', label: 'Captive Portal 认证门户', status: 'ok', latencyMs: 46, detail: '直连 NCSI 校验正常，当前网络无网页认证劫持' },
        { id: 'pmtu', label: 'PMTU / 分片黑洞', status: 'ok', latencyMs: 52, detail: `${pmtuHost || '223.5.5.5'} 支持 1500B 不分片标准 MTU` }
      ]
    }
  },

  async listUwpLoopback(): Promise<UwpLoopbackApp[]> {
    if (isTauriEnv()) return tauriInvoke('list_uwp_loopback_cmd')
    return [
      { name: 'Microsoft.WindowsStore', sid: 'S-1-15-2-1609473798-1231923017' },
      { name: 'Microsoft.XboxApp', sid: 'S-1-15-2-4027553469-2785823764' }
    ]
  },

  async listNicMetrics(): Promise<NicMetricsSnapshot> {
    if (isTauriEnv()) return tauriInvoke('list_nic_metrics_cmd')
    return structuredClone(mockNicMetrics)
  },

  async setNicMetric(
    ifIndex: number,
    family: 'ipv4' | 'ipv6' | 'both',
    metric: number | null
  ): Promise<NicMetricsSnapshot> {
    if (isTauriEnv()) {
      return tauriInvoke('set_nic_metric_cmd', { ifIndex, family, metric })
    }
    mockNicMetrics = {
      ...mockNicMetrics,
      items: mockNicMetrics.items.map((item) => {
        if (item.ifIndex !== ifIndex) return item
        const next = { ...item }
        if (family === 'ipv4' || family === 'both') {
          next.ipv4Automatic = metric === null
          next.ipv4Metric = metric === null ? 25 : metric
        }
        if (family === 'ipv6' || family === 'both') {
          next.ipv6Automatic = metric === null
          next.ipv6Metric = metric === null ? 25 : metric
        }
        return next
      })
    }
    return structuredClone(mockNicMetrics)
  },

  async swapNicMetrics(
    ifIndexA: number,
    ifIndexB: number,
    family: 'ipv4' | 'ipv6' | 'both'
  ): Promise<NicMetricsSnapshot> {
    if (isTauriEnv()) {
      return tauriInvoke('swap_nic_metrics_cmd', { ifIndexA, ifIndexB, family })
    }
    const a = mockNicMetrics.items.find((x) => x.ifIndex === ifIndexA)
    const b = mockNicMetrics.items.find((x) => x.ifIndex === ifIndexB)
    if (!a || !b || ifIndexA === ifIndexB) {
      throw new Error('请选择两块不同的有效网卡进行跃点对调')
    }
    const ma = family === 'ipv6' ? (a.ipv6Metric ?? 25) : (a.ipv4Metric ?? 25)
    const mb = family === 'ipv6' ? (b.ipv6Metric ?? 25) : (b.ipv4Metric ?? 25)
    const [nextA, nextB] = ma !== mb ? [mb, ma] : [Math.max(1, ma - 5), Math.min(9999, ma + 5)]
    await this.setNicMetric(ifIndexA, family, nextA)
    return this.setNicMetric(ifIndexB, family, nextB)
  },

  async flushFakeipCache(): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('flush_fakeip_cache_cmd')
  },

  async updateGeoDatabases(): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('update_geo_databases_cmd')
  },

  async openDataDir(): Promise<string> {
    if (isTauriEnv()) return tauriInvoke('open_data_dir_cmd')
    return 'C:\\Users\\MockUser\\AppData\\Local\\Prismline'
  },

  async probeProxyNodeIppure(proxyName: string, forceRefresh = false): Promise<ExitIpInfo> {
    if (isTauriEnv()) {
      return tauriInvoke('probe_proxy_node_ippure_cmd', { proxyName, forceRefresh })
    }
    const info: ExitIpInfo =
      import.meta.env.VITE_DEMO_MODE === '1'
        ? {
            ip: '203.0.113.42',
            country: 'Singapore',
            countryCode: 'SG',
            city: 'Singapore',
            asn: 'AS64500',
            isp: 'Example Edge Network',
            org: 'Example Edge Network',
            riskScore: 18,
            purityScore: 82,
            riskLevel: '低风险',
            networkType: '原生住宅',
            isNative: true,
            isResidential: true,
            latitude: 1.3521,
            longitude: 103.8198,
            viaProxy: true,
            error: null
          }
        : {
            ip: '203.0.113.50',
            country: 'Singapore',
            countryCode: 'SG',
            city: 'Singapore',
            asn: 'AS142433',
            isp: 'Example Cloud LLC',
            org: 'Example Cloud LLC',
            riskScore: 18,
            purityScore: 82,
            riskLevel: '低风险',
            networkType: '原生住宅',
            isNative: true,
            isResidential: true,
            latitude: 1.3521,
            longitude: 103.8198,
            viaProxy: true,
            error: null
          }
    mockNodeIppureCache[proxyName] = info
    return structuredClone(info)
  },

  async getCachedNodeIppure(): Promise<Record<string, ExitIpInfo>> {
    if (isTauriEnv()) {
      return tauriInvoke('get_cached_node_ippure_cmd')
    }
    return structuredClone(mockNodeIppureCache)
  },

  async launchProxiedTerminal(): Promise<string> {
    if (isTauriEnv()) return tauriInvoke('launch_proxied_terminal_cmd')
    return `已启动 PowerShell（代理 :${mockSettings.mixedPort}）`
  },

  async importCustomWallpaper(sourcePath: string): Promise<string> {
    if (isTauriEnv()) return tauriInvoke('import_custom_wallpaper_cmd', { sourcePath })
    return 'custom.png'
  },

  async clearCustomWallpaper(): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('clear_custom_wallpaper_cmd')
  },

  async readCustomWallpaperDataUrl(fileName: string): Promise<string | null> {
    if (isTauriEnv()) return tauriInvoke('read_custom_wallpaper_data_url_cmd', { fileName })
    return null
  },

  async exportLocalBackup(includeWebdavPassword = false): Promise<string> {
    if (isTauriEnv()) return tauriInvoke('export_local_backup_cmd', { includeWebdavPassword })
    return JSON.stringify({ version: 1, settings: mockSettings, profiles: mockProfiles }, null, 2)
  },

  async importLocalBackup(rawJson: string): Promise<AppSettings> {
    if (isTauriEnv()) return tauriInvoke('import_local_backup_cmd', { rawJson })
    return structuredClone(mockSettings)
  },

  async webdavUploadBackup(): Promise<string> {
    if (isTauriEnv()) return tauriInvoke('webdav_upload_backup_cmd')
    return `prismline-backup-${Date.now()}.json`
  },

  async webdavListBackups(): Promise<string[]> {
    if (isTauriEnv()) return tauriInvoke('webdav_list_backups_cmd')
    return ['prismline-backup-20261222-060000.json']
  },

  async webdavRestoreBackup(filename: string): Promise<AppSettings> {
    if (isTauriEnv()) return tauriInvoke('webdav_restore_backup_cmd', { filename })
    return structuredClone(mockSettings)
  },

  async getProxyPool(): Promise<ProxyPoolConfig> {
    if (isTauriEnv()) return tauriInvoke('get_proxy_pool_cmd')
    return structuredClone(mockProxyPool)
  },

  async saveProxyPool(cfg: ProxyPoolConfig): Promise<ProxyPoolConfig> {
    if (isTauriEnv()) return tauriInvoke('save_proxy_pool_cmd', { cfg })
    mockProxyPool = structuredClone(cfg)
    return structuredClone(mockProxyPool)
  },

  async batchAssignProxyPool(proxyNames: string[], startPort: number): Promise<ProxyPoolConfig> {
    if (isTauriEnv()) return tauriInvoke('batch_assign_proxy_pool_cmd', { proxyNames, startPort })
    const used = new Set(mockProxyPool.entries.map((e) => e.port))
    let p = Math.max(1024, startPort)
    for (const name of proxyNames) {
      if (mockProxyPool.entries.some((e) => e.proxyName === name)) continue
      while (used.has(p)) p += 1
      used.add(p)
      mockProxyPool.entries.push({
        id: `pool-${p}`,
        port: p,
        proxyName: name,
        enabled: true,
        remark: '',
        lastDelayMs: null,
        lastExitIp: null,
        checkedAt: null
      })
      p += 1
    }
    mockProxyPool.startPort = startPort
    return structuredClone(mockProxyPool)
  },

  async startProxyPoolEngine(): Promise<CoreStatus> {
    if (isTauriEnv()) return tauriInvoke('start_proxy_pool_engine_cmd')
    mockSettings.systemProxyEnabled = false
    mockProxyPool.enabled = true
    mockProxies.coreRunning = true
    return this.getCoreStatus()
  },

  async probeProxyPool(entryIds?: string[]): Promise<ProxyPoolConfig> {
    if (isTauriEnv()) return tauriInvoke('probe_proxy_pool_cmd', { entryIds: entryIds ?? null })
    const filter = entryIds ? new Set(entryIds) : null
    const now = new Date().toISOString()
    mockProxyPool.entries = mockProxyPool.entries.map((e, idx) => {
      if (filter && !filter.has(e.id)) return e
      const riskScore = idx % 2 === 0 ? 18 : 74
      return {
        ...e,
        enabled: mockProxyPool.autoDisableHighRisk && riskScore > mockProxyPool.maxRiskScore ? false : e.enabled,
        lastDelayMs: 92 + idx * 17,
        checkedAt: now,
        lastExitIp: {
          ip: `203.0.113.${50 + idx}`,
          country: 'Singapore',
          countryCode: 'SG',
          city: 'Singapore',
          isp: 'ExampleCloud',
          riskScore,
          purityScore: 100 - riskScore,
          riskLevel: riskScore <= 35 ? 'low' : 'high',
          networkType: riskScore <= 35 ? 'residential' : 'datacenter',
          isNative: riskScore <= 35,
          isResidential: riskScore <= 35,
          viaProxy: true,
          error: null
        }
      }
    })
    return structuredClone(mockProxyPool)
  },

  async windowMinimize(): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('window_minimize_cmd')
  },

  async windowToggleMaximize(): Promise<boolean> {
    if (isTauriEnv()) return tauriInvoke('window_toggle_maximize_cmd')
    mockWindowMaximized = !mockWindowMaximized
    return mockWindowMaximized
  },

  async windowIsMaximized(): Promise<boolean> {
    if (isTauriEnv()) return tauriInvoke('window_is_maximized_cmd')
    return mockWindowMaximized
  },

  async windowStartDragging(): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('window_start_dragging_cmd')
  },

  async windowClose(): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('window_close_cmd')
  },

  async getNodeMonitorSnapshot(): Promise<NodeMonitorSnapshot> {
    if (isTauriEnv()) return tauriInvoke('get_node_monitor_snapshot_cmd')
    return structuredClone(mockNodeMonitor)
  },

  async saveNodeMonitorConfig(config: NodeMonitorConfig): Promise<NodeMonitorSnapshot> {
    if (isTauriEnv()) return tauriInvoke('save_node_monitor_config_cmd', { config })
    for (const t of config.targets) {
      if (t.kind === 'vps') {
        const host = (t.vpsHost ?? '').trim()
        if (!host || !isSafePublicHttpUrl(`http://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}/`)) {
          throw new Error(`VPS「${t.name}」地址无效（已拦截本机/私网地址）`)
        }
        if (!t.vpsPort || t.vpsPort < 1 || t.vpsPort > 65535) {
          throw new Error(`VPS「${t.name}」端口必须为 1–65535`)
        }
      }
    }
    if (config.policy.bandwidthTestUrl.trim() && !isSafePublicHttpUrl(config.policy.bandwidthTestUrl)) {
      throw new Error('带宽测速地址无效：仅允许公网 HTTP/HTTPS')
    }
    mockNodeMonitor.config = structuredClone(config)
    const keepIds = new Set(config.targets.map((t) => t.id))
    mockNodeMonitor.states = mockNodeMonitor.states.filter((s) => keepIds.has(s.targetId))
    for (const t of config.targets) {
      if (!mockNodeMonitor.states.some((s) => s.targetId === t.id)) {
        mockNodeMonitor.states.push({
          targetId: t.id,
          online: false,
          avgRttMs: null,
          p95RttMs: null,
          jitterMs: null,
          lossPct: 0,
          downMbps: null,
          score: 0,
          failStreak: 0,
          lastCheckedMs: 0,
          lastError: null,
          ippureCountryCode: null,
          ippureRiskScore: null,
          history: []
        })
      }
    }
    return structuredClone(mockNodeMonitor)
  },

  async probeNodeMonitorTarget(
    targetId?: string | null,
    includeBandwidth = false
  ): Promise<NodeMonitorSnapshot> {
    if (isTauriEnv()) {
      return tauriInvoke('probe_node_monitor_target_cmd', {
        targetId: targetId ?? null,
        includeBandwidth
      })
    }
    const now = Date.now()
    const targets = mockNodeMonitor.config.targets.filter((t) =>
      targetId ? t.id === targetId : t.enabled
    )
    for (const [idx, t] of targets.entries()) {
      const rtt = 68 + idx * 34
      const jitter = 6 + idx * 4
      const downMbps = includeBandwidth && t.kind === 'node' ? 86.4 - idx * 14.2 : null
      const prev = mockNodeMonitor.states.find((s) => s.targetId === t.id)
      const score = Math.max(20, Math.min(100, 96 - idx * 11 + (downMbps ? 3 : 0)))
      const point = {
        tsMs: now,
        avgRttMs: rtt,
        jitterMs: jitter,
        lossPct: 0,
        downMbps: downMbps ?? prev?.downMbps ?? null,
        score,
        ok: true
      }
      const next = {
        targetId: t.id,
        online: true,
        avgRttMs: rtt,
        p95RttMs: rtt + 12,
        jitterMs: jitter,
        lossPct: 0,
        downMbps: downMbps ?? prev?.downMbps ?? null,
        score,
        failStreak: 0,
        lastCheckedMs: now,
        lastError: null,
        ippureCountryCode: t.kind === 'node' ? 'SG' : null,
        ippureRiskScore: t.kind === 'node' ? 18 : null,
        history: [...(prev?.history ?? []).slice(-59), point]
      }
      const existingIdx = mockNodeMonitor.states.findIndex((s) => s.targetId === t.id)
      if (existingIdx >= 0) mockNodeMonitor.states[existingIdx] = next
      else mockNodeMonitor.states.push(next)
    }
    mockNodeMonitor.updatedAtMs = now
    return structuredClone(mockNodeMonitor)
  },

  async runNodeMonitorBandwidth(targetId: string): Promise<NodeMonitorSnapshot> {
    if (isTauriEnv()) return tauriInvoke('run_node_monitor_bandwidth_cmd', { targetId })
    const target = mockNodeMonitor.config.targets.find((t) => t.id === targetId)
    if (!target) throw new Error('未找到指定监控目标')
    if (target.kind === 'vps') {
      throw new Error('自有 VPS 仅支持 TCP RTT/抖动/丢包探测；带宽测速仅针对代理节点（经隔离内核精确测速）')
    }
    const now = Date.now()
    const st = mockNodeMonitor.states.find((s) => s.targetId === targetId)
    if (st) {
      st.downMbps = 92.5
      st.score = Math.min(100, Math.max(st.score, 94))
      st.lastCheckedMs = now
    }
    mockNodeMonitor.updatedAtMs = now
    return structuredClone(mockNodeMonitor)
  },

  async clearNodeMonitorLogs(): Promise<NodeMonitorSnapshot> {
    if (isTauriEnv()) return tauriInvoke('clear_node_monitor_logs_cmd')
    mockNodeMonitor.switchLogs = []
    return structuredClone(mockNodeMonitor)
  },

  async evaluateNodeMonitorSwitch(): Promise<MonitorSwitchLogEntry | null> {
    if (isTauriEnv()) return tauriInvoke('evaluate_node_monitor_switch_cmd')
    return null
  },

  async getLinkAggregationSnapshot(): Promise<LinkAggregationSnapshot> {
    if (isTauriEnv()) return tauriInvoke('get_link_aggregation_snapshot_cmd')
    return buildMockLinkAggSnapshot()
  },

  async saveLinkAggregationConfig(config: LinkAggregationConfig): Promise<LinkAggregationSnapshot> {
    if (isTauriEnv()) return tauriInvoke('save_link_aggregation_config_cmd', { config })
    const port = Math.trunc(config.listenPort)
    if (!Number.isFinite(port) || port < 1024 || port > 65534) {
      throw new Error('链路聚合监听端口必须位于 1024–65534 之间')
    }
    if (
      port === mockSettings.mixedPort ||
      port === mockSettings.controllerPort ||
      port === 7890 ||
      port === 7891 ||
      port === 7897 ||
      (mockProxyPool.enabled && mockProxyPool.entries.some((e) => e.enabled && e.port === port)) ||
      ((mockOverlayMeshConfig.easytierCoexistEnabled ?? mockOverlayMeshConfig.enabled) &&
        mockOverlayMeshConfig.mode === 'single_tun_userspace' &&
        mockOverlayMeshConfig.easytierSocks5Port === port)
    ) {
      throw new Error(`链路聚合监听端口 ${port} 与代理或控制器端口冲突`)
    }
    const seen = new Set<string>()
    for (const leg of config.legs) {
      if (!leg.id.trim() || seen.has(leg.id)) {
        throw new Error(`链路线路 ID 无效或重复：${leg.id}`)
      }
      seen.add(leg.id)
      if (leg.mode === 'proxy') {
        const pname = leg.proxyName.trim()
        const upper = pname.toUpperCase()
        if (!pname) throw new Error('代理线路目标节点不能为空')
        if (
          pname === MUX_OUTBOUND_NAME ||
          ['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS', 'COMPATIBLE', 'GLOBAL'].includes(upper)
        ) {
          throw new Error(`代理线路不能指向内置或自环出口：${pname}`)
        }
      }
    }
    mockLinkAggConfig = {
      enabled: Boolean(config.enabled),
      listenPort: port,
      scheduler: ['adaptive_balanced', 'weighted_rr', 'least_load', 'latency_first'].includes(
        String(config.scheduler)
      )
        ? String(config.scheduler)
        : 'adaptive_balanced',
      failoverRetries: Math.min(5, Math.max(0, Math.trunc(config.failoverRetries ?? 2))),
      quarantineThreshold: Math.min(10, Math.max(1, Math.trunc(config.quarantineThreshold ?? 3))),
      quarantineSecs: Math.min(120, Math.max(3, Math.trunc(config.quarantineSecs || 12))),
      heavyFlowThresholdKib: Math.min(1024, Math.max(16, Math.trunc(config.heavyFlowThresholdKib ?? 64))),
      dialTimeoutMs: Math.min(15000, Math.max(1000, Math.trunc(config.dialTimeoutMs ?? 4000))),
      strictSourceBind: config.strictSourceBind !== false,
      skipUnsupportedIpFamily: config.skipUnsupportedIpFamily !== false,
      udpRelayEnabled: config.udpRelayEnabled !== false,
      autoRefreshNics: config.autoRefreshNics !== false,
      nicRefreshIntervalSecs: Math.min(30, Math.max(2, Math.trunc(config.nicRefreshIntervalSecs ?? 3))),
      legs: config.legs.slice(0, 16).map((l) => ({
        ...l,
        weight: Math.min(20, Math.max(1, Math.trunc(l.weight || 10))),
        maxActiveFlows: Math.min(256, Math.max(0, Math.trunc(l.maxActiveFlows ?? 0))),
        role: l.role === 'backup' ? 'backup' : 'primary',
        mode: l.mode === 'proxy' ? 'proxy' : 'direct'
      }))
    }
    return buildMockLinkAggSnapshot()
  },

  async setLinkAggregationRunning(running: boolean): Promise<LinkAggregationSnapshot> {
    if (isTauriEnv()) return tauriInvoke('set_link_aggregation_running_cmd', { running })
    return this.saveLinkAggregationConfig({ ...mockLinkAggConfig, enabled: running })
  },

  async resetLinkAggregationQuarantine(legId?: string): Promise<LinkAggregationSnapshot> {
    if (isTauriEnv()) {
      return tauriInvoke('reset_link_aggregation_quarantine_cmd', { legId: legId ?? null })
    }
    return buildMockLinkAggSnapshot()
  },

  async runLinkAggregationSelftest(
    streams?: number,
    payloadKib?: number
  ): Promise<LinkAggregationSelftestResult> {
    if (isTauriEnv()) {
      return tauriInvoke('run_link_aggregation_selftest_cmd', {
        streams: streams ?? null,
        payloadKib: payloadKib ?? null
      })
    }
    const enabled = mockLinkAggConfig.legs.filter((l) => l.enabled)
    const testLegs =
      enabled.length >= 2
        ? enabled
        : [
            { id: 'sim_a', weight: 10 },
            { id: 'sim_b', weight: 10 }
          ]
    const totalStreams = Math.min(64, Math.max(1, Math.trunc(streams ?? 8)))
    const effPayloadKib = Math.min(2048, Math.max(1, Math.trunc(payloadKib ?? 1)))
    const cw = testLegs.map(() => 0)
    const totalWeight = testLegs.reduce((acc, l) => acc + Math.max(1, l.weight), 0)
    const counts: Record<string, number> = Object.fromEntries(testLegs.map((l) => [l.id, 0]))
    for (let i = 0; i < totalStreams; i += 1) {
      let best = 0
      for (let j = 0; j < testLegs.length; j += 1) {
        cw[j] += Math.max(1, testLegs[j].weight)
        if (cw[j] > cw[best]) best = j
      }
      cw[best] -= totalWeight
      counts[testLegs[best].id] += 1
    }
    const bytesPerStream = effPayloadKib * 1024 * 2
    const elapsedMs = 42
    const perLegBytes: Record<string, number> = {}
    const perLegBps: Record<string, number> = {}
    let totalBytes = 0
    for (const l of testLegs) {
      const b = counts[l.id] * bytesPerStream
      perLegBytes[l.id] = b
      perLegBps[l.id] = Math.round((b * 1000) / elapsedMs)
      totalBytes += b
    }
    const normVals = testLegs.map((l) => perLegBytes[l.id] / Math.max(1, l.weight))
    const sum = normVals.reduce((a, b) => a + b, 0)
    const sumSq = normVals.reduce((a, b) => a + b * b, 0)
    const fairnessIndex =
      sum > 0 && sumSq > 0 ? Math.round(((sum * sum) / (normVals.length * sumSq)) * 1000) / 1000 : 0
    return {
      totalStreams,
      succeededStreams: totalStreams,
      elapsedMs,
      perLegStreams: counts,
      perLegBytes,
      perLegBps,
      totalBytes,
      aggregateBps: Math.round((totalBytes * 1000) / elapsedMs),
      fairnessIndex,
      payloadKibPerStream: effPayloadKib,
      detail: `${enabled.length >= 2 ? '已按当前启用线路权重' : '已使用双路模拟支路'}完成 ${totalStreams} 线程隔离回环压测（成功 ${totalStreams}/${totalStreams}，公平度 ${fairnessIndex.toFixed(3)}，分发：${Object.entries(counts)
        .map(([k, v]) => `${k}: ${v} 流/${((perLegBytes[k] ?? 0) / 1024).toFixed(1)} KiB`)
        .join('，')}）`
    }
  },

  async getOverlayMeshSnapshot(): Promise<OverlayMeshSnapshot> {
    if (isTauriEnv()) return tauriInvoke('get_overlay_mesh_snapshot_cmd')
    return buildMockOverlayMeshSnapshot()
  },

  async saveOverlayMeshConfig(config: OverlayMeshConfig): Promise<OverlayMeshSnapshot> {
    if (isTauriEnv()) return tauriInvoke('save_overlay_mesh_config_cmd', { config })
    const norm = validateAndNormalizeMockOverlay(config)
    mockOverlayMeshConfig = norm
    return buildMockOverlayMeshSnapshot()
  },

  async setManagedEasytierRunning(running: boolean): Promise<OverlayMeshSnapshot> {
    if (isTauriEnv()) return tauriInvoke('set_managed_easytier_running_cmd', { running })
    const next: OverlayMeshConfig = {
      ...mockOverlayMeshConfig,
      managedEasytierEnabled: running,
      ...(running
        ? { enabled: true, easytierCoexistEnabled: true, mode: 'single_tun_userspace' as const }
        : {})
    }
    mockOverlayMeshConfig = validateAndNormalizeMockOverlay(next)
    return buildMockOverlayMeshSnapshot()
  },

  async pingOverlayPeer(host: string, port?: number | null): Promise<number> {
    let normalizedPort: number | null = null
    if (port !== undefined && port !== null && port !== 0) {
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('探测端口必须为 1–65535')
      }
      normalizedPort = port
    }
    if (isTauriEnv()) {
      return tauriInvoke('ping_overlay_peer_cmd', { host, port: normalizedPort })
    }
    const cleanHost = host.trim().split('/')[0].trim().replace(/^\[|\]$/g, '')
    if (!isAllowedMockOverlayPingHost(cleanHost, mockOverlayMeshConfig)) {
      throw new Error(
        `安全限制：仅允许探测 CGNAT / RFC1918 / Tailscale ULA 或已配置虚拟网段内的 IP（已拒绝 ${cleanHost}）`
      )
    }
    return cleanHost.startsWith('100.') ? 28 : 24
  },

  async previewOverlayYamlRules(config?: OverlayMeshConfig): Promise<string[]> {
    if (isTauriEnv()) return tauriInvoke('preview_overlay_yaml_rules_cmd', { config: config ?? null })
    const target = config ? validateAndNormalizeMockOverlay(config) : mockOverlayMeshConfig
    return buildMockOverlayRules(target)
  },

  async startEasytierInstance(networkId: string): Promise<OverlayMeshSnapshot> {
    if (isTauriEnv()) return tauriInvoke('start_easytier_instance_cmd', { networkId })
    const cleanId = networkId.trim()
    const profile = (mockOverlayMeshConfig.easytierNetworks ?? []).find((n) => n.id === cleanId)
    if (!profile) throw new Error(`未找到 EasyTier 网络配置: ${cleanId}`)
    mockEasytierRunningIds.add(cleanId)
    mockOverlayMeshConfig = {
      ...mockOverlayMeshConfig,
      easytierActiveNetworkId: cleanId
    }
    return buildMockOverlayMeshSnapshot()
  },

  async stopEasytierInstance(networkId: string): Promise<OverlayMeshSnapshot> {
    if (isTauriEnv()) return tauriInvoke('stop_easytier_instance_cmd', { networkId })
    mockEasytierRunningIds.delete(networkId.trim())
    return buildMockOverlayMeshSnapshot()
  },

  async startEasytierConfigServer(serverUrl: string): Promise<OverlayMeshSnapshot> {
    if (isTauriEnv()) return tauriInvoke('start_easytier_config_server_cmd', { serverUrl })
    const trimmed = serverUrl.trim()
    if (trimmed) {
      if (trimmed.startsWith('-') || /[\s;`]/.test(trimmed)) {
        throw new Error('配置服务器地址包含非法字符')
      }
      if (trimmed.includes('://') && !/^(udp|tcp|ws|wss):\/\/.+/i.test(trimmed)) {
        throw new Error('配置服务器仅支持 udp/tcp/ws/wss 协议或纯用户名')
      }
      mockOverlayMeshConfig = {
        ...mockOverlayMeshConfig,
        easytierConfigServer: trimmed,
        easytierConfigServerEnabled: true
      }
      mockEasytierConfigServerRunning = true
    } else {
      mockOverlayMeshConfig = {
        ...mockOverlayMeshConfig,
        easytierConfigServer: '',
        easytierConfigServerEnabled: false
      }
      mockEasytierConfigServerRunning = false
    }
    return buildMockOverlayMeshSnapshot()
  },

  async stopEasytierConfigServer(): Promise<OverlayMeshSnapshot> {
    if (isTauriEnv()) return tauriInvoke('stop_easytier_config_server_cmd')
    mockOverlayMeshConfig = {
      ...mockOverlayMeshConfig,
      easytierConfigServerEnabled: false
    }
    mockEasytierConfigServerRunning = false
    return buildMockOverlayMeshSnapshot()
  },

  async getEasytierVpnPortal(networkId: string): Promise<EasyTierVpnPortalStatus> {
    if (isTauriEnv()) return tauriInvoke('get_easytier_vpn_portal_cmd', { networkId })
    const prof = (mockOverlayMeshConfig.easytierNetworks ?? []).find((n) => n.id === networkId)
    const listen = prof?.vpnPortal.wireguardListen || '0.0.0.0:22022'
    return {
      vpnType: 'wireguard',
      listener: listen,
      clients: [
        {
          name: 'demo-mobile',
          virtualIp: '10.144.144.100/32',
          state: 'online',
          endpoint: '203.0.113.25:51820',
          tunnelIp: '10.144.144.100',
          groups: ['member'],
          clientConfig: [
            '[Interface]',
            'PrivateKey = <DEMO_PRIVATE_KEY_PLACEHOLDER>',
            'Address = 10.144.144.100/32',
            'DNS = 10.144.144.1',
            '',
            '[Peer]',
            'PublicKey = <DEMO_PUBLIC_KEY_PLACEHOLDER>',
            'AllowedIPs = 10.144.144.0/24',
            `Endpoint = 203.0.113.10:${listen.split(':').pop() || '22022'}`,
            'PersistentKeepalive = 25'
          ].join('\n'),
          error: null
        }
      ]
    }
  },

  async renderEasytierToml(profile: EasyTierNetworkProfile): Promise<string> {
    if (isTauriEnv()) return tauriInvoke('render_easytier_toml_cmd', { profile })
    return buildMockEasytierToml(profile)
  },

  async parseEasytierImport(
    text: string,
    format: 'toml' | 'cli',
    baseProfile?: EasyTierNetworkProfile | null
  ): Promise<EasyTierNetworkProfile> {
    if (isTauriEnv()) {
      return tauriInvoke('parse_easytier_import_cmd', {
        text,
        format,
        baseProfile: baseProfile ?? null
      })
    }
    return parseMockEasytierImport(text, format, baseProfile ?? undefined)
  },

  async checkEasytierRelease(useProxy?: boolean): Promise<EasyTierReleaseInfo> {
    if (isTauriEnv()) return tauriInvoke('check_easytier_release_cmd', { useProxy: useProxy ?? null })
    return {
      currentVersion: '2.6.4',
      latestVersion: 'v2.6.4',
      assetName: 'easytier-windows-x86_64-v2.6.4.zip',
      downloadUrl:
        'https://github.com/EasyTier/EasyTier/releases/download/v2.6.4/easytier-windows-x86_64-v2.6.4.zip',
      releaseUrl: 'https://github.com/EasyTier/EasyTier/releases/tag/v2.6.4',
      hasUpdate: false,
      assetSha256: null
    }
  },

  async installEasytierRelease(params: {
    downloadUrl: string
    assetName: string
    expectedSha256?: string | null
    useProxy?: boolean
  }): Promise<string> {
    if (isTauriEnv()) {
      return tauriInvoke('install_easytier_release_cmd', {
        downloadUrl: params.downloadUrl,
        assetName: params.assetName,
        expectedSha256: params.expectedSha256 ?? null,
        useProxy: params.useProxy ?? null
      })
    }
    if (!params.downloadUrl.startsWith('https://github.com/EasyTier/')) {
      throw new Error('仅允许从 EasyTier 官方 GitHub Release 下载')
    }
    return '2.6.4'
  },

  async tailscaleAction(action: 'up' | 'down'): Promise<OverlayMeshSnapshot> {
    if (isTauriEnv()) return tauriInvoke('tailscale_action_cmd', { action })
    mockTailscaleOnline = action === 'up'
    return buildMockOverlayMeshSnapshot()
  },

  async setOverlayAutostart(
    target: 'network' | 'config_server' | 'managed_easytier' | 'tailscale',
    enabled: boolean,
    networkId?: string
  ): Promise<OverlayMeshSnapshot> {
    if (isTauriEnv()) {
      return tauriInvoke('set_overlay_autostart_cmd', {
        target,
        networkId: networkId ?? null,
        enabled
      })
    }
    if (target === 'network') {
      const list = mockOverlayMeshConfig.easytierNetworks ?? []
      mockOverlayMeshConfig = {
        ...mockOverlayMeshConfig,
        easytierNetworks: list.map((n) => (n.id === networkId ? { ...n, autoStart: enabled } : n))
      }
    } else if (target === 'config_server') {
      mockOverlayMeshConfig = { ...mockOverlayMeshConfig, easytierConfigServerEnabled: enabled }
    } else if (target === 'managed_easytier') {
      mockOverlayMeshConfig = {
        ...mockOverlayMeshConfig,
        managedEasytierEnabled: enabled,
        ...(enabled ? { enabled: true, easytierCoexistEnabled: true, mode: 'single_tun_userspace' } : {})
      }
    } else if (target === 'tailscale') {
      mockOverlayMeshConfig = { ...mockOverlayMeshConfig, tailscaleAutoStart: enabled }
    }
    return buildMockOverlayMeshSnapshot()
  },

  async getStartupPrivilegeSnapshot(): Promise<StartupPrivilegeSnapshot> {
    if (isTauriEnv()) return tauriInvoke('get_startup_privilege_snapshot_cmd')
    const expectedArgs =
      mockSettings.silentAutostart !== false || mockSettings.startMinimized
        ? '--autostart --silent'
        : '--autostart'
    const hkcuOn = Boolean(mockSettings.launchAtLogin && !mockSettings.launchAtLoginElevated)
    const taskOn = Boolean(mockSettings.launchAtLogin && mockSettings.launchAtLoginElevated)
    return {
      isElevated: true,
      integrityRid: 0x3000,
      integrityLabel: '管理员高权限 High (0x3000)',
      currentPid: 12345,
      exePath: 'C:\\Users\\Demo\\AppData\\Local\\Programs\\Prismline\\Prismline.exe',
      serviceInstalled: false,
      serviceRunning: false,
      servicePipeReachable: false,
      launchAtLogin: Boolean(mockSettings.launchAtLogin),
      launchAtLoginElevated: Boolean(mockSettings.launchAtLoginElevated),
      silentAutostart: mockSettings.silentAutostart !== false,
      startMinimized: Boolean(mockSettings.startMinimized),
      closeToTray: mockSettings.closeToTray !== false,
      autoStartCore: mockSettings.autoStartCore !== false,
      autoRunBaselineAudit: mockSettings.autoRunBaselineAudit !== false,
      hkcuRunRegistered: hkcuOn,
      hkcuRunCommand: hkcuOn
        ? `"C:\\Users\\Demo\\AppData\\Local\\Programs\\Prismline\\Prismline.exe" ${expectedArgs}`
        : null,
      scheduledTaskRegistered: taskOn,
      scheduledTaskCommand: taskOn
        ? `"C:\\Users\\Demo\\AppData\\Local\\Programs\\Prismline\\Prismline.exe" ${expectedArgs}`
        : null,
      registrationInSync: true,
      expectedArgs,
      latestAuditAt: mockLatestAuditReport?.checkedAt ?? null,
      overlayConfigServerEnabled: Boolean(mockOverlayMeshConfig.easytierConfigServerEnabled),
      overlayManagedEasytierEnabled: Boolean(mockOverlayMeshConfig.managedEasytierEnabled),
      overlayTailscaleAutoStart: Boolean(mockOverlayMeshConfig.tailscaleAutoStart),
      overlayNetworks: (mockOverlayMeshConfig.easytierNetworks ?? []).map((n) => ({
        id: n.id,
        label: n.instanceName || n.networkName,
        autoStart: Boolean(n.autoStart),
        running: false,
        noTun: Boolean(n.flags?.noTun)
      }))
    }
  },

  async reconcileStartupRegistration(): Promise<StartupPrivilegeSnapshot> {
    if (isTauriEnv()) return tauriInvoke('reconcile_startup_registration_cmd')
    return this.getStartupPrivilegeSnapshot()
  },

  async restartAsAdmin(): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('restart_as_admin_cmd')
  },

  async applyFirstLaunchPrivilegeSetup(opts: {
    launchAtLogin: boolean
    launchAtLoginElevated: boolean
    silentAutostart: boolean
    closeToTray: boolean
    relaunchAsAdmin: boolean
  }): Promise<AppSettings> {
    if (isTauriEnv()) {
      return tauriInvoke('apply_first_launch_privilege_setup_cmd', {
        launchAtLogin: opts.launchAtLogin,
        launchAtLoginElevated: opts.launchAtLoginElevated,
        silentAutostart: opts.silentAutostart,
        closeToTray: opts.closeToTray,
        relaunchAsAdmin: opts.relaunchAsAdmin
      })
    }
    const prevAdv = normalizeAdvancedCustomization(mockSettings.advanced)
    mockSettings = {
      ...mockSettings,
      launchAtLogin: opts.launchAtLogin,
      launchAtLoginElevated: opts.launchAtLoginElevated,
      silentAutostart: opts.silentAutostart,
      closeToTray: opts.closeToTray,
      advanced: {
        ...prevAdv,
        privilegePromptDismissed: true
      }
    }
    return structuredClone(mockSettings)
  },

  async installEasytierVirtualNic(useProxy?: boolean): Promise<string> {
    if (isTauriEnv()) {
      return tauriInvoke('install_easytier_virtual_nic_cmd', { useProxy: useProxy ?? null })
    }
    return 'EasyTier Wintun 虚拟网卡驱动已安装并验证通过 (v0.14)'
  },

  async checkTailscaleInstaller(useProxy?: boolean): Promise<TailscaleInstallerInfo> {
    if (isTauriEnv()) {
      return tauriInvoke('check_tailscale_installer_cmd', { useProxy: useProxy ?? null })
    }
    return {
      version: '1.82.0',
      fileName: 'tailscale-setup-1.82.0-amd64.msi',
      downloadUrl: 'https://pkgs.tailscale.com/stable/tailscale-setup-1.82.0-amd64.msi',
      arch: 'amd64'
    }
  },

  async installTailscaleVirtualNic(useProxy?: boolean): Promise<string> {
    if (isTauriEnv()) {
      return tauriInvoke('install_tailscale_virtual_nic_cmd', { useProxy: useProxy ?? null })
    }
    return 'Tailscale 1.82.0 (amd64) 及虚拟网卡驱动已安装完成'
  },

  async importCustomAppIcon(pngBase64: string): Promise<string> {
    if (isTauriEnv()) {
      return tauriInvoke('import_custom_app_icon_cmd', { pngBase64 })
    }
    mockCustomAppIconDataUrl = pngBase64.startsWith('data:')
      ? pngBase64
      : `data:image/png;base64,${pngBase64}`
    return mockCustomAppIconDataUrl
  },

  async resetCustomAppIcon(): Promise<void> {
    if (isTauriEnv()) {
      return tauriInvoke('reset_custom_app_icon_cmd')
    }
    mockCustomAppIconDataUrl = null
  },

  async getCustomAppIconDataUrl(): Promise<string | null> {
    if (isTauriEnv()) {
      return tauriInvoke('get_custom_app_icon_data_url_cmd')
    }
    return mockCustomAppIconDataUrl
  },

  async resizeFloatingWidget(width: number, height: number): Promise<void> {
    if (isTauriEnv()) {
      return tauriInvoke('resize_floating_widget_cmd', { width, height })
    }
  },

  async setFloatingWidgetMode(mode: 'compact' | 'full'): Promise<AppSettings> {
    if (isTauriEnv()) {
      return tauriInvoke('set_floating_widget_mode_cmd', { mode })
    }
    mockSettings = {
      ...mockSettings,
      floatingWidgetEnabled: true,
      floatingWidgetConfig: {
        ...(mockSettings.floatingWidgetConfig ?? {
          mode: 'compact',
          compactFields: ['speed', 'mode', 'sysproxy'],
          fullFields: ['speed', 'traffic', 'mode', 'group_node', 'delay', 'connections', 'mesh', 'graph'],
          bgOpacity: 88,
          blurPx: 14,
          borderRadius: 14,
          themeMode: 'auto',
          scale: 1,
          showGraph: true,
          locked: false
        }),
        mode
      }
    }
    return structuredClone(mockSettings)
  },

  async resetFloatingWidgetPosition(): Promise<void> {
    if (isTauriEnv()) {
      return tauriInvoke('reset_floating_widget_position_cmd')
    }
    mockSettings = { ...mockSettings, floatingWidgetX: null, floatingWidgetY: null }
  },

  async listLogArchives(): Promise<LogCacheSummary> {
    if (isTauriEnv()) {
      return tauriInvoke('list_log_archives_cmd')
    }
    return {
      totalBytes: 42_500,
      archiveCount: 2,
      memoryLines: 120,
      archives: [
        {
          fileName: 'mihomo-20261224-120000.log',
          source: 'core',
          sizeBytes: 31_200,
          modifiedAt: new Date().toISOString()
        },
        {
          fileName: 'startup-20261224-080000.log',
          source: 'app',
          sizeBytes: 11_300,
          modifiedAt: new Date(Date.now() - 3600_000).toISOString()
        }
      ]
    }
  },

  async readLogArchive(fileName: string, maxLines?: number): Promise<string[]> {
    if (isTauriEnv()) {
      return tauriInvoke('read_log_archive_cmd', { fileName, maxLines: maxLines ?? null })
    }
    return [`time="2026-12-24T12:00:00Z" level=info msg="[mock archive ${fileName}] sample log line"`]
  },

  async clearLogCache(scope: 'memory' | 'active' | 'all_disk'): Promise<number> {
    if (isTauriEnv()) {
      return tauriInvoke('clear_log_cache_cmd', { scope })
    }
    mockCoreLogsCleared = true
    if (scope !== 'memory') mockAppLogsCleared = true
    return scope === 'all_disk' ? 42_500 : 0
  },

  async listLocalBackups(dir?: string): Promise<LocalBackupEntry[]> {
    if (isTauriEnv()) {
      return tauriInvoke('list_local_backups_cmd', { dir: dir?.trim() || null })
    }
    return [...mockLocalBackups]
  },

  async saveLocalBackupToDir(dir?: string, includeWebdavPassword = false): Promise<LocalBackupEntry> {
    if (isTauriEnv()) {
      return tauriInvoke('save_local_backup_to_dir_cmd', {
        dir: dir?.trim() || null,
        includeWebdavPassword
      })
    }
    const name = `prismline-backup-${new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14)}.json`
    const entry: LocalBackupEntry = {
      fileName: name,
      path: `${dir || 'C:\\Users\\Demo\\AppData\\Local\\Prismline\\backups'}\\${name}`,
      sizeBytes: 14_820,
      modifiedAt: new Date().toISOString()
    }
    mockLocalBackups = [entry, ...mockLocalBackups]
    return entry
  },

  async deleteLocalBackup(dir: string | undefined, fileName: string): Promise<void> {
    if (isTauriEnv()) {
      return tauriInvoke('delete_local_backup_cmd', { dir: dir?.trim() || null, fileName })
    }
    mockLocalBackups = mockLocalBackups.filter((b) => b.fileName !== fileName)
  },

  async openLocalBackupDir(dir?: string): Promise<string> {
    if (isTauriEnv()) {
      return tauriInvoke('open_local_backup_dir_cmd', { dir: dir?.trim() || null })
    }
    return dir || 'C:\\Users\\Demo\\AppData\\Local\\Prismline\\backups'
  },

  async webdavListBackupEntries(useProxy?: boolean): Promise<WebDavBackupEntry[]> {
    if (isTauriEnv()) {
      return tauriInvoke('webdav_list_backup_entries_cmd', { useProxy: useProxy ?? false })
    }
    return [...mockWebDavEntries]
  },

  async runRouteTrace(target: string, maxHops = 20, viaProxy = false): Promise<RouteTraceReport> {
    if (isTauriEnv()) {
      return tauriInvoke('run_route_trace_cmd', { target, maxHops, viaProxy })
    }
    return {
      target,
      hops: [
        { hop: 1, ip: '192.168.1.1', rttsMs: [1, 1, 1], avgRttMs: 1, timeout: false, asn: '', org: 'LAN Gateway', location: '局域网', carrierTag: '' },
        { hop: 2, ip: '59.43.18.1', rttsMs: [28, 29, 30], avgRttMs: 29, timeout: false, asn: 'AS4809', org: 'China Telecom Next Generation Carrier Network', location: 'China · Shanghai', carrierTag: '电信 CN2 GIA/GT' },
        { hop: 3, ip: '1.1.1.1', rttsMs: [45, 46, 44], avgRttMs: 45, timeout: false, asn: 'AS13335', org: 'Cloudflare', location: 'Singapore', carrierTag: 'Cloudflare' }
      ],
      outboundSummary: '去程观测到线路：电信 CN2 GIA/GT → Cloudflare',
      returnRouteNote: '浏览器预览模式模拟路由；桌面实机执行真实 tracert 与 Geo/ASN 解析。',
      carrierChain: ['电信 CN2 GIA/GT', 'Cloudflare'],
      elapsedMs: 1240,
      checkedAtMs: Date.now()
    }
  },

  async runBandwidthSpeedtest(
    provider: string,
    customDownloadUrl?: string,
    customUploadUrl?: string,
    viaProxy = false,
    durationSecs = 6
  ): Promise<BandwidthSpeedtestReport> {
    if (isTauriEnv()) {
      return tauriInvoke('run_bandwidth_speedtest_cmd', {
        provider,
        customDownloadUrl: customDownloadUrl?.trim() || null,
        customUploadUrl: customUploadUrl?.trim() || null,
        viaProxy,
        durationSecs
      })
    }
    return {
      provider: provider === 'cloudflare_large' ? 'Cloudflare 大文件 (50MB)' : 'Cloudflare (25MB)',
      routeLabel: viaProxy ? `代理 :${mockSettings.mixedPort}` : '本机直连',
      downloadMbps: 186.4,
      peakDownloadMbps: 214.8,
      uploadMbps: 42.7,
      peakUploadMbps: 53.2,
      latencyMs: 38.4,
      jitterMs: 3.1,
      downloadBytes: 25_000_000,
      uploadBytes: 6_291_456,
      ticks: [
        { phase: 'download', elapsedMs: 300, downloadMbps: 112.2, uploadMbps: 0, bytesTransferred: 4_000_000 },
        { phase: 'download', elapsedMs: 900, downloadMbps: 214.8, uploadMbps: 0, bytesTransferred: 14_000_000 },
        { phase: 'download', elapsedMs: 1600, downloadMbps: 186.4, uploadMbps: 0, bytesTransferred: 25_000_000 },
        { phase: 'upload', elapsedMs: 2200, downloadMbps: 0, uploadMbps: 38.5, bytesTransferred: 2_097_152 },
        { phase: 'upload', elapsedMs: 2900, downloadMbps: 0, uploadMbps: 53.2, bytesTransferred: 6_291_456 }
      ],
      checkedAtMs: Date.now()
    }
  },

  async checkAllUpdates(useProxy?: boolean): Promise<UnifiedUpdateCheckResult> {
    if (isTauriEnv()) {
      return tauriInvoke('check_all_updates_cmd', { useProxy: useProxy ?? null })
    }
    return {
      app: {
        currentVersion: '0.9.0',
        latestVersion: '0.9.0',
        publishedAt: new Date().toISOString(),
        releaseUrl: 'https://github.com/shiranzby/Prismline/releases',
        hasUpdate: false,
        channel: 'stable'
      },
      mihomo: {
        currentVersion: 'v1.19.33',
        latestVersion: 'v1.19.33',
        publishedAt: new Date().toISOString(),
        releaseUrl: 'https://github.com/MetaCubeX/mihomo/releases',
        hasUpdate: false,
        channel: 'stable'
      },
      easytier: {
        hasUpdate: false,
        currentVersion: '2.6.4',
        latestVersion: '2.6.4',
        assetName: null,
        downloadUrl: null,
        assetSha256: null,
        releaseUrl: 'https://github.com/EasyTier/EasyTier/releases'
      },
      checkedAtMs: Date.now()
    }
  },

  async testGithubMirrors(): Promise<MirrorProbeResult[]> {
    if (isTauriEnv()) {
      return tauriInvoke('test_github_mirrors_cmd')
    }
    const list = mockSettings.githubMirrorPrefixes?.length
      ? mockSettings.githubMirrorPrefixes
      : ['https://ghfast.top/', 'https://gh-proxy.com/', 'https://mirror.ghproxy.com/', 'https://ghproxy.net/']
    return list.map((prefix, idx) => ({
      prefix,
      reachable: idx < 3,
      latencyMs: idx < 3 ? 115 + idx * 85 : null,
      statusCode: idx < 3 ? 200 : null,
      error: idx < 3 ? null : '请求超时'
    }))
  },

  async getLiveTrayMetrics(): Promise<LiveTrayMetrics> {
    if (isTauriEnv()) {
      return tauriInvoke('get_live_tray_metrics_cmd')
    }
    if (import.meta.env.VITE_DEMO_MODE === '1') {
      const proxyGroup = mockProxies.groups.find((g) => g.name === 'PROXY') ?? mockProxies.groups[0]
      const activeNode = proxyGroup?.now || 'DIRECT'
      const activeDelayMs = mockProxies.nodes[activeNode]?.delay ?? null
      const latest = mockTelemetryHistory[mockTelemetryHistory.length - 1]
      return {
        coreRunning: mockProxies.coreRunning,
        proxyMode: mockSettings.proxyMode,
        upBps: mockProxies.coreRunning ? (latest?.upBps ?? 0) : 0,
        downBps: mockProxies.coreRunning ? (latest?.downBps ?? 0) : 0,
        activeConnections: mockProxies.coreRunning ? mockConnections.length : 0,
        activeGroup: proxyGroup?.name || 'PROXY',
        activeNode,
        activeDelayMs,
        meshPeersOnline: mockEasytierRunningIds.size * 2 + 2,
        updatedAtMs: Date.now()
      }
    }
    return {
      coreRunning: mockProxies.coreRunning,
      proxyMode: mockSettings.proxyMode,
      upBps: 18_400,
      downBps: 245_000,
      activeConnections: 14,
      activeGroup: 'PROXY',
      activeNode: 'SG|SG-HY2 · 新加坡',
      activeDelayMs: 78,
      meshPeersOnline: 6,
      updatedAtMs: Date.now()
    }
  },

  async getPacScriptPreview(): Promise<import('../types/sparklex').PacScriptPreview> {
    if (isTauriEnv()) return tauriInvoke('get_pac_script_preview_cmd')
    const port = mockSettings.pacPort ?? 17899
    const bypass = mockSettings.pacCustomBypass ?? ['localhost', '127.0.0.1', '*.local', '*.lan']
    const mode = mockSettings.systemProxyEnabled
      ? (mockSettings.systemProxyMode === 'pac' ? 'pac' : 'manual')
      : 'off'
    const script = [
      '// Prismline Auto-Generated PAC Script',
      'function FindProxyForURL(url, host) {',
      `  var bypass = ${JSON.stringify(bypass)};`,
      '  if (isPlainHostName(host) || host === "localhost") return "DIRECT";',
      `  return ${JSON.stringify(`PROXY 127.0.0.1:${mockSettings.mixedPort}; DIRECT`)};`,
      '}'
    ].join('\n')
    return {
      pacUrl: `http://127.0.0.1:${port}/proxy.pac`,
      script,
      running: mode === 'pac' && mockProxies.coreRunning,
      mode
    }
  },

  async setFloatingWidgetVisible(visible: boolean): Promise<AppSettings> {
    if (isTauriEnv()) return tauriInvoke('set_floating_widget_visible_cmd', { visible })
    mockSettings = { ...mockSettings, floatingWidgetEnabled: visible }
    return structuredClone(mockSettings)
  },

  async saveFloatingWidgetPosition(x: number, y: number): Promise<void> {
    if (!Number.isFinite(x) || !Number.isFinite(y) || x <= -30000 || y <= -30000) return
    if (isTauriEnv()) return tauriInvoke('save_floating_widget_position_cmd', { x, y })
    mockSettings = {
      ...mockSettings,
      floatingWidgetX: Math.max(-16000, Math.min(16000, Math.round(x))),
      floatingWidgetY: Math.max(-16000, Math.min(16000, Math.round(y)))
    }
  },

  async showMainWindow(): Promise<void> {
    if (isTauriEnv()) return tauriInvoke('show_main_window_cmd')
  },

  async getServiceStatus(): Promise<ServiceStatusSnapshot> {
    if (isTauriEnv()) return tauriInvoke('get_service_status_cmd')
    return {
      installed: false,
      running: false,
      pipeReachable: false,
      protocolVersion: 1,
      servicePid: null,
      message: '尚未安装 PrismlineService（可选；默认零权限 RuleInject 无需服务）',
      canManage: true
    }
  },

  async installPrismlineService(): Promise<ServiceStatusSnapshot> {
    if (isTauriEnv()) return tauriInvoke('install_prismline_service_cmd')
    return {
      installed: true,
      running: true,
      pipeReachable: true,
      protocolVersion: 1,
      servicePid: 48210,
      message: 'PrismlineService 运行中且 Named Pipe 鉴权连通（浏览器预览模拟）',
      canManage: true
    }
  },

  async uninstallPrismlineService(): Promise<ServiceStatusSnapshot> {
    if (isTauriEnv()) return tauriInvoke('uninstall_prismline_service_cmd')
    return {
      installed: false,
      running: false,
      pipeReachable: false,
      protocolVersion: 1,
      servicePid: null,
      message: '已卸载 PrismlineService（浏览器预览模拟）',
      canManage: true
    }
  },

  async listOverrides(): Promise<OverrideStore> {
    if (isTauriEnv()) return tauriInvoke('list_overrides_cmd')
    return structuredClone(mockOverrides)
  },

  async getOverrideContent(id: string): Promise<string> {
    if (isTauriEnv()) return tauriInvoke('get_override_content_cmd', { id })
    return mockOverrideContents[id] ?? ''
  },

  async saveOverride(item: OverrideItem, content: string): Promise<OverrideStore> {
    if (isTauriEnv()) return tauriInvoke('save_override_cmd', { item, content })
    const cleanName = item.name.trim()
    if (!cleanName || Array.from(cleanName).length > 80) {
      throw new Error('覆写名称长度必须为 1–80 字符')
    }
    if (item.scope === 'profile' && !item.profileId) {
      throw new Error('单订阅作用域覆写必须指定 profileId')
    }
    const existingIdx = mockOverrides.items.findIndex((i) => i.id === item.id)
    if (existingIdx < 0 && mockOverrides.items.length >= 32) {
      throw new Error('配置覆写数量不能超过 32 条')
    }
    const nextItem: OverrideItem = {
      ...item,
      name: cleanName,
      profileId: item.scope === 'profile' ? item.profileId : null,
      updatedAt: new Date().toISOString(),
      lastError: null,
      order:
        item.order ||
        (existingIdx >= 0
          ? mockOverrides.items[existingIdx].order
          : mockOverrides.items.reduce((m, x) => Math.max(m, x.order), 0) + 1)
    }
    if (existingIdx >= 0) mockOverrides.items[existingIdx] = nextItem
    else mockOverrides.items.push(nextItem)
    mockOverrides.items.sort((a, b) => a.order - b.order)
    mockOverrideContents[item.id] = content
    return structuredClone(mockOverrides)
  },

  async toggleOverrideEnabled(id: string, enabled: boolean): Promise<OverrideStore> {
    if (isTauriEnv()) return tauriInvoke('toggle_override_enabled_cmd', { id, enabled })
    const target = mockOverrides.items.find((i) => i.id === id)
    if (!target) throw new Error(`未找到配置覆写: ${id}`)
    target.enabled = enabled
    target.updatedAt = new Date().toISOString()
    if (!enabled) target.lastError = null
    return structuredClone(mockOverrides)
  },

  async deleteOverride(id: string): Promise<OverrideStore> {
    if (isTauriEnv()) return tauriInvoke('delete_override_cmd', { id })
    mockOverrides.items = mockOverrides.items.filter((i) => i.id !== id)
    delete mockOverrideContents[id]
    for (const key of Object.keys(mockOverrideRendered)) {
      if (key.startsWith(`${id}--`)) delete mockOverrideRendered[key]
    }
    return structuredClone(mockOverrides)
  },

  async reorderOverrides(orderedIds: string[]): Promise<OverrideStore> {
    if (isTauriEnv()) return tauriInvoke('reorder_overrides_cmd', { orderedIds })
    let order = 1
    const placed = new Set<string>()
    for (const id of orderedIds) {
      const item = mockOverrides.items.find((x) => x.id === id)
      if (item) {
        item.order = order++
        placed.add(id)
      }
    }
    for (const item of mockOverrides.items) {
      if (!placed.has(item.id)) item.order = order++
    }
    mockOverrides.items.sort((a, b) => a.order - b.order)
    return structuredClone(mockOverrides)
  },

  async previewOverridesDiff(profileId?: string | null): Promise<OverrideDiffPreview> {
    if (isTauriEnv()) {
      return tauriInvoke('preview_overrides_diff_cmd', { profileId: profileId ?? null })
    }
    const matching = mockOverrides.items.filter(
      (i) => i.enabled && (i.scope === 'global' || (profileId && i.profileId === profileId))
    )
    return {
      beforeLines: 12,
      afterLines: 12 + matching.length * 2,
      diff:
        matching.length === 0
          ? '（无差异）'
          : matching
              .map((m) => `+    # [${m.kind.toUpperCase()}] ${m.name} (${m.scope})`)
              .join('\n'),
      truncated: false,
      appliedIds: matching.map((m) => m.id),
      skipped: []
    }
  },

  async saveOverrideRenderedYaml(
    overrideId: string,
    profileId: string,
    renderedYaml: string
  ): Promise<void> {
    if (isTauriEnv()) {
      return tauriInvoke('save_override_rendered_yaml_cmd', {
        overrideId,
        profileId,
        renderedYaml
      })
    }
    mockOverrideRendered[`${overrideId}--${profileId}`] = renderedYaml
  },

  async simulateRuleMatch(query: {
    host?: string | null
    ip?: string | null
    process?: string | null
    dstPort?: number | null
  }): Promise<RuleMatchResult> {
    if (isTauriEnv()) {
      return tauriInvoke('simulate_rule_match_cmd', {
        host: query.host ?? null,
        ip: query.ip ?? null,
        process: query.process ?? null,
        dstPort: query.dstPort ?? null
      })
    }
    if (query.host?.toLowerCase().includes('openai.com')) {
      return {
        matched: true,
        ruleIndex: 0,
        ruleLine: 'DOMAIN-SUFFIX,openai.com,PROXY',
        ruleType: 'DOMAIN-SUFFIX',
        payload: 'openai.com',
        target: 'PROXY',
        reason: `域名 ${query.host} 匹配后缀 .openai.com`,
        skippedDynamicRules: 0
      }
    }
    if (query.ip?.startsWith('192.168.')) {
      return {
        matched: true,
        ruleIndex: 1,
        ruleLine: 'IP-CIDR,192.168.0.0/16,DIRECT,no-resolve',
        ruleType: 'IP-CIDR',
        payload: '192.168.0.0/16',
        target: 'DIRECT',
        reason: `IP ${query.ip} 落入网段 192.168.0.0/16`,
        skippedDynamicRules: 0
      }
    }
    return {
      matched: true,
      ruleIndex: 9,
      ruleLine: 'MATCH,PROXY',
      ruleType: 'MATCH',
      payload: null,
      target: 'PROXY',
      reason: '命中兜底规则 MATCH',
      skippedDynamicRules: 1
    }
  },

  async queryMihomoDns(name: string, qtype: DnsQueryType): Promise<DnsQueryResponse> {
    if (isTauriEnv()) {
      return tauriInvoke('query_mihomo_dns_cmd', { name, qtype })
    }
    const clean = name.trim().toLowerCase()
    return {
      status: 0,
      question: clean,
      qtype,
      answers: [
        {
          name: `${clean}.`,
          rtype: qtype,
          ttl: 120,
          data: qtype === 'AAAA' ? '2001:db8::10' : qtype === 'TXT' ? '"v=spf1 -all"' : '192.0.2.10'
        }
      ],
      elapsedMs: 12
    }
  },

  async getUrlSchemeStatus(): Promise<UrlSchemeStatus> {
    if (isTauriEnv()) return tauriInvoke('get_url_scheme_status_cmd')
    return { ...mockUrlSchemeStatus }
  },

  async setUrlSchemeEnabled(enabled: boolean): Promise<UrlSchemeStatus> {
    if (isTauriEnv()) return tauriInvoke('set_url_scheme_enabled_cmd', { enabled })
    mockUrlSchemeStatus.prismlineRegistered = enabled
    mockUrlSchemeStatus.clashRegistered = enabled
    mockUrlSchemeStatus.mihomoRegistered = enabled
    mockUrlSchemeStatus.registeredExe = enabled ? `"${mockUrlSchemeStatus.currentExe}" "%1"` : null
    return { ...mockUrlSchemeStatus }
  },

  async downloadAndVerifyMihomo(params: {
    downloadUrl: string
    assetName: string
    expectedSha256?: string | null
    checksumUrl?: string | null
    useProxy: boolean
  }): Promise<string> {
    if (isTauriEnv()) {
      return tauriInvoke('download_and_verify_mihomo_cmd', {
        downloadUrl: params.downloadUrl,
        assetName: params.assetName,
        expectedSha256: params.expectedSha256 ?? null,
        checksumUrl: params.checksumUrl ?? null,
        useProxy: params.useProxy
      })
    }
    if (!params.downloadUrl.startsWith('https://')) {
      throw new Error('仅允许 HTTPS GitHub 地址下载内核')
    }
    return 'Mihomo Meta v1.19.35 (mock verified)'
  },

  async checkAppRelease(useProxy: boolean): Promise<CoreReleaseCheck> {
    if (isTauriEnv()) return tauriInvoke('check_app_release_cmd', { useProxy })
    return {
      currentVersion: '0.9.0',
      latestVersion: 'v0.9.0',
      publishedAt: '2027-01-02T00:00:00Z',
      releaseUrl: 'https://github.com/shiranzby/Prismline/releases',
      downloadUrl: null,
      assetName: null,
      assetSha256: null,
      checksumUrl: null,
      hasUpdate: false,
      channel: 'stable'
    }
  }
}

const mockUrlSchemeStatus: UrlSchemeStatus = {
  prismlineRegistered: false,
  clashRegistered: false,
  mihomoRegistered: false,
  registeredExe: null,
  currentExe: 'C:\\Users\\Demo\\AppData\\Local\\Programs\\Prismline\\Prismline.exe',
  portableMode: false,
  dataDir: 'C:\\Users\\Demo\\AppData\\Local\\Prismline',
  canManage: true
}

const mockOverrides: OverrideStore = { items: [] }
const mockOverrideContents: Record<string, string> = {}
const mockOverrideRendered: Record<string, string> = {}

const MOCK_SOCKS5_BIND_WARNING =
  '注意：easytier-core --socks5 <port> 仅接受纯端口号（不支持 ip:port），默认无鉴权监听全网卡 0.0.0.0:<port>；在公共或不可信局域网请通过 Windows 防火墙仅放行本机回环或受信任来源。'

function createDefaultMockEasytierProfile(
  overrides?: Partial<EasyTierNetworkProfile>
): EasyTierNetworkProfile {
  return {
    id: overrides?.id ?? 'default-mesh',
    instanceName: overrides?.instanceName ?? 'demo-mesh',
    hostname: overrides?.hostname ?? '',
    dhcp: overrides?.dhcp ?? true,
    ipv4: overrides?.ipv4 ?? '10.144.144.2',
    networkLength: overrides?.networkLength ?? 24,
    ipv6: overrides?.ipv6 ?? '',
    networkName: overrides?.networkName ?? 'prismline-home',
    networkSecret: overrides?.networkSecret ?? 'mock-secret-value',
    peers: overrides?.peers ?? ['tcp://public.easytier.top:11010'],
    listeners: overrides?.listeners ?? [
      'tcp://0.0.0.0:11010',
      'udp://0.0.0.0:11010',
      'wg://0.0.0.0:11011',
      'ws://0.0.0.0:11011/',
      'wss://0.0.0.0:11012/'
    ],
    mappedListeners: overrides?.mappedListeners ?? [],
    exitNodes: overrides?.exitNodes ?? [],
    routes: overrides?.routes ?? [],
    proxyNetworks: overrides?.proxyNetworks ?? [],
    portForwards: overrides?.portForwards ?? [],
    socks5Proxy: overrides?.socks5Proxy ?? '',
    rpcPortalPort: overrides?.rpcPortalPort ?? 0,
    tcpWhitelist: overrides?.tcpWhitelist ?? [],
    udpWhitelist: overrides?.udpWhitelist ?? [],
    stunServers: overrides?.stunServers ?? [],
    vpnPortal: overrides?.vpnPortal ?? {
      enabled: false,
      wireguardListen: '0.0.0.0:22022',
      wireguardPrivateKey: '',
      clients: []
    },
    acl: overrides?.acl ?? {
      enabled: false,
      groupDeclares: [],
      groupMembers: [],
      chains: []
    },
    flags: overrides?.flags ?? {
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
    rawTomlOverride: overrides?.rawTomlOverride ?? null
  }
}

function buildMockEasytierToml(profile: EasyTierNetworkProfile): string {
  const lines = [
    `instance_name = ${JSON.stringify(profile.instanceName || profile.networkName)}`,
    `instance_id = ${JSON.stringify(profile.id)}`,
    `dhcp = ${profile.dhcp}`,
    ...(profile.ipv4 ? [`ipv4 = ${JSON.stringify(`${profile.ipv4}/${profile.networkLength || 24}`)}`] : []),
    ...(profile.hostname ? [`hostname = ${JSON.stringify(profile.hostname)}`] : []),
    `listeners = ${JSON.stringify(profile.listeners)}`,
    '',
    '[network_identity]',
    `network_name = ${JSON.stringify(profile.networkName)}`,
    `network_secret = ${JSON.stringify(profile.networkSecret)}`,
    '',
    ...profile.peers.flatMap((uri) => ['[[peer]]', `uri = ${JSON.stringify(uri)}`, '']),
    ...profile.proxyNetworks.flatMap((pn) => [
      '[[proxy_network]]',
      `cidr = ${JSON.stringify(pn.cidr)}`,
      ...(pn.mappedCidr ? [`mapped_cidr = ${JSON.stringify(pn.mappedCidr)}`] : []),
      ''
    ]),
    ...profile.portForwards.flatMap((pf) => [
      '[[port_forward]]',
      `proto = ${JSON.stringify(pf.proto)}`,
      `bind_addr = ${JSON.stringify(pf.bindAddr)}`,
      `dst_addr = ${JSON.stringify(pf.dstAddr)}`,
      ''
    ]),
    '[flags]',
    `default_protocol = ${JSON.stringify(profile.flags.defaultProtocol)}`,
    `mtu = ${profile.flags.mtu}`,
    `enable_encryption = ${profile.flags.enableEncryption}`,
    `enable_ipv6 = ${profile.flags.enableIpv6}`,
    `latency_first = ${profile.flags.latencyFirst}`,
    `no_tun = ${profile.flags.noTun}`,
    `disable_p2p = ${profile.flags.disableP2p}`,
    `p2p_only = ${profile.flags.p2pOnly}`,
    `enable_kcp_proxy = ${profile.flags.enableKcpProxy}`,
    `enable_quic_proxy = ${profile.flags.enableQuicProxy}`,
    `data_compress_algo = ${JSON.stringify(profile.flags.dataCompressAlgo)}`
  ]
  return lines.join('\n')
}

function parseMockEasytierImport(
  text: string,
  format: 'toml' | 'cli',
  base?: EasyTierNetworkProfile
): EasyTierNetworkProfile {
  const next = structuredClone(base ?? createDefaultMockEasytierProfile())
  if (format === 'cli') {
    const tokens = text.trim().split(/\s+/).filter(Boolean)
    const peers: string[] = []
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i]
      if ((tok === '--network-name') && tokens[i + 1]) next.networkName = tokens[++i]
      else if ((tok === '--network-secret') && tokens[i + 1]) next.networkSecret = tokens[++i]
      else if ((tok === '-i' || tok === '--ipv4') && tokens[i + 1]) {
        const [ip, pfx] = tokens[++i].split('/')
        next.ipv4 = ip
        next.dhcp = false
        if (pfx && Number(pfx) >= 8 && Number(pfx) <= 32) next.networkLength = Number(pfx)
      } else if ((tok === '-p' || tok === '--peers') && tokens[i + 1]) {
        peers.push(tokens[++i])
      } else if (tok === '--latency-first') next.flags.latencyFirst = true
      else if (tok === '--enable-kcp-proxy') next.flags.enableKcpProxy = true
    }
    if (peers.length > 0) next.peers = peers
    return next
  }
  const nameMatch = text.match(/network_name\s*=\s*"([^"]*)"/)
  const secMatch = text.match(/network_secret\s*=\s*"([^"]*)"/)
  const ipMatch = text.match(/^\s*ipv4\s*=\s*"([^"]*)"/m)
  const dhcpMatch = text.match(/^\s*dhcp\s*=\s*(true|false)/m)
  const uriMatches = Array.from(text.matchAll(/uri\s*=\s*"([^"]+)"/g)).map((m) => m[1])
  if (nameMatch) next.networkName = nameMatch[1]
  if (secMatch) next.networkSecret = secMatch[1]
  if (ipMatch) {
    const [ip, pfx] = ipMatch[1].split('/')
    next.ipv4 = ip
    if (pfx && Number(pfx) >= 8 && Number(pfx) <= 32) next.networkLength = Number(pfx)
  }
  if (dhcpMatch) next.dhcp = dhcpMatch[1] === 'true'
  if (uriMatches.length > 0) next.peers = uriMatches
  return next
}

const mockEasytierRunningIds = new Set<string>(['default-mesh'])
let mockEasytierConfigServerRunning = false
let mockTailscaleOnline = true
let mockLatestAuditReport: SixLayerAuditReport | null = null

let mockOverlayMeshConfig: OverlayMeshConfig = {
  enabled: true,
  mode: 'external_coexist',
  virtualCidrs: [
    '100.64.0.0/10',
    '100.100.100.100/32',
    'fd7a:115c:a1e0::/48',
    '10.144.144.0/24',
    '10.126.126.0/24'
  ],
  meshDomains: ['+.ts.net', '+.et.net'],
  tailscaleDnsServer: '100.100.100.100',
  managedEasytierEnabled: false,
  easytierBinaryPath: '',
  easytierSocks5Port: 17902,
  easytierIpv4: '10.144.144.2',
  easytierNetworkName: 'prismline-home',
  easytierNetworkSecret: 'mock-secret-value',
  easytierPeers: ['tcp://public.easytier.top:11010'],
  easytierCoexistEnabled: true,
  tailscaleCoexistEnabled: true,
  easytierCidrs: ['10.144.144.0/24', '10.126.126.0/24'],
  easytierDomains: ['+.et.net'],
  tailscaleCidrs: ['100.64.0.0/10', '100.100.100.100/32', 'fd7a:115c:a1e0::/48'],
  tailscaleDomains: ['+.ts.net'],
  easytierRunMode: 'normal',
  easytierConfigServer: '',
  easytierConfigServerEnabled: false,
  easytierMachineId: 'demo-machine-0001',
  easytierLogLevel: 'info',
  easytierCliPath: '',
  easytierActiveNetworkId: 'default-mesh',
  easytierNetworks: [createDefaultMockEasytierProfile()]
}

function isMockTailscaleCidr(cidr: string): boolean {
  const [ipStr, pfxStr] = cidr.trim().split('/')
  const pfx = Number(pfxStr)
  if (!Number.isInteger(pfx)) return false
  if (ipStr.includes(':')) {
    return pfx >= 48 && ipStr.toLowerCase().startsWith('fd7a:115c:a1e0:')
  }
  const oct = ipStr.split('.').map(Number)
  return oct.length === 4 && pfx >= 10 && oct[0] === 100 && oct[1] >= 64 && oct[1] <= 127
}

function isValidMockStrictCidr(raw: string): boolean {
  const t = raw.trim()
  if (!t || /[,\r\n\0\s]/.test(t)) return false
  const parts = t.split('/')
  if (parts.length !== 2) return false
  const [ip, pfxStr] = parts
  const pfx = Number(pfxStr)
  if (!Number.isInteger(pfx)) return false
  if (ip.includes(':')) {
    if (pfx < 16 || pfx > 128) return false
    const low = ip.toLowerCase()
    if (low === '::1' || low === '::' || /^fe[89ab][0-9a-f]?:/.test(low) || low.startsWith('ff')) return false
    if ((low.match(/::/g) || []).length > 1 || /:::/.test(low)) return false
    return /^[0-9a-fA-F:]+$/.test(ip)
  }
  const segs = ip.split('.')
  if (segs.length !== 4 || segs.some((s) => !/^\d{1,3}$/.test(s))) return false
  const oct = segs.map(Number)
  if (oct.some((n) => n < 0 || n > 255)) return false
  if (pfx < 8 || pfx > 32) return false
  if (oct[0] === 0 || oct[0] === 127 || oct[0] >= 224 || (oct[0] === 169 && oct[1] === 254)) return false
  return true
}

function isValidMockMeshDomain(raw: string): boolean {
  const t = raw.trim().toLowerCase()
  if (!t || /[,\r\n\0\s]/.test(t)) return false
  const bare = t.startsWith('+.') ? t.slice(2) : t.startsWith('.') ? t.slice(1) : t
  if (!bare.includes('.') || bare.startsWith('.') || bare.endsWith('.')) return false
  return bare.split('.').every((lbl) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(lbl))
}

function mockDomainToSuffix(raw: string): string {
  const t = raw.trim().toLowerCase()
  return t.startsWith('+.') ? t.slice(2) : t.startsWith('.') ? t.slice(1) : t
}

function isAllowedMockOverlayPingHost(host: string, cfg: OverlayMeshConfig): boolean {
  const low = host.toLowerCase()
  if (low === '::1' || low === '::' || low.startsWith('fe80:') || low.startsWith('ff')) return false
  if (low.startsWith('fd7a:115c:a1e0:')) return true
  const oct = host.split('.').map((n) => (n === '' ? NaN : Number(n)))
  if (oct.length === 4 && oct.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    if (oct[0] === 0 || oct[0] === 127 || oct[0] >= 224 || (oct[0] === 169 && oct[1] === 254)) {
      return false
    }
    if (
      (oct[0] === 100 && oct[1] >= 64 && oct[1] <= 127) ||
      oct[0] === 10 ||
      (oct[0] === 172 && oct[1] >= 16 && oct[1] <= 31) ||
      (oct[0] === 192 && oct[1] === 168)
    ) {
      return true
    }
  }
  return cfg.virtualCidrs.some((c) => c.split('/')[0] === host)
}

function validateAndNormalizeMockOverlay(config: OverlayMeshConfig): OverlayMeshConfig {
  const mode = config.mode === 'single_tun_userspace' ? 'single_tun_userspace' : 'external_coexist'
  const port = Math.trunc(config.easytierSocks5Port)
  if (!Number.isFinite(port) || port < 1024 || port >= 65535) {
    throw new Error('EasyTier SOCKS5 监听端口必须位于 1024–65534 之间')
  }
  if (
    port === mockSettings.mixedPort ||
    port === mockSettings.controllerPort ||
    port === 7890 ||
    port === 7891 ||
    port === 7897 ||
    (mockProxyPool.enabled && mockProxyPool.entries.some((e) => e.enabled && e.port === port)) ||
    (mockLinkAggConfig.enabled && mockLinkAggConfig.listenPort === port)
  ) {
    throw new Error(`EasyTier SOCKS5 端口 ${port} 与现有代理或服务端口冲突`)
  }
  for (const cidr of config.virtualCidrs) {
    if (!isValidMockStrictCidr(cidr)) {
      throw new Error(`无效 CIDR 格式: ${cidr}`)
    }
  }
  for (const dom of config.meshDomains) {
    if (!isValidMockMeshDomain(dom)) {
      throw new Error(`组网域名格式非法: ${dom}`)
    }
  }
  const secret = config.easytierNetworkSecret.trim()
  // eslint-disable-next-line no-control-regex
  if (secret.startsWith('-') || /[\u0000-\u001f\u007f]/.test(secret)) {
    throw new Error("EasyTier 网络密钥包含非法字符或不能以 '-' 开头")
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(config.easytierBinaryPath)) {
    throw new Error('EasyTier 可执行文件路径包含非法控制字符')
  }
  const netName = config.easytierNetworkName.trim()
  if (netName.startsWith('-') || /[,\r\n\0\s]/.test(netName)) {
    throw new Error("EasyTier 网络名不能以 '-' 开头或包含空格/逗号/控制字符")
  }
  for (const peer of config.easytierPeers) {
    const p = peer.trim()
    if (!p) continue
    if (p.startsWith('-') || /[,\r\n\0\s]/.test(p) || !/^(tcp|udp|ws|wss|wg):\/\/.+/i.test(p)) {
      throw new Error(`EasyTier 对等节点仅支持 tcp/udp/ws/wss/wg 协议: ${p}`)
    }
  }
  return {
    ...config,
    mode,
    easytierSocks5Port: port,
    tailscaleDnsServer: config.tailscaleDnsServer.trim(),
    easytierBinaryPath: config.easytierBinaryPath.trim(),
    easytierIpv4: config.easytierIpv4.trim(),
    easytierNetworkName: netName,
    easytierNetworkSecret: secret,
    virtualCidrs: Array.from(new Set(config.virtualCidrs.map((c) => c.trim()).filter(Boolean))).slice(0, 32),
    meshDomains: Array.from(new Set(config.meshDomains.map((d) => d.trim().toLowerCase()).filter(Boolean))).slice(0, 32),
    easytierPeers: Array.from(new Set(config.easytierPeers.map((p) => p.trim()).filter(Boolean))).slice(0, 32)
  }
}

function buildMockOverlayCliPreview(cfg: OverlayMeshConfig): string {
  const parts = ['easytier-core', '--no-tun', '--socks5', String(cfg.easytierSocks5Port)]
  if (cfg.easytierIpv4.trim()) parts.push('-i', cfg.easytierIpv4.trim())
  if (cfg.easytierNetworkName.trim()) parts.push('--network-name', cfg.easytierNetworkName.trim())
  if (cfg.easytierNetworkSecret.trim()) parts.push('--network-secret', '***')
  for (const p of cfg.easytierPeers) {
    if (p.trim()) parts.push('-p', p.trim())
  }
  return parts.join(' ')
}

function mockEffectiveEasytierCidrs(cfg: OverlayMeshConfig): string[] {
  if (cfg.easytierCidrs && cfg.easytierCidrs.length > 0) return cfg.easytierCidrs
  return cfg.virtualCidrs.filter((c) => !isMockTailscaleCidr(c))
}

function mockEffectiveTailscaleCidrs(cfg: OverlayMeshConfig): string[] {
  if (cfg.tailscaleCidrs && cfg.tailscaleCidrs.length > 0) return cfg.tailscaleCidrs
  return cfg.virtualCidrs.filter((c) => isMockTailscaleCidr(c))
}

function mockEffectiveEasytierDomains(cfg: OverlayMeshConfig): string[] {
  if (cfg.easytierDomains && cfg.easytierDomains.length > 0) return cfg.easytierDomains
  return cfg.meshDomains.filter((d) => mockDomainToSuffix(d) === 'et.net' || mockDomainToSuffix(d).endsWith('.et.net'))
}

function mockEffectiveTailscaleDomains(cfg: OverlayMeshConfig): string[] {
  if (cfg.tailscaleDomains && cfg.tailscaleDomains.length > 0) return cfg.tailscaleDomains
  return cfg.meshDomains.filter((d) => {
    const suf = mockDomainToSuffix(d)
    return !(suf === 'et.net' || suf.endsWith('.et.net'))
  })
}

function buildMockEasytierRules(cfg: OverlayMeshConfig): string[] {
  const on = cfg.easytierCoexistEnabled ?? cfg.enabled
  if (!on) return []
  const rules: string[] = []
  const isModeA = cfg.mode === 'single_tun_userspace'
  const procs = isModeA ? ['easytier-core.exe'] : ['easytier-core.exe', 'easytier-gui.exe']
  for (const proc of procs) rules.push(`PROCESS-NAME,${proc},DIRECT`)
  const target = isModeA ? OVERLAY_OUTBOUND_NAME : 'DIRECT'
  for (const cidr of mockEffectiveEasytierCidrs(cfg)) {
    const kind = cidr.includes(':') ? 'IP-CIDR6' : 'IP-CIDR'
    rules.push(`${kind},${cidr},${target},no-resolve`)
  }
  for (const dom of mockEffectiveEasytierDomains(cfg)) {
    rules.push(`DOMAIN-SUFFIX,${mockDomainToSuffix(dom)},${target}`)
  }
  return rules
}

function buildMockTailscaleRules(cfg: OverlayMeshConfig): string[] {
  const on = cfg.tailscaleCoexistEnabled ?? cfg.enabled
  if (!on) return []
  const rules: string[] = []
  for (const proc of ['tailscaled.exe', 'tailscale-ipn.exe']) {
    rules.push(`PROCESS-NAME,${proc},DIRECT`)
  }
  for (const cidr of mockEffectiveTailscaleCidrs(cfg)) {
    const kind = cidr.includes(':') ? 'IP-CIDR6' : 'IP-CIDR'
    rules.push(`${kind},${cidr},DIRECT,no-resolve`)
  }
  for (const dom of mockEffectiveTailscaleDomains(cfg)) {
    rules.push(`DOMAIN-SUFFIX,${mockDomainToSuffix(dom)},DIRECT`)
  }
  return rules
}

function buildMockOverlayRules(cfg: OverlayMeshConfig): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const line of [...buildMockEasytierRules(cfg), ...buildMockTailscaleRules(cfg)]) {
    if (!seen.has(line)) {
      seen.add(line)
      out.push(line)
    }
  }
  return out
}

function buildMockOverlayMeshSnapshot(): OverlayMeshSnapshot {
  const managedRunning =
    (mockOverlayMeshConfig.easytierCoexistEnabled ?? mockOverlayMeshConfig.enabled) &&
    mockOverlayMeshConfig.mode === 'single_tun_userspace' &&
    mockOverlayMeshConfig.managedEasytierEnabled
  const networks = mockOverlayMeshConfig.easytierNetworks ?? [createDefaultMockEasytierProfile()]
  const easytierInstances: EasyTierInstanceRuntime[] = networks.map((net) => {
    const running = mockEasytierRunningIds.has(net.id)
    return {
      networkId: net.id,
      running,
      runMode: mockOverlayMeshConfig.easytierRunMode || 'normal',
      pid: running ? 28410 : null,
      rpcPort: running ? 15888 : null,
      upBps: running ? 1420 : 0,
      downBps: running ? 310 : 0,
      txTotalBytes: running ? 10_800_000 : 0,
      rxTotalBytes: running ? 369_000 : 0,
      nodeDetail: running
        ? {
            peerId: 'demo-local-peer',
            devName: 'et_mesh0',
            virtualIpv4: `${net.ipv4 || '10.144.144.2'}/${net.networkLength || 24}`,
            virtualIpv6: '',
            hostname: net.hostname || 'demo-workstation',
            version: '2.6.4',
            publicIpv4: '203.0.113.10',
            publicIpv6: '',
            localIpv4s: ['192.168.1.102'],
            localIpv6s: [],
            udpNatType: 'PortRestricted',
            tcpNatType: 'NoPat',
            listeners: net.listeners,
            proxyCidrs: net.proxyNetworks.map((p) => p.cidr)
          }
        : null,
      peers: running
        ? [
            {
              cidr: `${net.ipv4 || '10.144.144.2'}/${net.networkLength || 24}`,
              ipv4: net.ipv4 || '10.144.144.2',
              hostname: net.hostname || 'demo-workstation',
              cost: 'Local',
              tunnelProto: '-',
              latMs: '-',
              rxBytesText: '-',
              txBytesText: '-',
              rxBytes: 0,
              txBytes: 0,
              lossRate: '-',
              natType: 'PortRestricted',
              version: '2.6.4',
              peerId: 'demo-local-peer'
            },
            {
              cidr: '10.144.144.1/24',
              ipv4: '10.144.144.1',
              hostname: 'demo-relay-01',
              cost: 'p2p',
              tunnelProto: 'tcp,ws,udp',
              latMs: '24ms',
              rxBytesText: '360.3 KiB',
              txBytesText: '10.3 MiB',
              rxBytes: 368_947,
              txBytes: 10_800_332,
              lossRate: '0%',
              natType: 'NoPat',
              version: '2.6.4',
              peerId: 'demo-peer-1'
            },
            {
              cidr: '10.144.144.3/24',
              ipv4: '10.144.144.3',
              hostname: 'demo-nas-01',
              cost: 'p2p',
              tunnelProto: 'tcp6',
              latMs: '18ms',
              rxBytesText: '1.1 MiB',
              txBytesText: '23.3 MiB',
              rxBytes: 1_153_433,
              txBytes: 24_431_820,
              lossRate: '0%',
              natType: 'Symmetric',
              version: '2.6.4',
              peerId: 'demo-peer-2'
            }
          ]
        : [],
      events: running
        ? [
            '[info] EasyTier core initialized (demo-mesh)',
            '[info] Listener active: tcp://0.0.0.0:11010, udp://0.0.0.0:11010',
            '[info] Connected to peer demo-relay-01 (p2p, 24ms)'
          ]
        : [],
      lastError: null
    }
  })
  const tailscalePeers = [
    {
      id: 'ts-node-1',
      hostname: 'home-nas.ts.net',
      virtualIp: '100.88.12.5',
      provider: 'tailscale',
      online: mockTailscaleOnline,
      relayOrDirect: '直连 P2P',
      lastPingMs: null
    },
    {
      id: 'ts-node-2',
      hostname: 'sg-vps.ts.net',
      virtualIp: '100.96.44.18',
      provider: 'tailscale',
      online: mockTailscaleOnline,
      relayOrDirect: 'DERP sin',
      lastPingMs: null
    }
  ]
  const tailscaleSelf: TailscaleSelfInfo = {
    hostname: 'demo-workstation',
    dnsName: 'demo-workstation.example.ts.net.',
    tailscaleIps: ['100.88.12.1', 'fd7a:115c:a1e0::1'],
    online: mockTailscaleOnline,
    magicDnsSuffix: 'example.ts.net',
    backendState: mockTailscaleOnline ? 'Running' : 'Stopped',
    version: '1.80.0',
    exitNodeStatus: null
  }
  return {
    config: structuredClone(mockOverlayMeshConfig),
    detectedEasytierNics: ['et_mesh0'],
    detectedTailscaleNics: ['Tailscale'],
    externalEasytierRunning: true,
    externalTailscaleRunning: mockTailscaleOnline,
    detectedEasytierBin: 'C:\\Program Files\\EasyTier\\easytier-core.exe',
    detectedEasytierCliBin: 'C:\\Program Files\\EasyTier\\easytier-cli.exe',
    detectedTailscaleBin: 'C:\\Program Files\\Tailscale\\tailscale.exe',
    easytierVersion: '2.6.4',
    managedEasytierRunning: managedRunning,
    managedEasytierPid: managedRunning ? 24180 : null,
    easytierInstances,
    easytierConfigServerRunning: mockEasytierConfigServerRunning,
    easytierConfigServerPid: mockEasytierConfigServerRunning ? 29110 : null,
    easytierConfigServerRpcPort: mockEasytierConfigServerRunning ? 15889 : null,
    easytierConfigServerRuntime: null,
    tailscaleSelf,
    tailscalePeers,
    cliPreview: buildMockOverlayCliPreview(mockOverlayMeshConfig),
    socks5BindWarning: MOCK_SOCKS5_BIND_WARNING,
    windowsNetworkProfile: 'private',
    firewallLoopbackCommand: [
      'netsh advfirewall firewall delete rule name="Prismline EasyTier SOCKS5 Block Non-Loopback"',
      `netsh advfirewall firewall add rule name="Prismline EasyTier SOCKS5 Block Non-Loopback" dir=in action=block protocol=TCP localport=${mockOverlayMeshConfig.easytierSocks5Port} remoteip=0.0.0.0-126.255.255.255,128.0.0.0-255.255.255.255`,
      `netsh advfirewall firewall add rule name="Prismline EasyTier SOCKS5 Block Non-Loopback" dir=in action=block protocol=TCP localport=${mockOverlayMeshConfig.easytierSocks5Port} remoteip=::,::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff`,
      `netsh advfirewall firewall add rule name="Prismline EasyTier SOCKS5 Block Non-Loopback" dir=in action=block protocol=UDP localport=${mockOverlayMeshConfig.easytierSocks5Port} remoteip=0.0.0.0-126.255.255.255,128.0.0.0-255.255.255.255`,
      `netsh advfirewall firewall add rule name="Prismline EasyTier SOCKS5 Block Non-Loopback" dir=in action=block protocol=UDP localport=${mockOverlayMeshConfig.easytierSocks5Port} remoteip=::,::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff`
    ].join('\n'),
    peers: [
      ...tailscalePeers,
      {
        id: 'et-nic-et_mesh0',
        hostname: 'EasyTier 适配器 (et_mesh0)',
        virtualIp: mockOverlayMeshConfig.easytierIpv4.split('/')[0] || '10.144.144.2',
        provider: 'easytier',
        online: true,
        relayOrDirect: '外部网卡共存',
        lastPingMs: null
      }
    ],
    injectedRulesPreview: buildMockOverlayRules(mockOverlayMeshConfig),
    easytierInjectedRulesPreview: buildMockEasytierRules(mockOverlayMeshConfig),
    tailscaleInjectedRulesPreview: buildMockTailscaleRules(mockOverlayMeshConfig),
    virtualNicStatus: {
      easytierWintunPresent: true,
      easytierWintunPath: 'C:\\Program Files\\EasyTier\\wintun.dll',
      easytierPacketDllPresent: true,
      easytierAdapterCount: 1,
      easytierDriverReady: true,
      tailscaleInstalled: true,
      tailscaleBinPath: 'C:\\Program Files\\Tailscale\\tailscale.exe',
      tailscaleServiceRunning: mockTailscaleOnline,
      tailscaleAdapterCount: 1,
      tailscaleDriverReady: true,
      processElevated: true,
      prismlineServiceRunning: false
    },
    lastError: null
  }
}

let mockNicMetrics: NicMetricsSnapshot = {
  elevated: true,
  serviceAvailable: false,
  items: [
    {
      ifIndex: 12,
      alias: '以太网',
      description: 'Realtek Gaming GbE Family Controller',
      isPhysical: true,
      connected: true,
      ipv4: '192.0.2.15',
      ipv6: null,
      linkSpeedMbps: 1000,
      hasIpv4: true,
      ipv4Metric: 25,
      ipv4Automatic: true,
      hasIpv6: true,
      ipv6Metric: 25,
      ipv6Automatic: true
    },
    {
      ifIndex: 7,
      alias: 'WLAN',
      description: 'Intel(R) Wi-Fi 6 AX201',
      isPhysical: true,
      connected: true,
      ipv4: '198.51.100.42',
      ipv6: null,
      linkSpeedMbps: 1201,
      hasIpv4: true,
      ipv4Metric: 35,
      ipv4Automatic: true,
      hasIpv6: true,
      ipv6Metric: 35,
      ipv6Automatic: true
    },
    {
      ifIndex: 21,
      alias: 'et_mesh0',
      description: 'Wintun Userspace Tunnel',
      isPhysical: false,
      connected: true,
      ipv4: '10.144.144.2',
      ipv6: null,
      linkSpeedMbps: 100000,
      hasIpv4: true,
      ipv4Metric: 5,
      ipv4Automatic: false,
      hasIpv6: true,
      ipv6Metric: 5,
      ipv6Automatic: false
    }
  ]
}

let mockLinkAggConfig: LinkAggregationConfig = {
  enabled: false,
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
    {
      id: 'wlan_main',
      label: 'WLAN 主网卡',
      nicAlias: 'WLAN',
      ifIndex: 11,
      mode: 'direct',
      proxyName: '',
      weight: 10,
      maxActiveFlows: 0,
      role: 'primary',
      enabled: true
    },
    {
      id: 'eth_aux',
      label: '以太网辅助链路',
      nicAlias: '以太网',
      ifIndex: 7,
      mode: 'direct',
      proxyName: '',
      weight: 10,
      maxActiveFlows: 0,
      role: 'primary',
      enabled: true
    }
  ]
}

function buildMockLinkAggSnapshot(): LinkAggregationSnapshot {
  const availableNics = [
    {
      ifIndex: 11,
      alias: 'WLAN',
      isPhysical: true,
      connected: true,
      upBps: 184_000,
      downBps: 2_640_000,
      rxBytes: 12_400_000,
      txBytes: 3_100_000,
      ipv4: '192.168.1.102',
      ipv6: null,
      linkSpeedMbps: 1200,
      history: [],
      minuteHistory: []
    },
    {
      ifIndex: 7,
      alias: '以太网',
      isPhysical: true,
      connected: true,
      upBps: 92_000,
      downBps: 1_920_000,
      rxBytes: 9_800_000,
      txBytes: 2_200_000,
      ipv4: '192.168.2.102',
      ipv6: null,
      linkSpeedMbps: 1000,
      history: [],
      minuteHistory: []
    }
  ]
  const legs = mockLinkAggConfig.legs.map((l, idx) => ({
    ...l,
    resolvedIfIndex: l.ifIndex,
    connected: l.mode === 'proxy' ? Boolean(l.proxyName) : availableNics.some((n) => n.ifIndex === l.ifIndex || n.alias === l.nicAlias),
    ipv4: l.mode === 'direct' ? `192.168.${idx + 1}.102` : null,
    ipv6: null,
    linkSpeedMbps: l.mode === 'direct' ? (idx === 0 ? 1200 : 1000) : null,
    upBps: mockLinkAggConfig.enabled && l.enabled ? 120_000 + idx * 45_000 : 0,
    downBps: mockLinkAggConfig.enabled && l.enabled ? 1_850_000 + idx * 320_000 : 0,
    totalTxBytes: 1_240_000 + idx * 420_000,
    totalRxBytes: 14_600_000 + idx * 2_800_000,
    activeFlows: mockLinkAggConfig.enabled && l.enabled ? 2 + idx : 0,
    transferringFlows: mockLinkAggConfig.enabled && l.enabled ? 1 + idx : 0,
    heavyFlows: mockLinkAggConfig.enabled && l.enabled && idx === 0 ? 1 : 0,
    ewmaRttMs: mockLinkAggConfig.enabled && l.enabled ? 24 + idx * 9 : null,
    consecutiveFailures: 0,
    quarantinedUntilMs: 0,
    assignedStreams: mockLinkAggConfig.enabled && l.enabled ? 4 : 0,
    effectiveUpstreamPort: l.mode === 'proxy' && mockLinkAggConfig.enabled ? 18200 + idx : null
  }))
  return {
    config: structuredClone(mockLinkAggConfig),
    running: mockLinkAggConfig.enabled && legs.some((l) => l.enabled),
    activeListenPort: mockLinkAggConfig.enabled ? mockLinkAggConfig.listenPort : null,
    outboundProxyName: MUX_OUTBOUND_NAME,
    totalActiveFlows: legs.reduce((a, b) => a + b.activeFlows, 0),
    totalHeavyFlows: legs.reduce((a, b) => a + b.heavyFlows, 0),
    legs,
    availableNics,
    lastError: null
  }
}

let mockNodeMonitor: NodeMonitorSnapshot = {
  config: {
    targets: [],
    policy: {
      enabled: false,
      intervalSecs: 60,
      sampleCount: 3,
      bandwidthTestUrl: 'https://speed.cloudflare.com/__down?bytes=4194304',
      bandwidthMaxBytes: 4 * 1024 * 1024,
      autoSwitchEnabled: false,
      targetGroup: null,
      failStreakThreshold: 2,
      scoreMargin: 12,
      cooldownSecs: 60
    }
  },
  states: [],
  switchLogs: [],
  lastAutoSwitchMs: null,
  updatedAtMs: 0
}

let mockCustomAppIconDataUrl: string | null = null
let mockLocalBackups: LocalBackupEntry[] = [
  {
    fileName: 'prismline-backup-20261224-100000.json',
    path: 'C:\\Users\\Demo\\AppData\\Local\\Prismline\\backups\\prismline-backup-20261224-100000.json',
    sizeBytes: 18_240,
    modifiedAt: new Date(Date.now() - 3600_000).toISOString()
  }
]
const mockWebDavEntries: WebDavBackupEntry[] = [
  {
    fileName: 'prismline-backup-20261224-093000.json',
    sizeBytes: 19_420,
    modifiedAt: new Date(Date.now() - 7200_000).toISOString()
  }
]

let mockWindowMaximized = false

let mockProxyPool: ProxyPoolConfig = {
  enabled: false,
  startPort: 20101,
  listenHost: '127.0.0.1',
  protocol: 'mixed',
  authUser: '',
  authPass: '',
  maxRiskScore: 65,
  autoDisableHighRisk: false,
  entries: []
}

let mockCustomNodes: CustomProxyNodeView[] = []

const mockAppProxySyncState: {
  autoSyncOnPortChange: boolean
  managedApps: Record<string, boolean>
  disabledEntryIds: Set<string>
  entries: Array<{
    id: string
    appId: string
    label: string
    displayPath: string
    format: string
    detectedPort: number | null
    isCustomExternal?: boolean
  }>
} = {
  autoSyncOnPortChange: true,
  managedApps: { antigravity: false, t3code: false, codex: false, opencode: false, gemini: false },
  disabledEntryIds: new Set<string>(),
  entries: [
    {
      id: 'antigravity-powertools',
      appId: 'antigravity',
      label: 'AGY Powertools settings.json',
      displayPath: '%USERPROFILE%\\.gemini\\antigravity\\plugin_data\\agy-powertools\\settings.json',
      format: 'json',
      detectedPort: 17890
    },
    {
      id: 't3code-toolkit-json',
      appId: 't3code',
      label: 'Toolkit t3code-proxy.json',
      displayPath: '%LOCALAPPDATA%\\AntigravityToolkit\\t3code-proxy.json',
      format: 'json',
      detectedPort: 17890
    },
    {
      id: 'codex-env',
      appId: 'codex',
      label: '.codex\\.env',
      displayPath: '%USERPROFILE%\\.codex\\.env',
      format: 'env',
      detectedPort: 17890
    },
    {
      id: 'opencode-service',
      appId: 'opencode',
      label: 'OpenCode service.json',
      displayPath: '%USERPROFILE%\\.config\\opencode\\service.json',
      format: 'json',
      detectedPort: 17890
    },
    {
      id: 'gemini-toolkit-json',
      appId: 'gemini',
      label: 'Toolkit gemini-proxy.json',
      displayPath: '%LOCALAPPDATA%\\AntigravityToolkit\\gemini-proxy.json',
      format: 'json',
      detectedPort: null,
      isCustomExternal: true
    }
  ]
}

function buildMockAppProxySyncSnapshot(): AppProxySyncSnapshot {
  const targetPort = mockSettings.mixedPort
  const defs: Array<{
    appId: string
    appLabel: string
    match: string[]
    isCustom?: boolean
    customEntryId?: string
  }> = [
    { appId: 'antigravity', appLabel: 'Antigravity', match: ['antigravity.exe', 'agy.exe'] },
    { appId: 't3code', appLabel: 'T3 Code', match: ['t3 code.exe', 't3code.exe', 't3.exe'] },
    { appId: 'codex', appLabel: 'Codex', match: ['codex.exe'] },
    { appId: 'opencode', appLabel: 'OpenCode', match: ['opencode.exe'] },
    { appId: 'gemini', appLabel: 'Gemini', match: ['gemini.exe'] }
  ]
  for (const e of mockAppProxySyncState.entries) {
    if (e.appId.startsWith('custom-') && !defs.some((d) => d.appId === e.appId)) {
      defs.push({
        appId: e.appId,
        appLabel: e.label,
        match: [],
        isCustom: true,
        customEntryId: e.id.replace(/^custom-/, '')
      })
    }
  }
  const apps = defs.map((def) => {
    const appManaged = Boolean(mockAppProxySyncState.managedApps[def.appId])
    const entries = mockAppProxySyncState.entries
      .filter((e) => e.appId === def.appId)
      .map((e) => {
        const entryManaged = appManaged && !mockAppProxySyncState.disabledEntryIds.has(e.id)
        let state: AppProxySyncSnapshot['apps'][number]['entries'][number]['state'] = 'synced'
        if (e.isCustomExternal) state = 'custom_external'
        else if (e.detectedPort !== targetPort) state = 'drifted'
        else if (!entryManaged) state = 'unmanaged'
        return {
          id: e.id,
          appId: e.appId,
          label: e.label,
          displayPath: e.displayPath,
          format: e.format,
          exists: true,
          managed: entryManaged,
          state,
          detectedPort: e.detectedPort,
          targetPort,
          lastBackupPath: null,
          lastError: null
        }
      })
    const matched = mockAppRules.filter(
      (r) =>
        r.enabled &&
        def.match.includes((r.exePath?.split(/[\\/]/).pop() || r.matchValue).toLowerCase())
    )
    const verifiedHits = matched.reduce((acc, r) => acc + r.verifiedHits, 0)
    const proxySyncState: AppProxySyncSnapshot['apps'][number]['proxySyncState'] = entries.some(
      (e) => e.state === 'drifted'
    )
      ? 'drifted'
      : !appManaged && entries.some((e) => e.state !== 'custom_external')
        ? 'unmanaged'
        : entries.some((e) => e.state === 'custom_external') &&
            !entries.some((e) => e.state === 'synced')
          ? 'custom_external'
          : entries.some((e) => e.state === 'synced')
            ? 'synced'
            : 'missing'
    return {
      appId: def.appId,
      appLabel: def.appLabel,
      managed: appManaged,
      ruleConfigured: matched.length > 0,
      matchedRuleIds: matched.map((r) => r.id),
      isCustom: def.isCustom,
      customEntryId: def.customEntryId,
      proxySyncState,
      trafficHit: verifiedHits > 0,
      verifiedHits,
      activeConnections: 0,
      processStatus: {
        state: 'not_running' as const,
        pids: [],
        stalePorts: [],
        detail: '进程未运行'
      },
      entries
    }
  })
  const drifted = apps.filter((a) => a.proxySyncState === 'drifted').map((a) => a.appLabel)
  return {
    effectivePort: targetPort,
    autoSyncOnPortChange: mockAppProxySyncState.autoSyncOnPortChange,
    startupDriftDetected: drifted.length > 0,
    startupDriftSummary:
      drifted.length > 0
        ? `启动检测：${drifted.join('、')} 的代理配置端口与当前内核端口 :${targetPort} 不一致`
        : null,
    apps,
    lastError: null
  }
}

export function resetMockAppProxySyncForTests(): void {
  mockAppProxySyncState.autoSyncOnPortChange = true
  mockAppProxySyncState.managedApps = {
    antigravity: false,
    t3code: false,
    codex: false,
    opencode: false,
    gemini: false
  }
  mockAppProxySyncState.disabledEntryIds = new Set<string>()
  for (const e of mockAppProxySyncState.entries) {
    e.detectedPort = e.isCustomExternal ? null : 17890
  }
}

export function resetMockTrafficStatsForTests(): void {
  mockTrafficCleared = false
  mockCoreLogsCleared = false
  mockAppLogsCleared = false
}

// Populate rich sanitized demo fixtures strictly in GitHub Pages interactive demo builds.
if (import.meta.env.VITE_DEMO_MODE === '1' && !isTauriEnv()) {
  const seed = buildDemoSeed(mockSettings, createDefaultMockEasytierProfile)
  mockSettings = seed.settingsPatch as AppSettings
  mockCoreStartedAtMs = seed.coreStartedAtMs
  mockCoreVersion = 'v1.19.35'
  mockUploadTotal = seed.uploadTotal
  mockDownloadTotal = seed.downloadTotal
  mockProfiles = seed.profiles
  mockProxies = seed.proxies
  mockChains = seed.chains
  mockAppRules = seed.appRules
  mockUserRules = seed.userRules
  mockConnections = seed.connections
  mockTelemetryHistory.splice(0, mockTelemetryHistory.length, ...seed.telemetryHistory)
  Object.assign(mockNodeIppureCache, seed.nodeIppure)
  mockOverlayMeshConfig = seed.overlayMeshConfig
  mockEasytierRunningIds.clear()
  for (const id of seed.easytierRunningIds) mockEasytierRunningIds.add(id)
  mockLinkAggConfig = seed.linkAggConfig
  mockProxyPool = seed.proxyPool
  mockNodeMonitor = seed.nodeMonitor
  mockLatestAuditReport = seed.latestAuditReport
}
