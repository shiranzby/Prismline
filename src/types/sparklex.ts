export type UiMode = 'simple' | 'advanced'
export type EngineMode = 'ruleInject' | 'winDivert' | 'onDemandTun'
export type SkinName = 'sparkle' | 'salt' | 'linear' | 'bento' | 'radar' | 'stripe'
export type FontPreference =
  | 'auto'
  | 'builtinHarmony'
  | 'systemPingFang'
  | 'customImported'
  | 'systemYaHei'
  | 'systemCustom'

export interface FontSettings {
  preference: FontPreference
  customFontId: string | null
  systemFontFamily?: string | null
  fontSize: number
  fontWeight: number
  clearTypeSharp: boolean
}

export interface WebDavConfig {
  url: string
  username: string
  password: string
  backupPath: string
}

function parseIpv6Hextets(raw: string): number[] | null {
  const host = raw.trim().toLowerCase()
  if (!host.includes(':') || host.includes('%')) return null
  const halves = host.split('::')
  if (halves.length > 2) return null
  const expandSide = (side: string): number[] | null => {
    if (!side) return []
    const parts = side.split(':')
    const out: number[] = []
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i]
      if (part.includes('.')) {
        if (i !== parts.length - 1) return null
        const octets = part.split('.').map((o) => Number(o))
        if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
          return null
        }
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3])
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(part)) return null
        out.push(parseInt(part, 16))
      }
    }
    return out
  }
  const left = expandSide(halves[0])
  if (!left) return null
  if (halves.length === 1) return left.length === 8 ? left : null
  const right = expandSide(halves[1])
  if (!right || left.length + right.length >= 8) return null
  return [...left, ...new Array<number>(8 - left.length - right.length).fill(0), ...right]
}

export function isSafePublicHttpUrl(raw: string): string | null {
  const candidate = raw.trim()
  if (!candidate || candidate.length > 512) return null
  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
  if (parsed.username || parsed.password) return null
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '')
  if (!host) return null
  if (
    host === 'localhost' ||
    host === 'local' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost')
  ) {
    return null
  }
  // IPv4 literal checks (matches net_probes::is_public_unicast_ip)
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (v4) {
    const a = Number(v4[1])
    const b = Number(v4[2])
    const c = Number(v4[3])
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224
    ) {
      return null
    }
    return parsed.toString()
  }
  // IPv6 literal checks (expanded to 8 16-bit hextets; matches Rust is_public_unicast_ip)
  if (host.includes(':')) {
    const h = parseIpv6Hextets(host)
    if (!h) return null
    const allZeroPrefix = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0
    if (allZeroPrefix && (h[5] === 0 || h[5] === 0xffff)) return null // ::, ::1, ::/96 IPv4-compat, ::ffff:/96 IPv4-mapped
    if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) return null // NAT64 64:ff9b::/96
    if ((h[0] & 0xfe00) === 0xfc00) return null // ULA fc00::/7
    if ((h[0] & 0xffc0) === 0xfe80) return null // link-local fe80::/10
    if ((h[0] & 0xffc0) === 0xfec0) return null // site-local fec0::/10
    if ((h[0] & 0xff00) === 0xff00) return null // multicast ff00::/8
    if (h[0] === 0x2001 && h[1] === 0x0db8) return null // doc 2001:db8::/32
  }
  return parsed.toString()
}

export interface CustomServiceProbe {
  id: string
  name: string
  url: string
  iconUrl?: string | null
  category?: string | null
}

export interface BuiltinServiceProbeDef {
  id: string
  label: string
  toolboxLabel: string
  url: string
  category: 'ai' | 'dev' | 'infra' | 'media'
}

export const BUILTIN_SERVICE_PROBES: ReadonlyArray<BuiltinServiceProbeDef> = [
  { id: 'chatgpt', label: 'ChatGPT', toolboxLabel: 'OpenAI API', url: 'https://api.openai.com', category: 'ai' },
  { id: 'claude', label: 'Claude', toolboxLabel: 'Claude', url: 'https://claude.ai/cdn-cgi/trace', category: 'ai' },
  { id: 'gemini', label: 'Gemini', toolboxLabel: 'Gemini', url: 'https://gemini.google.com/', category: 'ai' },
  { id: 'cursor', label: 'Cursor', toolboxLabel: 'Cursor', url: 'https://cursor.com/', category: 'ai' },
  { id: 'grok', label: 'Grok', toolboxLabel: 'Grok', url: 'https://grok.com/', category: 'ai' },
  { id: 'github', label: 'GitHub', toolboxLabel: 'GitHub API', url: 'https://api.github.com', category: 'dev' },
  { id: 'google', label: 'Google', toolboxLabel: 'Google Generate 204', url: 'https://www.gstatic.com/generate_204', category: 'infra' },
  { id: 'cloudflare', label: 'Cloudflare', toolboxLabel: 'Cloudflare Trace', url: 'https://www.cloudflare.com/cdn-cgi/trace', category: 'infra' },
  { id: 'youtube', label: 'YouTube', toolboxLabel: 'YouTube', url: 'https://www.youtube.com/generate_204', category: 'media' },
  { id: 'netflix', label: 'Netflix', toolboxLabel: 'Netflix', url: 'https://www.netflix.com/title/81280792', category: 'media' },
  { id: 'disney', label: 'Disney+', toolboxLabel: 'Disney+', url: 'https://www.disneyplus.com/', category: 'media' },
  { id: 'tiktok', label: 'TikTok', toolboxLabel: 'TikTok', url: 'https://www.tiktok.com/', category: 'media' },
  { id: 'spotify', label: 'Spotify', toolboxLabel: 'Spotify', url: 'https://open.spotify.com/', category: 'media' },
  { id: 'baidu', label: 'Baidu', toolboxLabel: 'Baidu (直连参考)', url: 'https://www.baidu.com/favicon.ico', category: 'infra' }
]

export const DEFAULT_DASHBOARD_PROBE_IDS: string[] = ['chatgpt', 'claude', 'gemini']
export const DEFAULT_TOOLBOX_PROBE_IDS: string[] = [
  'baidu',
  'google',
  'gemini',
  'claude',
  'cursor',
  'github',
  'chatgpt',
  'cloudflare'
]

export const PROXY_NODE_ABOVE_PURITY_IDS = [
  'title',
  'delay',
  'protocol',
  'risk',
  'location',
  'ip',
  'asn',
  'tags'
] as const

export type ProxyNodeAbovePurityId = (typeof PROXY_NODE_ABOVE_PURITY_IDS)[number]

export interface ProxyNodeCardLayout {
  left: ProxyNodeAbovePurityId[]
  right: ProxyNodeAbovePurityId[]
  hidden: ProxyNodeAbovePurityId[]
  showPurity: boolean
}

export const DEFAULT_PROXY_NODE_CARD_LAYOUT: ProxyNodeCardLayout = {
  left: ['title', 'protocol', 'location', 'ip', 'asn'],
  right: ['delay', 'risk', 'tags'],
  hidden: [],
  showPurity: true
}

const KNOWN_ABOVE_PURITY_SET = new Set<string>(PROXY_NODE_ABOVE_PURITY_IDS)

export function normalizeProxyNodeCardLayout(
  raw?: Partial<ProxyNodeCardLayout> | null
): ProxyNodeCardLayout {
  const seen = new Set<string>()
  const pick = (list: unknown): ProxyNodeAbovePurityId[] => {
    if (!Array.isArray(list)) return []
    const out: ProxyNodeAbovePurityId[] = []
    for (const item of list) {
      if (typeof item === 'string' && KNOWN_ABOVE_PURITY_SET.has(item) && !seen.has(item)) {
        seen.add(item)
        out.push(item as ProxyNodeAbovePurityId)
      }
    }
    return out
  }
  const hasExplicit =
    raw &&
    (Array.isArray(raw.left) || Array.isArray(raw.right) || Array.isArray(raw.hidden))
  const left = hasExplicit ? pick(raw?.left) : pick(DEFAULT_PROXY_NODE_CARD_LAYOUT.left)
  const right = hasExplicit ? pick(raw?.right) : pick(DEFAULT_PROXY_NODE_CARD_LAYOUT.right)
  const hidden = hasExplicit ? pick(raw?.hidden) : []
  for (const id of DEFAULT_PROXY_NODE_CARD_LAYOUT.left) {
    if (!seen.has(id)) {
      seen.add(id)
      left.push(id)
    }
  }
  for (const id of DEFAULT_PROXY_NODE_CARD_LAYOUT.right) {
    if (!seen.has(id)) {
      seen.add(id)
      right.push(id)
    }
  }
  return {
    left,
    right,
    hidden,
    showPurity: typeof raw?.showPurity === 'boolean' ? raw.showPurity : true
  }
}

export const PROXY_NODE_FIELD_IDS = [
  'protocol',
  'delay',
  'ip',
  'asn',
  'risk',
  'tags',
  'purity'
] as const

export type ProxyNodeFieldId = (typeof PROXY_NODE_FIELD_IDS)[number]

const KNOWN_PROXY_NODE_FIELD_SET = new Set<string>([
  ...PROXY_NODE_FIELD_IDS,
  'title',
  'location'
])

export interface ModuleToggleItem {
  id: string
  visible: boolean
  span?: 1 | 2
}

export interface FloatingWidgetConfig {
  mode: 'compact' | 'full'
  compactFields: string[]
  fullFields: string[]
  bgOpacity: number
  blurPx: number
  borderRadius: number
  themeMode: 'auto' | 'light' | 'dark'
  scale: number
  showGraph: boolean
  locked: boolean
}

export interface TrayCustomization {
  leftClickAction: 'show_window' | 'toggle_floating' | 'cycle_sysproxy' | 'cycle_mode'
  showModeItems: boolean
  showProfileSubmenu: boolean
  showGroupSubmenu: boolean
  showOverlayItem: boolean
  showFloatingItem: boolean
  showLinkAggItem?: boolean
  showProxyPoolItem?: boolean
  showOpenDirItem?: boolean
  proxyGroupsMode?: 'inline' | 'nested'
  tooltipFields: string[]
  statusTrayEnabled: boolean
  statusTrayMode: 'speed' | 'delay' | 'connections' | 'speed_delay'
  statusTrayRefreshMs: number
}

export const DEFAULT_SIDEBAR_STATUS_FIELDS: ModuleToggleItem[] = [
  { id: 'sys_proxy', visible: true },
  { id: 'dns_mode', visible: true },
  { id: 'active_group', visible: false },
  { id: 'active_node', visible: true },
  { id: 'active_delay', visible: false },
  { id: 'mesh_status', visible: false },
  { id: 'live_speed', visible: true },
  { id: 'session_traffic', visible: false },
  { id: 'connections', visible: false }
]

export const DEFAULT_TRAFFIC_TABLE_COLUMNS: ModuleToggleItem[] = [
  { id: 'download', visible: true },
  { id: 'upload', visible: true },
  { id: 'total', visible: true },
  { id: 'connections', visible: true },
  { id: 'avg_speed', visible: true },
  { id: 'share_ratio', visible: true },
  { id: 'meta', visible: true }
]

export const DEFAULT_FLOATING_WIDGET_CONFIG: FloatingWidgetConfig = {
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
}

export const DEFAULT_TRAY_CONFIG: TrayCustomization = {
  leftClickAction: 'show_window',
  showModeItems: true,
  showProfileSubmenu: true,
  showGroupSubmenu: true,
  showOverlayItem: true,
  showFloatingItem: true,
  showLinkAggItem: true,
  showProxyPoolItem: true,
  showOpenDirItem: true,
  proxyGroupsMode: 'inline',
  tooltipFields: ['status', 'speed', 'node', 'delay', 'connections'],
  statusTrayEnabled: false,
  statusTrayMode: 'speed',
  statusTrayRefreshMs: 1500
}

export const DEFAULT_GITHUB_MIRROR_PREFIXES = [
  'https://ghfast.top/',
  'https://gh-proxy.com/',
  'https://mirror.ghproxy.com/',
  'https://ghproxy.net/'
]

export interface AdvancedCustomization {
  accentColor: string
  sidebarStyle: 'solid' | 'soft'
  sidebarWidth: number
  navOrder: NavPage[]
  hiddenNavItems: NavPage[]
  showSidebarStatusCard: boolean
  dashboardWidgets: string[]
  dashboardSubfields: string[]
  dashboardQuickGroup: string
  profileCardFields: string[]
  trafficWidgets: string[]
  toolboxWidgets: string[]
  layoutSchemaVersion?: number
  telemetryIntervalMs: number
  proxyColumns: number
  proxySortMode: 'default' | 'delay' | 'name'
  proxyCardDensity: 'compact' | 'standard' | 'comfortable'
  proxyNodeFields: string[]
  proxyNodeLayout: ProxyNodeCardLayout
  autoProbeOnHover: boolean
  autoCloseConnectionsOnSwitch: boolean
  delayTestTimeoutMs: number
  delayTestConcurrency: number
  connectionHeaderMetrics: string[]
  connectionVisibleFields: string[]
  connectionLayout: 'card' | 'table'
  logVisibleFields?: string[]
  allowLan: boolean
  ipv6: boolean
  logLevel: 'silent' | 'error' | 'warning' | 'info' | 'debug'
  findProcessMode: 'always' | 'strict' | 'off'
  unifiedDelay: boolean
  tcpConcurrent: boolean
  snifferEnabled: boolean
  tunStack: 'system' | 'gvisor' | 'mixed'
  tunMtu: number
  tunStrictRoute: boolean
  customCss: string
  uiScalePct: number
  fontScalePct: number
  pageTitleFontSizePx: number
  cardTitleFontSizePx: number
  sidebarFontSizePx: number
  rowFontSizePx: number
  badgeFontSizePx: number
  proxyGroupOrder: string[]
  hiddenProxyGroups: string[]
  hiddenProxyNodes: Record<string, string[]>
  wallpaperMode: 'none' | 'preset' | 'custom'
  wallpaperPreset: 'aurora' | 'mist' | 'sunset' | 'grid' | 'prism'
  wallpaperDataPath: string | null
  wallpaperOpacityPct: number
  wallpaperBlurPx: number
  cardOpacityPct: number
  cardBlurPx: number
  shellOpacityPct: number
  dashboardProbeIds: string[]
  toolboxProbeIds: string[]
  customServiceProbes: CustomServiceProbe[]
  onboardingDismissed?: boolean
  privilegePromptDismissed?: boolean
  geodataMode?: boolean
  geodataLoader?: 'standard' | 'memconservative'
  geoAutoUpdate?: boolean
  geoUpdateIntervalHours?: number
  geoxGeoipUrl?: string
  geoxGeositeUrl?: string
  geoxMmdbUrl?: string
  geoxAsnUrl?: string
  pageSections?: Record<string, ModuleToggleItem[]>
  sidebarStatusFields?: ModuleToggleItem[]
  trafficTableColumns?: ModuleToggleItem[]
}

export const DEFAULT_ADVANCED_CUSTOMIZATION: AdvancedCustomization = {
  accentColor: '#006FEE',
  sidebarStyle: 'solid',
  sidebarWidth: 228,
  navOrder: [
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
  ],
  hiddenNavItems: [],
  showSidebarStatusCard: true,
  dashboardWidgets: [
    'route_entry',
    'core_guard',
    'live_status',
    'egress_ai',
    'proxy_quick_switch',
    'quick_metrics'
  ],
  dashboardSubfields: [
    'route_mode',
    'route_group_node',
    'route_profile',
    'route_mixed_port',
    'guard_engine',
    'guard_ipv6',
    'guard_dns',
    'egress_ip_geo',
    'egress_risk_tags',
    'egress_purity_map',
    'egress_ai_badges'
  ],
  dashboardQuickGroup: '',
  profileCardFields: [
    'name',
    'updateBtn',
    'deleteBtn',
    'moreMenu',
    'trafficText',
    'updatedAt',
    'progressBar'
  ],
  trafficWidgets: ['summary_cards', 'trend_chart', 'breakdown_table'],
  toolboxWidgets: [
    'env_audit',
    'nic_metric',
    'exit_matrix',
    'dns_latency',
    'deep_probes',
    'route_trace',
    'bandwidth_speedtest',
    'terminal_proxy',
    'kernel_maintenance'
  ],
  layoutSchemaVersion: 7,
  pageSections: {},
  sidebarStatusFields: DEFAULT_SIDEBAR_STATUS_FIELDS.map((x) => ({ ...x })),
  trafficTableColumns: DEFAULT_TRAFFIC_TABLE_COLUMNS.map((x) => ({ ...x })),
  telemetryIntervalMs: 1000,
  proxyColumns: 0,
  proxySortMode: 'default',
  proxyCardDensity: 'standard',
  proxyNodeFields: [...PROXY_NODE_FIELD_IDS],
  proxyNodeLayout: {
    left: [...DEFAULT_PROXY_NODE_CARD_LAYOUT.left],
    right: [...DEFAULT_PROXY_NODE_CARD_LAYOUT.right],
    hidden: [],
    showPurity: true
  },
  autoProbeOnHover: true,
  autoCloseConnectionsOnSwitch: false,
  delayTestTimeoutMs: 5000,
  delayTestConcurrency: 8,
  connectionHeaderMetrics: ['relay', 'nat', 'jobs', 'proxied', 'blocked', 'active', 'speed', 'total'],
  connectionVisibleFields: [
    'icon',
    'source',
    'destination',
    'interface',
    'protocol',
    'chain',
    'speed',
    'traffic',
    'duration',
    'dns',
    'sni',
    'process',
    'rule'
  ],
  connectionLayout: 'card',
  logVisibleFields: [
    'time',
    'source',
    'level',
    'protocol',
    'src',
    'arrow',
    'dst',
    'rule',
    'group',
    'node'
  ],
  allowLan: false,
  ipv6: false,
  logLevel: 'info',
  findProcessMode: 'always',
  unifiedDelay: true,
  tcpConcurrent: true,
  snifferEnabled: true,
  tunStack: 'mixed',
  tunMtu: 1500,
  tunStrictRoute: true,
  customCss: '',
  uiScalePct: 100,
  fontScalePct: 100,
  pageTitleFontSizePx: 16,
  cardTitleFontSizePx: 15,
  sidebarFontSizePx: 13,
  rowFontSizePx: 13,
  badgeFontSizePx: 11,
  proxyGroupOrder: [],
  hiddenProxyGroups: [],
  hiddenProxyNodes: {},
  wallpaperMode: 'none',
  wallpaperPreset: 'aurora',
  wallpaperDataPath: null,
  wallpaperOpacityPct: 18,
  wallpaperBlurPx: 12,
  cardOpacityPct: 100,
  cardBlurPx: 0,
  shellOpacityPct: 92,
  dashboardProbeIds: [...DEFAULT_DASHBOARD_PROBE_IDS],
  toolboxProbeIds: [...DEFAULT_TOOLBOX_PROBE_IDS],
  customServiceProbes: [],
  onboardingDismissed: false,
  privilegePromptDismissed: false,
  geodataMode: false,
  geodataLoader: 'standard',
  geoAutoUpdate: false,
  geoUpdateIntervalHours: 24,
  geoxGeoipUrl: '',
  geoxGeositeUrl: '',
  geoxMmdbUrl: '',
  geoxAsnUrl: ''
}

function dedupStrings(list: unknown, fallback: string[]): string[] {
  if (!Array.isArray(list)) return [...fallback]
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of list) {
    if (typeof item === 'string' && !seen.has(item)) {
      seen.add(item)
      out.push(item)
    }
  }
  return out
}

export function normalizeAdvancedCustomization(
  raw?: Partial<AdvancedCustomization> | null
): AdvancedCustomization {
  const merged = { ...DEFAULT_ADVANCED_CUSTOMIZATION, ...(raw ?? {}) }
  const known = new Set<NavPage>(DEFAULT_ADVANCED_CUSTOMIZATION.navOrder)
  const rawNavOrder = Array.isArray(merged.navOrder)
    ? merged.navOrder
    : DEFAULT_ADVANCED_CUSTOMIZATION.navOrder
  const navOrder: NavPage[] = []
  for (const id of rawNavOrder) {
    if (typeof id === 'string' && known.has(id as NavPage) && !navOrder.includes(id as NavPage)) {
      navOrder.push(id as NavPage)
    }
  }
  if (!navOrder.includes('chains')) {
    const proxiesIdx = navOrder.indexOf('proxies')
    if (proxiesIdx >= 0) {
      navOrder.splice(proxiesIdx + 1, 0, 'chains')
    }
  }
  if (!navOrder.includes('proxy_pool')) {
    const chainsIdx = navOrder.indexOf('chains')
    if (chainsIdx >= 0) {
      navOrder.splice(chainsIdx + 1, 0, 'proxy_pool')
    } else {
      navOrder.push('proxy_pool')
    }
  }
  if (!navOrder.includes('node_monitor')) {
    const proxiesIdx = navOrder.indexOf('proxies')
    if (proxiesIdx >= 0) {
      navOrder.splice(proxiesIdx + 1, 0, 'node_monitor')
    } else {
      navOrder.push('node_monitor')
    }
  }
  if (!navOrder.includes('link_aggregation')) {
    const poolIdx = navOrder.indexOf('proxy_pool')
    if (poolIdx >= 0) {
      navOrder.splice(poolIdx + 1, 0, 'link_aggregation')
    } else {
      navOrder.push('link_aggregation')
    }
  }
  if (!navOrder.includes('overlay_mesh')) {
    const linkAggIdx = navOrder.indexOf('link_aggregation')
    if (linkAggIdx >= 0) {
      navOrder.splice(linkAggIdx + 1, 0, 'overlay_mesh')
    } else {
      navOrder.push('overlay_mesh')
    }
  }
  if (!navOrder.includes('resources')) {
    const rulesIdx = navOrder.indexOf('rules')
    if (rulesIdx >= 0) {
      navOrder.splice(rulesIdx + 1, 0, 'resources')
    } else {
      navOrder.push('resources')
    }
  }
  for (const id of DEFAULT_ADVANCED_CUSTOMIZATION.navOrder) {
    if (!navOrder.includes(id)) navOrder.push(id)
  }

  const schemaVersion =
    typeof raw?.layoutSchemaVersion === 'number' && Number.isFinite(raw.layoutSchemaVersion)
      ? raw.layoutSchemaVersion
      : 0
  const rawDashWidgets = dedupStrings(
    merged.dashboardWidgets,
    DEFAULT_ADVANCED_CUSTOMIZATION.dashboardWidgets
  )
  if (schemaVersion < 1 && !rawDashWidgets.includes('proxy_quick_switch')) {
    const metricsIdx = rawDashWidgets.indexOf('quick_metrics')
    if (metricsIdx >= 0) {
      rawDashWidgets.splice(metricsIdx, 0, 'proxy_quick_switch')
    } else {
      rawDashWidgets.push('proxy_quick_switch')
    }
  }

  const hiddenNavItems = dedupStrings(merged.hiddenNavItems, []).filter(
    (x): x is NavPage => known.has(x as NavPage) && x !== 'settings'
  )

  const validDashSubfields = new Set(DEFAULT_ADVANCED_CUSTOMIZATION.dashboardSubfields)
  const normalizedDashSubfields = dedupStrings(
    merged.dashboardSubfields,
    DEFAULT_ADVANCED_CUSTOMIZATION.dashboardSubfields
  ).filter((id) => validDashSubfields.has(id))
  if (schemaVersion < 2 && !normalizedDashSubfields.includes('egress_purity_map')) {
    const aiIdx = normalizedDashSubfields.indexOf('egress_ai_badges')
    if (aiIdx >= 0) {
      normalizedDashSubfields.splice(aiIdx, 0, 'egress_purity_map')
    } else {
      normalizedDashSubfields.push('egress_purity_map')
    }
  }
  const clampScale = (v: unknown) => {
    const n = Number(v)
    if (!Number.isFinite(n) || n <= 0) return 100
    return Math.min(135, Math.max(85, Math.round(n)))
  }
  const clampFontSize = (v: unknown, min: number, max: number, fallback: number) => {
    const n = Number(v)
    if (!Number.isFinite(n) || n <= 0) return fallback
    return Math.min(max, Math.max(min, Math.round(n)))
  }

  const rawToolboxWidgets = dedupStrings(
    merged.toolboxWidgets,
    DEFAULT_ADVANCED_CUSTOMIZATION.toolboxWidgets
  )
  const migratedToolboxWidgets: string[] = []
  for (const w of rawToolboxWidgets) {
    if (w === 'terminal_kernel') {
      if (!migratedToolboxWidgets.includes('terminal_proxy')) {
        migratedToolboxWidgets.push('terminal_proxy')
      }
      if (!migratedToolboxWidgets.includes('kernel_maintenance')) {
        migratedToolboxWidgets.push('kernel_maintenance')
      }
    } else if (!migratedToolboxWidgets.includes(w)) {
      migratedToolboxWidgets.push(w)
    }
  }
  if ((Number(raw?.layoutSchemaVersion) || 0) < 5 && !migratedToolboxWidgets.includes('nic_metric')) {
    const idx = migratedToolboxWidgets.indexOf('env_audit')
    if (idx >= 0) {
      migratedToolboxWidgets.splice(idx + 1, 0, 'nic_metric')
    } else {
      migratedToolboxWidgets.push('nic_metric')
    }
  }
  if ((Number(raw?.layoutSchemaVersion) || 0) < 6) {
    for (const w of ['route_trace', 'bandwidth_speedtest']) {
      if (!migratedToolboxWidgets.includes(w)) {
        migratedToolboxWidgets.push(w)
      }
    }
  }

  const hiddenProxyNodes: Record<string, string[]> = {}
  if (merged.hiddenProxyNodes && typeof merged.hiddenProxyNodes === 'object') {
    for (const [k, v] of Object.entries(merged.hiddenProxyNodes)) {
      const cleanKey = k.trim()
      if (!cleanKey) continue
      const cleanList = dedupStrings(v, [])
      if (cleanList.length > 0) hiddenProxyNodes[cleanKey] = cleanList
    }
  }

  const clamp0To100 = (v: unknown, fallback: number): number => {
    if (typeof v === 'number') {
      return Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v))) : fallback
    }
    if (typeof v === 'string') {
      const trimmed = v.trim()
      if (!trimmed) return fallback
      const n = Number(trimmed)
      return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : fallback
    }
    return fallback
  }

  return {
    ...merged,
    accentColor: /^#[0-9a-fA-F]{6}$/.test(merged.accentColor) ? merged.accentColor : '#006FEE',
    sidebarStyle: merged.sidebarStyle === 'soft' ? 'soft' : 'solid',
    sidebarWidth: Math.min(320, Math.max(180, Number(merged.sidebarWidth) || 228)),
    tunMtu: Math.min(65535, Math.max(576, Number(merged.tunMtu) || 1500)),
    navOrder,
    hiddenNavItems,
    dashboardWidgets: rawDashWidgets,
    dashboardSubfields: normalizedDashSubfields,
    logVisibleFields: dedupStrings(
      merged.logVisibleFields,
      DEFAULT_ADVANCED_CUSTOMIZATION.logVisibleFields ?? []
    ),
    dashboardQuickGroup:
      typeof merged.dashboardQuickGroup === 'string' ? merged.dashboardQuickGroup.trim() : '',
    profileCardFields: dedupStrings(
      merged.profileCardFields,
      DEFAULT_ADVANCED_CUSTOMIZATION.profileCardFields
    ),
    trafficWidgets: dedupStrings(
      merged.trafficWidgets,
      DEFAULT_ADVANCED_CUSTOMIZATION.trafficWidgets
    ),
    toolboxWidgets: migratedToolboxWidgets,
    proxyNodeFields: dedupStrings(
      merged.proxyNodeFields,
      DEFAULT_ADVANCED_CUSTOMIZATION.proxyNodeFields
    ).filter((x) => KNOWN_PROXY_NODE_FIELD_SET.has(x)),
    proxyNodeLayout: (() => {
      if (raw?.proxyNodeLayout) {
        return normalizeProxyNodeCardLayout(raw.proxyNodeLayout)
      }
      if (Array.isArray(raw?.proxyNodeFields)) {
        const legacySet = new Set(
          raw.proxyNodeFields.filter((x): x is string => typeof x === 'string')
        )
        const legacyAbove = ['protocol', 'delay', 'ip', 'asn', 'risk', 'tags'] as const
        const hidden = legacyAbove.filter((id) => !legacySet.has(id))
        const left = DEFAULT_PROXY_NODE_CARD_LAYOUT.left.filter(
          (id) => !hidden.includes(id as (typeof legacyAbove)[number])
        )
        const right = DEFAULT_PROXY_NODE_CARD_LAYOUT.right.filter(
          (id) => !hidden.includes(id as (typeof legacyAbove)[number])
        )
        return normalizeProxyNodeCardLayout({
          left,
          right,
          hidden,
          showPurity: legacySet.has('purity')
        })
      }
      return normalizeProxyNodeCardLayout(undefined)
    })(),
    autoProbeOnHover:
      typeof raw?.autoProbeOnHover === 'boolean' ? raw.autoProbeOnHover : true,
    layoutSchemaVersion: Math.max(7, schemaVersion),
    pageSections: (() => {
      const out: Record<string, ModuleToggleItem[]> = {}
      if (raw?.pageSections && typeof raw.pageSections === 'object') {
        for (const [k, list] of Object.entries(raw.pageSections)) {
          if (!Array.isArray(list)) continue
          const seen = new Set<string>()
          out[k] = list
            .filter((it): it is ModuleToggleItem => Boolean(it && typeof it.id === 'string' && it.id.trim()))
            .filter((it) => {
              if (seen.has(it.id)) return false
              seen.add(it.id)
              return true
            })
            .map((it) => ({
              id: it.id,
              visible: it.visible !== false,
              ...(it.span === 1 || it.span === 2 ? { span: it.span } : {})
            }))
        }
      }
      return out
    })(),
    sidebarStatusFields: (() => {
      const src = Array.isArray(raw?.sidebarStatusFields) ? raw.sidebarStatusFields : []
      const validIds = new Set(DEFAULT_SIDEBAR_STATUS_FIELDS.map((d) => d.id))
      const seen = new Set<string>()
      const out: ModuleToggleItem[] = []
      for (const it of src) {
        if (it && typeof it.id === 'string' && validIds.has(it.id) && !seen.has(it.id)) {
          seen.add(it.id)
          out.push({ id: it.id, visible: Boolean(it.visible) })
        }
      }
      for (const def of DEFAULT_SIDEBAR_STATUS_FIELDS) {
        if (!seen.has(def.id)) out.push({ ...def })
      }
      return out
    })(),
    trafficTableColumns: (() => {
      const src = Array.isArray(raw?.trafficTableColumns) ? raw.trafficTableColumns : []
      const validIds = new Set(DEFAULT_TRAFFIC_TABLE_COLUMNS.map((d) => d.id))
      const seen = new Set<string>()
      const out: ModuleToggleItem[] = []
      for (const it of src) {
        if (it && typeof it.id === 'string' && validIds.has(it.id) && !seen.has(it.id)) {
          seen.add(it.id)
          out.push({ id: it.id, visible: it.visible !== false })
        }
      }
      for (const def of DEFAULT_TRAFFIC_TABLE_COLUMNS) {
        if (!seen.has(def.id)) out.push({ ...def })
      }
      return out
    })(),
    uiScalePct: clampScale(merged.uiScalePct),
    fontScalePct: clampScale(merged.fontScalePct),
    ...(() => {
      const pt = clampFontSize(merged.pageTitleFontSizePx, 14, 24, 16)
      const ct = clampFontSize(merged.cardTitleFontSizePx, 13, 22, 15)
      const sb = clampFontSize(merged.sidebarFontSizePx, 11, 18, 13)
      const rw = clampFontSize(merged.rowFontSizePx, 11, 18, 13)
      const bg = clampFontSize(merged.badgeFontSizePx, 10, 15, 11)
      if (schemaVersion < 7 && pt === 17 && ct === 16 && sb === 13 && rw === 14 && bg === 12) {
        return {
          pageTitleFontSizePx: 16,
          cardTitleFontSizePx: 15,
          sidebarFontSizePx: 13,
          rowFontSizePx: 13,
          badgeFontSizePx: 11
        }
      }
      return {
        pageTitleFontSizePx: pt,
        cardTitleFontSizePx: ct,
        sidebarFontSizePx: sb,
        rowFontSizePx: rw,
        badgeFontSizePx: bg
      }
    })(),
    proxyGroupOrder: dedupStrings(merged.proxyGroupOrder, []),
    hiddenProxyGroups: dedupStrings(merged.hiddenProxyGroups, []),
    hiddenProxyNodes,
    wallpaperMode:
      merged.wallpaperMode === 'preset' || merged.wallpaperMode === 'custom'
        ? merged.wallpaperMode
        : 'none',
    wallpaperPreset:
      merged.wallpaperPreset === 'mist' ||
      merged.wallpaperPreset === 'sunset' ||
      merged.wallpaperPreset === 'grid' ||
      merged.wallpaperPreset === 'prism'
        ? merged.wallpaperPreset
        : 'aurora',
    wallpaperDataPath:
      typeof merged.wallpaperDataPath === 'string' && merged.wallpaperDataPath.trim()
        ? merged.wallpaperDataPath
        : null,
    wallpaperOpacityPct: clamp0To100(merged.wallpaperOpacityPct, 18),
    wallpaperBlurPx: clamp0To100(merged.wallpaperBlurPx, 12),
    cardOpacityPct: clamp0To100(merged.cardOpacityPct, 100),
    cardBlurPx: clamp0To100(merged.cardBlurPx, 0),
    shellOpacityPct: clamp0To100(merged.shellOpacityPct, 92),
    dashboardProbeIds: dedupStrings(
      merged.dashboardProbeIds,
      DEFAULT_DASHBOARD_PROBE_IDS
    ).filter((id) => id.trim().length > 0 && id.length <= 80),
    toolboxProbeIds: dedupStrings(
      merged.toolboxProbeIds,
      DEFAULT_TOOLBOX_PROBE_IDS
    ).filter((id) => id.trim().length > 0 && id.length <= 80),
    customServiceProbes: Array.isArray(merged.customServiceProbes)
      ? (() => {
          const out: CustomServiceProbe[] = []
          const seen = new Set<string>()
          for (const rawItem of merged.customServiceProbes) {
            if (!rawItem || typeof rawItem !== 'object') continue
            const id = typeof rawItem.id === 'string' ? rawItem.id.trim() : ''
            const name = typeof rawItem.name === 'string' ? rawItem.name.trim() : ''
            const url = typeof rawItem.url === 'string' ? rawItem.url.trim() : ''
            const validUrl = isSafePublicHttpUrl(url)
            if (!id || !name || !validUrl || seen.has(id)) continue
            seen.add(id)
            const ic =
              typeof rawItem.iconUrl === 'string' ? isSafePublicHttpUrl(rawItem.iconUrl) : null
            out.push({
              id,
              name,
              url: validUrl,
              iconUrl: ic,
              category: typeof rawItem.category === 'string' ? rawItem.category.trim() : null
            })
            if (out.length >= 40) break
          }
          return out
        })()
      : [],
    onboardingDismissed: Boolean(merged.onboardingDismissed),
    privilegePromptDismissed: Boolean(merged.privilegePromptDismissed),
    geodataMode: Boolean(merged.geodataMode),
    geodataLoader:
      merged.geodataLoader === 'memconservative' ? 'memconservative' : 'standard',
    geoAutoUpdate: Boolean(merged.geoAutoUpdate),
    geoUpdateIntervalHours: (() => {
      const n = Number(merged.geoUpdateIntervalHours)
      if (!Number.isFinite(n) || n <= 0) return 24
      return Math.min(720, Math.max(1, Math.round(n)))
    })(),
    geoxGeoipUrl: typeof merged.geoxGeoipUrl === 'string' ? merged.geoxGeoipUrl.trim() : '',
    geoxGeositeUrl: typeof merged.geoxGeositeUrl === 'string' ? merged.geoxGeositeUrl.trim() : '',
    geoxMmdbUrl: typeof merged.geoxMmdbUrl === 'string' ? merged.geoxMmdbUrl.trim() : '',
    geoxAsnUrl: typeof merged.geoxAsnUrl === 'string' ? merged.geoxAsnUrl.trim() : ''
  }
}

export type SystemProxyMode = 'off' | 'manual' | 'pac'

export interface PacScriptPreview {
  pacUrl: string
  script: string
  running: boolean
  mode: SystemProxyMode
}

export interface HotkeyConfig {
  toggleWindow: string
  cycleSysproxy: string
  toggleTun: string
  cycleProxyMode: string
}

export interface AppSettings {
  uiMode: UiMode
  skin: SkinName
  brandName: string
  brandSubtitle: string
  mixedPort: number
  controllerPort: number
  controllerSecret: string
  proxyMode: 'rule' | 'global' | 'direct'
  dnsEnhancedMode: 'redir-host' | 'fake-ip'
  dnsOverrideProtection: boolean
  customNameservers: string[]
  engineMode: EngineMode
  systemProxyEnabled: boolean
  systemProxyMode?: SystemProxyMode
  pacPort?: number
  pacCustomBypass?: string[]
  tunEnabled: boolean
  mihomoPath: string | null
  font: FontSettings
  webdav: WebDavConfig
  delayTestUrl: string
  advanced?: AdvancedCustomization
  appSplitEnabled?: boolean
  appSplitMode?: 'auto' | 'whitelist' | 'blacklist'
  appDefaultProxyGroup?: string
  appDefaultProxyTarget?: RouteTarget | null
  appTunIntegration?: boolean
  directBypassLanTargets?: string[]
  directBypassExcludeGateway?: boolean
  launchAtLogin?: boolean
  launchAtLoginElevated?: boolean
  silentAutostart?: boolean
  startMinimized?: boolean
  closeToTray?: boolean
  autoStartCore?: boolean
  autoRunBaselineAudit?: boolean
  hotkeys?: HotkeyConfig
  floatingWidgetEnabled?: boolean
  floatingWidgetX?: number | null
  floatingWidgetY?: number | null
  customAppIconPath?: string
  localBackupDir?: string
  githubMirrorMode?: 'auto' | 'mirror_first' | 'direct' | 'proxy_only'
  githubMirrorPrefixes?: string[]
  githubMirrorCustom?: string
  logMaxLines?: number
  logRotateMaxFiles?: number
  logRotateMaxMb?: number
  floatingWidgetConfig?: FloatingWidgetConfig
  trayConfig?: TrayCustomization
}

export interface ParsedRuleRow {
  index: number
  raw: string
  kind: string
  payload: string
  target: string
  isProcess: boolean
  noResolve: boolean
}

export interface ProfileMeta {
  id: string
  name: string
  url: string | null
  updatedAt: string
  proxyCount: number
  groupCount: number
  chainedCount: number
  ruleCount: number
  providerCount: number
  uploadBytes: number | null
  downloadBytes: number | null
  totalBytes: number | null
  expireTs: number | null
  updateIntervalHours?: number | null
  autoUpdate?: boolean
  useProxy?: boolean
  webPageUrl?: string | null
}

export interface ProfileStore {
  activeId: string | null
  profiles: ProfileMeta[]
}

export interface ChainedProxyRule {
  id: string
  name: string
  landingNode: string
  dialerProxy: string
  landingGroup?: string | null
  dialerGroup?: string | null
  enabled: boolean
  note: string
}

export type MatchKind =
  | 'installedApp'
  | 'runningProcess'
  | 'exePath'
  | 'shortcut'
  | 'processName'

export type RouteTarget =
  | { kind: 'direct' }
  | { kind: 'reject' }
  | { kind: 'followRules' }
  | { kind: 'proxyGroup'; group: string }
  | { kind: 'proxyNode'; group: string; node: string }
  | { kind: 'chainedProxy'; chainId: string }

export interface AppProxyRule {
  id: string
  name: string
  enabled: boolean
  matchKind: MatchKind
  matchValue: string
  exePath: string | null
  iconDataUrl: string | null
  includeChildren: boolean
  cmdlinePattern: string | null
  target: RouteTarget
  verifiedHits: number
  lastExitIp: string | null
  killSwitch?: boolean
  allowQuic?: boolean
  bypassTailscale?: boolean
  bypassLanDirect?: boolean
  category?: string | null
  uploadLimitKbps?: number | null
  downloadLimitKbps?: number | null
}

export interface UserRuleOverride {
  id: string
  enabled: boolean
  ruleType: string
  payload: string
  target: string
  noResolve: boolean
  comment: string
}

export interface RuleProviderView {
  name: string
  behavior: string
  vehicleType: string
  ruleCount: number
  updatedAt?: string | null
}

export interface ProxyProviderView {
  name: string
  vehicleType: string
  providerType: string
  proxyCount: number
  updatedAt?: string | null
  uploadBytes?: number | null
  downloadBytes?: number | null
  totalBytes?: number | null
  expireTs?: number | null
  proxyNames: string[]
}

export interface GeoAssetInfo {
  key: string
  fileName: string
  exists: boolean
  sizeBytes: number
  modifiedAt?: string | null
  path: string
}

export interface CoreReleaseCheck {
  currentVersion?: string | null
  latestVersion: string
  publishedAt?: string | null
  releaseUrl: string
  downloadUrl?: string | null
  assetName?: string | null
  assetSha256?: string | null
  checksumUrl?: string | null
  hasUpdate: boolean
  channel: string
}

export interface SystemFontInfo {
  name: string
  family: string
  file: string
  isPingfang: boolean
}

export interface CustomFontMeta {
  id: string
  displayName: string
  familyName: string
  fileName: string
  format: string
  weight?: number
  sizeBytes: number
  importedAt: string
}

export interface FontInventory {
  pingfangInstalled: boolean
  systemFonts: SystemFontInfo[]
  customFonts: CustomFontMeta[]
}

export interface InstalledAppInfo {
  id: string
  name: string
  exePath: string
  source: string
  publisher: string | null
  iconDataUrl: string | null
}

export interface RunningProcessInfo {
  pid: number
  name: string
  exePath: string | null
  cmdline: string | null
  parentPid?: number | null
  parentName?: string | null
  iconDataUrl?: string | null
}

export interface ProxyNodeDetail {
  name: string
  proxyType: string
  now: string | null
  all: string[]
  delay: number | null
  dialerProxy: string | null
  udp: boolean
  server?: string | null
}

export interface ProxyGroupView {
  name: string
  groupType: string
  now: string
  all: string[]
  icon: string | null
  hidden: boolean
}

export interface ProxiesSnapshot {
  groups: ProxyGroupView[]
  nodes: Record<string, ProxyNodeDetail>
  coreRunning: boolean
}

export interface CoreStatus {
  running: boolean
  pid: number | null
  mihomoPath: string | null
  version: string | null
  mixedPort: number
  controllerPort: number
  configPath: string
  lastError: string | null
}

export interface AuditCheckItem {
  layer: number
  title: string
  status: 'ok' | 'warn' | 'error'
  detail: string
  fixableId: string | null
}

export interface PortOwnerInfo {
  port: number
  pid: number
  processName: string
}

export interface SixLayerAuditReport {
  checkedAt: string
  overall: 'ok' | 'warn' | 'error'
  systemProxyEnabled: boolean
  systemProxyServer: string | null
  wpadEnabled?: boolean
  dnsServers: string[]
  fakeIpResidual: boolean
  activePorts: number[]
  portBindings?: PortOwnerInfo[]
  items: AuditCheckItem[]
}

export interface RepairSnapshotMeta {
  id: string
  createdAt: string
  action: string
  description: string
  proxyEnable: number | null
  proxyServer: string | null
  autoConfigUrl: string | null
  proxyOverride?: string | null
  envBackups?: Record<string, string | null>
  gitProxyBackups?: Record<string, string | null>
  winhttpBackup?: string | null
  autoDetectBackup?: number | null
  wpadBlobBackup?: number[] | null
}

export interface ConnectivityTargetResult {
  serviceId?: string | null
  name: string
  url: string
  ok: boolean
  statusCode: number | null
  latencyMs: number | null
  viaProxy: boolean
  error: string | null
  iconUrl?: string | null
}

export interface ExitIpInfo {
  ip: string
  country: string | null
  city: string | null
  isp: string | null
  viaProxy: boolean
  error: string | null
  countryCode?: string | null
  region?: string | null
  asn?: string | null
  org?: string | null
  riskScore?: number | null
  purityScore?: number | null
  riskLevel?: 'low' | 'medium' | 'high' | string | null
  networkType?: 'residential' | 'datacenter' | 'mobile' | 'unknown' | string | null
  isNative?: boolean | null
  isResidential?: boolean | null
  latitude?: number | null
  longitude?: number | null
}

export interface WinDivertListenerPlan {
  routeId: string
  routeName: string
  localPort: number
  targetOutbound: string
  includeChildren: boolean
  cmdlinePattern: string | null
}

export interface WinDivertStatus {
  available: boolean
  running: boolean
  isAdmin: boolean
  driverPresent: boolean
  driverPath: string | null
  message: string
  activePlans: WinDivertListenerPlan[]
}

export interface ConnectionItem {
  id: string
  host: string
  destinationIp: string
  destinationPort: string
  network: string
  process: string
  processPath: string
  rule: string
  rulePayload: string
  chains: string[]
  upload: number
  download: number
  start: string
  sourceIp?: string
  sourcePort?: string
  inboundName?: string
  inboundIp?: string
  inboundPort?: string
  connType?: string
  dnsMode?: string
  sniffHost?: string
  specialProxy?: string
  interfaceName?: string
  uid?: number | null
}

export interface CloseConnectionsResult {
  matched: number
  closed: number
}

export interface SystemConnectionsSnapshot {
  capturedAt: string
  externalProxyPort: number | null
  externalProxyProcess: string | null
  adapters: string[]
  connections: ConnectionItem[]
  estatsAvailable?: boolean
  nicUpBps?: number
  nicDownBps?: number
  nicSessionUpload?: number
  nicSessionDownload?: number
}

export type NavPage =
  | 'dashboard'
  | 'proxies'
  | 'node_monitor'
  | 'chains'
  | 'proxy_pool'
  | 'link_aggregation'
  | 'overlay_mesh'
  | 'apps'
  | 'profiles'
  | 'connections'
  | 'traffic'
  | 'rules'
  | 'resources'
  | 'toolbox'
  | 'logs'
  | 'settings'

export interface TelemetrySpeedPoint {
  tsMs: number
  upBps: number
  downBps: number
}

export interface LiveNicTelemetry {
  ifIndex: number
  alias: string
  isPhysical: boolean
  connected: boolean
  upBps: number
  downBps: number
  rxBytes: number
  txBytes: number
  ipv4?: string | null
  ipv6?: string | null
  linkSpeedMbps?: number | null
  history: TelemetrySpeedPoint[]
  minuteHistory?: TelemetrySpeedPoint[]
}

export interface LiveTelemetrySnapshot {
  running: boolean
  uptimeSecs: number
  upBps: number
  downBps: number
  uploadTotal: number
  downloadTotal: number
  memoryBytes: number
  activeConnections: number
  proxiedConnections: number
  directConnections: number
  blockedConnections: number
  trackedAppsCount: number
  sampledAtMs: number
  history: TelemetrySpeedPoint[]
  sysUpBps?: number
  sysDownBps?: number
  sysActiveConnections?: number
  sysHistory?: TelemetrySpeedPoint[]
  minuteHistory?: TelemetrySpeedPoint[]
  sysMinuteHistory?: TelemetrySpeedPoint[]
  nics?: LiveNicTelemetry[]
}

export interface MonitorTargetConfig {
  id: string
  name: string
  kind: 'node' | 'proxy_uri' | 'vps'
  proxyGroup?: string | null
  proxyName?: string | null
  proxyUri?: string | null
  proxyUriRedacted?: string | null
  firstHopGroup?: string | null
  firstHopNode?: string | null
  firstHopUri?: string | null
  firstHopUriRedacted?: string | null
  vpsHost?: string | null
  vpsPort?: number | null
  sampleIntervalSecs?: number | null
  enabled: boolean
  note?: string | null
}

export interface MonitorPolicy {
  enabled: boolean
  intervalSecs: number
  sampleCount: number
  bandwidthTestUrl: string
  bandwidthMaxBytes: number
  autoSwitchEnabled: boolean
  targetGroup?: string | null
  failStreakThreshold: number
  scoreMargin: number
  cooldownSecs: number
}

export interface MonitorSamplePoint {
  tsMs: number
  avgRttMs?: number | null
  jitterMs?: number | null
  lossPct: number
  downMbps?: number | null
  score: number
  ok: boolean
}

export interface MonitorTargetState {
  targetId: string
  online: boolean
  avgRttMs?: number | null
  p95RttMs?: number | null
  jitterMs?: number | null
  lossPct: number
  downMbps?: number | null
  score: number
  failStreak: number
  lastCheckedMs: number
  lastError?: string | null
  ippureCountryCode?: string | null
  ippureRiskScore?: number | null
  history: MonitorSamplePoint[]
}

export interface MonitorSwitchLogEntry {
  tsMs: number
  group: string
  fromNode?: string | null
  toNode: string
  reason: string
  scoreFrom?: number | null
  scoreTo: number
}

export interface NodeMonitorConfig {
  targets: MonitorTargetConfig[]
  policy: MonitorPolicy
}

export interface NodeMonitorSnapshot {
  config: NodeMonitorConfig
  states: MonitorTargetState[]
  switchLogs: MonitorSwitchLogEntry[]
  lastAutoSwitchMs?: number | null
  updatedAtMs: number
}

export interface AiServiceCheck {
  service: 'chatgpt' | 'claude' | 'gemini' | string
  label: string
  status: 'available' | 'restricted' | 'unknown' | 'error'
  countryCode?: string | null
  regionInferred: boolean
  detail?: string | null
  latencyMs?: number | null
  iconUrl?: string | null
}

export interface EgressAiProbeReport {
  viaProxy: boolean
  provider: string
  ip: string
  country?: string | null
  countryCode?: string | null
  region?: string | null
  city?: string | null
  asn?: string | null
  org?: string | null
  isp?: string | null
  riskScore?: number | null
  purityScore?: number | null
  riskLevel?: 'low' | 'medium' | 'high' | string | null
  networkType?: 'residential' | 'datacenter' | 'mobile' | 'unknown' | string | null
  isNative?: boolean | null
  isResidential?: boolean | null
  latitude?: number | null
  longitude?: number | null
  checkedAtMs: number
  aiChecks: AiServiceCheck[]
  errors: string[]
  routeMode?: string
  routeLabel?: string
}

export interface TrafficBucketWindow {
  startHourEpoch: number
  endHourEpoch: number
  label: string
}

export interface TrafficBucketPoint {
  label: string
  startHourEpoch: number
  endHourEpoch: number
  uploadBytes: number
  downloadBytes: number
  avgUploadBps?: number
  avgDownloadBps?: number
  peakUploadBps?: number
  peakDownloadBps?: number
}

export interface TrafficRuleStat {
  rule: string
  action: string
  uploadBytes: number
  downloadBytes: number
  hitCount: number
}

export interface TrafficProxyStat {
  proxyName: string
  uploadBytes: number
  downloadBytes: number
  connectionCount: number
}

export interface TrafficAppStat {
  processName: string
  processPath?: string | null
  uploadBytes: number
  downloadBytes: number
  connectionCount: number
}

export interface TrafficNicStat {
  nicName: string
  uploadBytes: number
  downloadBytes: number
  isPhysical?: boolean
  connected?: boolean
}

export interface TrafficStatsReport {
  totalUploadBytes: number
  totalDownloadBytes: number
  totalConnections: number
  buckets: TrafficBucketPoint[]
  rules: TrafficRuleStat[]
  proxies: TrafficProxyStat[]
  apps: TrafficAppStat[]
  nics?: TrafficNicStat[]
  nicTotalUploadBytes?: number
  nicTotalDownloadBytes?: number
  source?: string
  selectedNic?: string
  firstRecordedHourEpoch?: number | null
  lastUpdatedMs: number
}

export interface ProxyPoolEntry {
  id: string
  port: number
  proxyName: string
  enabled: boolean
  remark: string
  lastDelayMs?: number | null
  lastExitIp?: ExitIpInfo | null
  checkedAt?: string | null
}

export interface ProxyPoolConfig {
  enabled: boolean
  startPort: number
  listenHost: '127.0.0.1' | '0.0.0.0'
  protocol: 'mixed' | 'socks5' | 'http'
  authUser: string
  authPass: string
  maxRiskScore: number
  autoDisableHighRisk: boolean
  entries: ProxyPoolEntry[]
}

export interface DnsHijackReport {
  host: string
  localIps: string[]
  dohIps: string[]
  fakeIpDetected: boolean
  loopbackDetected: boolean
  ipv6Present: boolean
  hijackSuspected: boolean
  provider: string
  latencyMs: number
  summary: string
}

export interface TargetLatencyProbe {
  url: string
  resolvedIps: string[]
  roundsMs: Array<number | null>
  avgMs: number | null
  p95Ms: number | null
  jitterMs: number | null
  lossPct: number
  httpStatus: number | null
  stability: 'stable' | 'slow' | 'congested' | 'flaky' | 'down' | string
  viaProxy: boolean
  error: string | null
}

export interface DeepNetProbeItem {
  id: string
  label: string
  status: 'ok' | 'warn' | 'fail'
  latencyMs: number
  detail: string
}

export interface DeepNetProbesReport {
  testedAt: string
  wpadEnabled: boolean
  wpadAutoDetect: boolean
  items: DeepNetProbeItem[]
}

export interface UwpLoopbackApp {
  name: string
  sid: string
}

export const MUX_OUTBOUND_NAME = '_sx_multipath_mux'

export type LinkAggregationScheduler =
  | 'adaptive_balanced'
  | 'weighted_rr'
  | 'least_load'
  | 'latency_first'
  | 'anti_starvation'

export interface LinkAggregationLeg {
  id: string
  label: string
  nicAlias: string
  ifIndex: number
  mode: 'direct' | 'proxy' | string
  proxyName: string
  weight: number
  maxActiveFlows?: number
  role?: 'primary' | 'backup' | string
  enabled: boolean
}

export interface LinkAggregationConfig {
  enabled: boolean
  listenPort: number
  scheduler: LinkAggregationScheduler | string
  failoverRetries: number
  quarantineThreshold?: number
  quarantineSecs: number
  heavyFlowThresholdKib?: number
  dialTimeoutMs?: number
  strictSourceBind?: boolean
  skipUnsupportedIpFamily?: boolean
  udpRelayEnabled?: boolean
  autoRefreshNics?: boolean
  nicRefreshIntervalSecs?: number
  legs: LinkAggregationLeg[]
}

export interface LinkAggregationLegRuntime extends LinkAggregationLeg {
  resolvedIfIndex?: number
  connected: boolean
  ipv4: string | null
  ipv6: string | null
  linkSpeedMbps?: number | null
  upBps: number
  downBps: number
  totalTxBytes: number
  totalRxBytes: number
  activeFlows: number
  transferringFlows?: number
  heavyFlows: number
  ewmaRttMs: number | null
  consecutiveFailures: number
  quarantinedUntilMs: number
  assignedStreams: number
  effectiveUpstreamPort: number | null
}

export interface LinkAggregationSelftestResult {
  totalStreams: number
  succeededStreams: number
  elapsedMs: number
  perLegStreams: Record<string, number>
  perLegBytes?: Record<string, number>
  perLegBps?: Record<string, number>
  totalBytes?: number
  aggregateBps?: number
  fairnessIndex?: number
  payloadKibPerStream?: number
  detail: string
}

export interface LinkAggregationSnapshot {
  config: LinkAggregationConfig
  running: boolean
  activeListenPort: number | null
  outboundProxyName: string
  totalActiveFlows: number
  totalHeavyFlows: number
  legs: LinkAggregationLegRuntime[]
  availableNics: LiveNicTelemetry[]
  lastError: string | null
}

export const OVERLAY_OUTBOUND_NAME = '_sx_overlay_easytier'

export type OverlayMeshMode = 'external_coexist' | 'single_tun_userspace'

export interface OverlayPeerItem {
  id: string
  hostname: string
  virtualIp: string
  provider: string
  online: boolean
  relayOrDirect: string
  lastPingMs: number | null
}

export interface EasyTierPortForwardRule {
  proto: 'tcp' | 'udp' | string
  bindAddr: string
  dstAddr: string
  comment: string
}

export interface EasyTierProxyNetwork {
  cidr: string
  mappedCidr?: string | null
  allow: string[]
}

export interface EasyTierVpnPortalClient {
  name: string
  virtualIp: string
  groups: string[]
}

export interface EasyTierVpnPortalConfig {
  enabled: boolean
  wireguardListen: string
  wireguardPrivateKey: string
  clients: EasyTierVpnPortalClient[]
}

export interface EasyTierAclRule {
  name: string
  description: string
  priority: number
  allow: boolean
  protocol: 'any' | 'tcp' | 'udp' | 'icmp' | string
  ports: string[]
  sourceIps: string[]
  destinationIps: string[]
  sourceGroups: string[]
  destinationGroups: string[]
  stateful: boolean
}

export interface EasyTierAclChain {
  name: string
  chainType: 'inbound' | 'outbound' | 'forward' | string
  enabled: boolean
  defaultAllow: boolean
  rules: EasyTierAclRule[]
}

export interface EasyTierAclConfig {
  enabled: boolean
  groupDeclares: string[]
  groupMembers: string[]
  chains: EasyTierAclChain[]
}

export interface EasyTierFlags {
  defaultProtocol: string
  devName: string
  mtu: number
  enableEncryption: boolean
  encryptionAlgorithm: string
  enableIpv6: boolean
  latencyFirst: boolean
  enableExitNode: boolean
  noTun: boolean
  useSmoltcp: boolean
  relayNetworkWhitelist: string
  disableP2p: boolean
  p2pOnly: boolean
  relayAllPeerRpc: boolean
  disableUdpHolePunching: boolean
  disableTcpHolePunching: boolean
  disableSymHolePunching: boolean
  multiThread: boolean
  multiThreadCount: number
  dataCompressAlgo: 'None' | 'Zstd' | 'Lzo' | string
  bindDevice: boolean
  enableKcpProxy: boolean
  disableKcpInput: boolean
  disableRelayKcp: boolean
  enableQuicProxy: boolean
  disableQuicInput: boolean
  disableRelayQuic: boolean
  proxyForwardBySystem: boolean
  acceptDns: boolean
  privateMode: boolean
  disableUpnp: boolean
  disableRelayData: boolean
  enableUdpBroadcastRelay: boolean
  enableUdpFec: boolean
  instanceRecvBpsLimit: number
}

export interface EasyTierNetworkProfile {
  id: string
  instanceName: string
  hostname: string
  dhcp: boolean
  ipv4: string
  networkLength: number
  ipv6: string
  networkName: string
  networkSecret: string
  peers: string[]
  listeners: string[]
  mappedListeners: string[]
  exitNodes: string[]
  routes: string[]
  proxyNetworks: EasyTierProxyNetwork[]
  portForwards: EasyTierPortForwardRule[]
  socks5Proxy: string
  rpcPortalPort: number
  tcpWhitelist: string[]
  udpWhitelist: string[]
  stunServers: string[]
  vpnPortal: EasyTierVpnPortalConfig
  acl: EasyTierAclConfig
  flags: EasyTierFlags
  autoStart: boolean
  rawTomlOverride?: string | null
}

export interface EasyTierPeerRow {
  cidr: string
  ipv4: string
  hostname: string
  cost: string
  tunnelProto: string
  latMs: string
  rxBytesText: string
  txBytesText: string
  rxBytes: number
  txBytes: number
  lossRate: string
  natType: string
  version: string
  peerId: string
}

export interface EasyTierNodeDetail {
  peerId: string
  devName: string
  virtualIpv4: string
  virtualIpv6: string
  hostname: string
  version: string
  publicIpv4: string
  publicIpv6: string
  localIpv4s: string[]
  localIpv6s: string[]
  udpNatType: string
  tcpNatType: string
  listeners: string[]
  proxyCidrs: string[]
}

export interface NicMetricEntry {
  ifIndex: number
  alias: string
  description: string
  isPhysical: boolean
  connected: boolean
  ipv4?: string | null
  ipv6?: string | null
  linkSpeedMbps?: number | null
  hasIpv4: boolean
  ipv4Metric?: number | null
  ipv4Automatic: boolean
  hasIpv6: boolean
  ipv6Metric?: number | null
  ipv6Automatic: boolean
}

export interface NicMetricsSnapshot {
  elevated: boolean
  serviceAvailable: boolean
  items: NicMetricEntry[]
}

export interface OverlayVirtualNicStatus {
  easytierWintunPresent: boolean
  easytierWintunPath?: string | null
  easytierPacketDllPresent: boolean
  easytierAdapterCount: number
  easytierDriverReady: boolean
  tailscaleInstalled: boolean
  tailscaleBinPath?: string | null
  tailscaleServiceRunning: boolean
  tailscaleAdapterCount: number
  tailscaleDriverReady: boolean
  processElevated: boolean
  prismlineServiceRunning: boolean
}

export interface TailscaleInstallerInfo {
  version: string
  fileName: string
  downloadUrl: string
  arch: string
}

export interface EasyTierInstanceRuntime {
  networkId: string
  running: boolean
  runMode: string
  pid: number | null
  rpcPort: number | null
  upBps: number
  downBps: number
  txTotalBytes: number
  rxTotalBytes: number
  nodeDetail: EasyTierNodeDetail | null
  peers: EasyTierPeerRow[]
  events: string[]
  lastError: string | null
  history1m?: TelemetrySpeedPoint[]
  history1h?: TelemetrySpeedPoint[]
  history24h?: TelemetrySpeedPoint[]
}

export interface EasyTierVpnPortalClientInfo {
  name: string
  virtualIp: string
  state: string
  endpoint: string
  tunnelIp: string
  groups: string[]
  clientConfig: string
  error: string | null
}

export interface EasyTierVpnPortalStatus {
  vpnType: string
  listener: string
  clients: EasyTierVpnPortalClientInfo[]
}

export interface EasyTierReleaseInfo {
  currentVersion: string | null
  latestVersion: string
  assetName: string | null
  downloadUrl: string | null
  releaseUrl: string
  hasUpdate: boolean
  assetSha256: string | null
}

export interface TailscaleSelfInfo {
  hostname: string
  dnsName: string
  tailscaleIps: string[]
  online: boolean
  magicDnsSuffix: string
  backendState: string
  version: string
  exitNodeStatus: string | null
}

export interface OverlayMeshConfig {
  enabled: boolean
  mode: OverlayMeshMode | string
  virtualCidrs: string[]
  meshDomains: string[]
  tailscaleDnsServer: string
  managedEasytierEnabled: boolean
  easytierBinaryPath: string
  easytierSocks5Port: number
  easytierIpv4: string
  easytierNetworkName: string
  easytierNetworkSecret: string
  easytierPeers: string[]
  easytierCoexistEnabled?: boolean | null
  tailscaleCoexistEnabled?: boolean | null
  easytierCidrs?: string[]
  easytierDomains?: string[]
  tailscaleCidrs?: string[]
  tailscaleDomains?: string[]
  easytierRunMode?: 'normal' | 'service' | 'remote' | string
  easytierConfigServer?: string
  easytierConfigServerEnabled?: boolean
  easytierMachineId?: string
  easytierLogLevel?: 'off' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | string
  easytierRpcPortal?: string
  easytierConfigDir?: string
  easytierLogDir?: string
  easytierCliPath?: string
  easytierActiveNetworkId?: string
  easytierNetworks?: EasyTierNetworkProfile[]
  tailscaleAutoStart?: boolean
}

export interface OverlayMeshSnapshot {
  config: OverlayMeshConfig
  detectedEasytierNics: string[]
  detectedTailscaleNics: string[]
  externalEasytierRunning: boolean
  externalTailscaleRunning: boolean
  detectedEasytierBin: string | null
  detectedEasytierCliBin?: string | null
  detectedTailscaleBin: string | null
  easytierVersion?: string | null
  managedEasytierRunning: boolean
  managedEasytierPid: number | null
  easytierInstances?: EasyTierInstanceRuntime[]
  easytierConfigServerRunning?: boolean
  easytierConfigServerPid?: number | null
  easytierConfigServerRpcPort?: number | null
  easytierConfigServerRuntime?: EasyTierInstanceRuntime | null
  tailscaleSelf?: TailscaleSelfInfo | null
  tailscalePeers?: OverlayPeerItem[]
  cliPreview: string
  socks5BindWarning: string
  windowsNetworkProfile?: 'public' | 'private' | 'domain' | 'unknown' | string
  firewallLoopbackCommand?: string
  peers: OverlayPeerItem[]
  injectedRulesPreview: string[]
  easytierInjectedRulesPreview?: string[]
  tailscaleInjectedRulesPreview?: string[]
  virtualNicStatus?: OverlayVirtualNicStatus
  lastError: string | null
}

export interface ServiceStatusSnapshot {
  installed: boolean
  running: boolean
  pipeReachable: boolean
  protocolVersion: number
  servicePid: number | null
  message: string
  canManage: boolean
}

export interface AppProxySyncEntryView {
  id: string
  appId: string
  label: string
  displayPath: string
  format: string
  exists: boolean
  managed: boolean
  state: 'synced' | 'drifted' | 'unmanaged' | 'custom_external' | 'missing' | 'parse_error'
  detectedPort: number | null
  targetPort: number
  lastBackupPath: string | null
  lastError: string | null
}

export interface AppProxySyncProcessStatus {
  state: 'not_running' | 'active_on_target' | 'needs_restart' | 'unconfirmed'
  pids: number[]
  stalePorts: number[]
  detail: string
}

export interface AppProxySyncAppView {
  appId: string
  appLabel: string
  managed: boolean
  ruleConfigured: boolean
  matchedRuleIds: string[]
  proxySyncState: 'synced' | 'drifted' | 'unmanaged' | 'custom_external' | 'missing' | 'error'
  trafficHit: boolean
  verifiedHits: number
  activeConnections: number
  processStatus: AppProxySyncProcessStatus
  entries: AppProxySyncEntryView[]
  isCustom?: boolean
  customEntryId?: string | null
}

export interface AppProxySyncSnapshot {
  effectivePort: number
  autoSyncOnPortChange: boolean
  startupDriftDetected: boolean
  startupDriftSummary: string | null
  apps: AppProxySyncAppView[]
  lastError: string | null
}

export interface AppProxySyncRunResult {
  snapshot: AppProxySyncSnapshot
  updatedCount: number
  skippedCount: number
  failedCount: number
  messages: string[]
}

export interface CustomAppProxyConfig {
  id: string
  appId: string
  label: string
  path: string
  format: 'json_field' | 'ini_proxy' | 'ps1_env' | 'env' | 'cmd' | 'vbs'
  jsonKeyPath?: string | null
  processNames: string[]
  enabled: boolean
}

export interface CustomProxyNodeView {
  id: string
  name: string
  protocol: string
  server: string
  port: number
  redactedUri: string
  enabled: boolean
  remark: string
  createdAtMs: number
}

export interface ParsedProxyUri {
  name: string
  protocol: string
  server: string
  port: number
  redactedUri: string
  mihomoProxy: Record<string, unknown>
}

export interface ProxyUriBatchError {
  line: number
  redactedInput: string
  error: string
}

export interface ProxyUriBatchResult {
  parsed: ParsedProxyUri[]
  errors: ProxyUriBatchError[]
}

export interface CustomNodeImportResult {
  addedCount: number
  skippedCount: number
  errors: ProxyUriBatchError[]
  nodes: CustomProxyNodeView[]
}

export interface WebDavBackupEntry {
  fileName: string
  sizeBytes?: number | null
  modifiedAt?: string | null
}

export interface LocalBackupEntry {
  fileName: string
  path: string
  sizeBytes: number
  modifiedAt: string
}

export interface LogArchiveEntry {
  fileName: string
  source: 'core' | 'app' | 'diagnostic' | 'other' | string
  sizeBytes: number
  modifiedAt: string
}

export interface LogCacheSummary {
  totalBytes: number
  archiveCount: number
  memoryLines: number
  archives: LogArchiveEntry[]
}

export interface RouteTraceHop {
  hop: number
  ip?: string | null
  rttsMs: number[]
  avgRttMs?: number | null
  timeout: boolean
  asn: string
  org: string
  location: string
  carrierTag: string
}

export interface RouteTraceReport {
  target: string
  hops: RouteTraceHop[]
  outboundSummary: string
  returnRouteNote: string
  carrierChain: string[]
  elapsedMs: number
  checkedAtMs: number
}

export interface BandwidthSpeedtestTick {
  phase: 'download' | 'upload' | string
  elapsedMs: number
  downloadMbps: number
  uploadMbps: number
  bytesTransferred: number
}

export interface BandwidthSpeedtestReport {
  provider: string
  routeLabel: string
  downloadMbps: number
  peakDownloadMbps: number
  uploadMbps: number
  peakUploadMbps: number
  latencyMs?: number | null
  jitterMs?: number | null
  downloadBytes: number
  uploadBytes: number
  ticks: BandwidthSpeedtestTick[]
  checkedAtMs: number
}

export interface MirrorProbeResult {
  prefix: string
  reachable: boolean
  latencyMs?: number | null
  statusCode?: number | null
  error?: string | null
}

export interface UnifiedUpdateCheckResult {
  app?: CoreReleaseCheck | null
  appError?: string | null
  mihomo?: CoreReleaseCheck | null
  mihomoError?: string | null
  easytier?: EasyTierReleaseInfo | null
  easytierError?: string | null
  checkedAtMs: number
}

export interface LiveTrayMetrics {
  coreRunning: boolean
  proxyMode: string
  upBps: number
  downBps: number
  activeConnections: number
  activeGroup: string
  activeNode: string
  activeDelayMs?: number | null
  meshPeersOnline: number
  updatedAtMs: number
}

export interface OverlayAutostartNetworkItem {
  id: string
  label: string
  autoStart: boolean
  running: boolean
  noTun: boolean
}

export interface StartupPrivilegeSnapshot {
  isElevated: boolean
  integrityRid: number | null
  integrityLabel: string
  currentPid: number
  exePath: string
  serviceInstalled: boolean
  serviceRunning: boolean
  servicePipeReachable: boolean
  launchAtLogin: boolean
  launchAtLoginElevated: boolean
  silentAutostart: boolean
  startMinimized: boolean
  closeToTray: boolean
  autoStartCore: boolean
  autoRunBaselineAudit: boolean
  hkcuRunRegistered: boolean
  hkcuRunCommand: string | null
  scheduledTaskRegistered: boolean
  scheduledTaskCommand: string | null
  registrationInSync: boolean
  expectedArgs: string
  latestAuditAt: string | null
  overlayConfigServerEnabled: boolean
  overlayManagedEasytierEnabled: boolean
  overlayTailscaleAutoStart: boolean
  overlayNetworks: OverlayAutostartNetworkItem[]
}

export type OverrideKind = 'yaml' | 'js'
export type OverrideScope = 'global' | 'profile'

export interface OverrideItem {
  id: string
  name: string
  kind: OverrideKind
  scope: OverrideScope
  profileId: string | null
  enabled: boolean
  order: number
  updatedAt: string
  lastError: string | null
}

export interface OverrideStore {
  items: OverrideItem[]
}

export interface OverrideDiffPreview {
  beforeLines: number
  afterLines: number
  diff: string
  truncated: boolean
  appliedIds: string[]
  skipped: string[]
}

export interface RuleMatchResult {
  matched: boolean
  ruleIndex: number | null
  ruleLine: string | null
  ruleType: string | null
  payload: string | null
  target: string | null
  reason: string
  skippedDynamicRules: number
}

export type DnsQueryType = 'A' | 'AAAA' | 'CNAME' | 'TXT' | 'MX' | 'HTTPS'

export interface DnsQueryAnswer {
  name: string
  rtype: string
  ttl: number
  data: string
}

export interface DnsQueryResponse {
  status: number
  question: string
  qtype: DnsQueryType
  answers: DnsQueryAnswer[]
  elapsedMs: number
}

export interface UrlSchemeStatus {
  prismlineRegistered?: boolean
  clashRegistered: boolean
  mihomoRegistered: boolean
  registeredExe: string | null
  currentExe: string
  portableMode: boolean
  dataDir: string
  canManage: boolean
}

export interface AppProxySyncEntryView {
  id: string
  appId: string
  label: string
  displayPath: string
  format: string
  exists: boolean
  managed: boolean
  state: 'synced' | 'drifted' | 'unmanaged' | 'custom_external' | 'missing' | 'parse_error'
  detectedPort: number | null
  targetPort: number
  lastBackupPath: string | null
  lastError: string | null
}

export interface AppProxySyncProcessStatus {
  state: 'not_running' | 'active_on_target' | 'needs_restart' | 'unconfirmed'
  pids: number[]
  stalePorts: number[]
  detail: string
}

export interface AppProxySyncAppView {
  appId: string
  appLabel: string
  managed: boolean
  ruleConfigured: boolean
  matchedRuleIds: string[]
  proxySyncState: 'synced' | 'drifted' | 'unmanaged' | 'custom_external' | 'missing' | 'error'
  trafficHit: boolean
  verifiedHits: number
  activeConnections: number
  processStatus: AppProxySyncProcessStatus
  entries: AppProxySyncEntryView[]
  isCustom?: boolean
  customEntryId?: string | null
}

export interface AppProxySyncSnapshot {
  effectivePort: number
  autoSyncOnPortChange: boolean
  startupDriftDetected: boolean
  startupDriftSummary: string | null
  apps: AppProxySyncAppView[]
  lastError: string | null
}

export interface AppProxySyncRunResult {
  snapshot: AppProxySyncSnapshot
  updatedCount: number
  skippedCount: number
  failedCount: number
  messages: string[]
}

export interface CustomAppProxyConfig {
  id: string
  appId: string
  label: string
  path: string
  format: 'json_field' | 'ini_proxy' | 'ps1_env' | 'env' | 'cmd' | 'vbs'
  jsonKeyPath?: string | null
  processNames: string[]
  enabled: boolean
}

export interface CustomProxyNodeView {
  id: string
  name: string
  protocol: string
  server: string
  port: number
  redactedUri: string
  enabled: boolean
  remark: string
  createdAtMs: number
}

export interface ParsedProxyUri {
  name: string
  protocol: string
  server: string
  port: number
  redactedUri: string
  mihomoProxy: Record<string, unknown>
}

export interface ProxyUriBatchError {
  line: number
  redactedInput: string
  error: string
}

export interface ProxyUriBatchResult {
  parsed: ParsedProxyUri[]
  errors: ProxyUriBatchError[]
}

export interface CustomNodeImportResult {
  addedCount: number
  skippedCount: number
  errors: ProxyUriBatchError[]
  nodes: CustomProxyNodeView[]
}

export interface WebDavBackupEntry {
  fileName: string
  sizeBytes?: number | null
  modifiedAt?: string | null
}

export interface LocalBackupEntry {
  fileName: string
  path: string
  sizeBytes: number
  modifiedAt: string
}

export interface LogArchiveEntry {
  fileName: string
  source: 'core' | 'app' | 'diagnostic' | 'other' | string
  sizeBytes: number
  modifiedAt: string
}

export interface LogCacheSummary {
  totalBytes: number
  archiveCount: number
  memoryLines: number
  archives: LogArchiveEntry[]
}

export interface RouteTraceHop {
  hop: number
  ip?: string | null
  rttsMs: number[]
  avgRttMs?: number | null
  timeout: boolean
  asn: string
  org: string
  location: string
  carrierTag: string
}

export interface RouteTraceReport {
  target: string
  hops: RouteTraceHop[]
  outboundSummary: string
  returnRouteNote: string
  carrierChain: string[]
  elapsedMs: number
  checkedAtMs: number
}

export interface BandwidthSpeedtestTick {
  phase: 'download' | 'upload' | string
  elapsedMs: number
  downloadMbps: number
  uploadMbps: number
  bytesTransferred: number
}

export interface BandwidthSpeedtestReport {
  provider: string
  routeLabel: string
  downloadMbps: number
  peakDownloadMbps: number
  uploadMbps: number
  peakUploadMbps: number
  latencyMs?: number | null
  jitterMs?: number | null
  downloadBytes: number
  uploadBytes: number
  ticks: BandwidthSpeedtestTick[]
  checkedAtMs: number
}

export interface MirrorProbeResult {
  prefix: string
  reachable: boolean
  latencyMs?: number | null
  statusCode?: number | null
  error?: string | null
}

export interface UnifiedUpdateCheckResult {
  app?: CoreReleaseCheck | null
  appError?: string | null
  mihomo?: CoreReleaseCheck | null
  mihomoError?: string | null
  easytier?: EasyTierReleaseInfo | null
  easytierError?: string | null
  checkedAtMs: number
}

export interface LiveTrayMetrics {
  coreRunning: boolean
  proxyMode: string
  upBps: number
  downBps: number
  activeConnections: number
  activeGroup: string
  activeNode: string
  activeDelayMs?: number | null
  meshPeersOnline: number
  updatedAtMs: number
}
