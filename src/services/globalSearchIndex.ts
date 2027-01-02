import type {
  AppProxyRule,
  ChainedProxyRule,
  NavPage,
  ProfileStore,
  ProxiesSnapshot,
  UserRuleOverride
} from '../types/sparklex'

export type GlobalSearchCategory = 'page' | 'section' | 'field' | 'node' | 'rule' | 'profile'

export interface GlobalSearchEntry {
  id: string
  category: GlobalSearchCategory
  group: string
  label: string
  description?: string
  keywords: string
  page: NavPage
  settingsTab?: string
  sectionId?: string
  filterQuery?: string
  highlightQuery?: string
}

export interface GlobalSearchSourceData {
  profiles: ProfileStore
  proxies: ProxiesSnapshot
  chains: ChainedProxyRule[]
  appRules: AppProxyRule[]
  userRules: UserRuleOverride[]
}

const STATIC_SEARCH_ENTRIES: GlobalSearchEntry[] = [
  // Settings · 常规与外观
  {
    id: 'sec-settings-workspace_presets',
    category: 'section',
    group: '设置 · 常规与外观',
    label: '外观预设与背景毛玻璃',
    keywords: '预设 导出 导入 壁纸 背景 毛玻璃 模糊 透明度 极光 晨雾 暮色 微格 液态蓝晶 preset workspace wallpaper blur opacity glass acrylic',
    page: 'settings',
    settingsTab: 'general',
    sectionId: 'workspace_presets'
  },
  {
    id: 'sec-settings-brand_accent',
    category: 'section',
    group: '设置 · 常规与外观',
    label: '主题强调色与品牌图标',
    keywords: '强调色 主题色 图标 品牌 标题 accent color logo icon brand',
    page: 'settings',
    settingsTab: 'general',
    sectionId: 'brand_accent'
  },
  {
    id: 'sec-settings-sidebar_style',
    category: 'section',
    group: '设置 · 常规与外观',
    label: '侧边栏样式与状态卡',
    keywords: '侧边栏 宽度 样式 状态卡 sidebar width solid soft',
    page: 'settings',
    settingsTab: 'general',
    sectionId: 'sidebar_style'
  },
  {
    id: 'sec-settings-custom_fonts',
    category: 'section',
    group: '设置 · 常规与外观',
    label: '本地字体导入与管理',
    keywords: '字体 导入 本地 ttf woff2 font import',
    page: 'settings',
    settingsTab: 'general',
    sectionId: 'custom_fonts'
  },
  {
    id: 'sec-settings-font_scale',
    category: 'section',
    group: '设置 · 常规与外观',
    label: '界面字体与排版',
    keywords: '字体 字号 字重 缩放 清晰度 ClearType 苹方 鸿蒙 雅黑 卡片标题 侧边栏 顶栏 列表 徽章 拆分字号 scale font weight size',
    page: 'settings',
    settingsTab: 'general',
    sectionId: 'font_scale'
  },
  {
    id: 'sec-settings-wallpaper_glass',
    category: 'section',
    group: '设置 · 常规与外观',
    label: '背景壁纸与毛玻璃',
    keywords: '壁纸 背景 毛玻璃 模糊 透明度 极光 晨雾 暮色 微格 液态蓝晶 wallpaper blur opacity glass acrylic',
    page: 'settings',
    settingsTab: 'general',
    sectionId: 'workspace_presets'
  },
  {
    id: 'sec-settings-nav_order',
    category: 'section',
    group: '设置 · 常规与外观',
    label: '侧边栏导航排序与显隐',
    keywords: '导航 菜单 排序 隐藏 拖拽 nav order hide',
    page: 'settings',
    settingsTab: 'general',
    sectionId: 'nav_order'
  },
  {
    id: 'sec-settings-page_module_switches',
    category: 'section',
    group: '设置 · 常规与外观',
    label: '页面模块显示开关',
    keywords: '模块 开关 概览 订阅 流量 工具箱 显示 隐藏 widget module toggle',
    page: 'settings',
    settingsTab: 'general',
    sectionId: 'page_module_switches'
  },
  {
    id: 'sec-settings-proxy_card_layout',
    category: 'section',
    group: '设置 · 常规与外观',
    label: '代理卡片排版与测速参数',
    keywords: '代理 节点 卡片 密度 列数 排序 测速 超时 并发 悬停 IPPure delay timeout concurrency hover',
    page: 'settings',
    settingsTab: 'general',
    sectionId: 'proxy_card_layout'
  },
  {
    id: 'sec-settings-custom_css_editor',
    category: 'section',
    group: '设置 · 常规与外观',
    label: '自定义 CSS 样式注入',
    keywords: 'css 样式 自定义 注入 style',
    page: 'settings',
    settingsTab: 'general',
    sectionId: 'custom_css_editor'
  },

  // Settings · 代理与网络
  {
    id: 'sec-settings-ports_security',
    category: 'section',
    group: '设置 · 代理与网络',
    label: '端口与控制器安全',
    keywords: '端口 mixed controller secret 密钥 局域网 allow lan 17890 17897 鉴权',
    page: 'settings',
    settingsTab: 'proxy_net',
    sectionId: 'ports_security'
  },
  {
    id: 'sec-settings-sysproxy_pac',
    category: 'section',
    group: '设置 · 代理与网络',
    label: '系统代理与 PAC 自动脚本',
    keywords: '系统代理 pac 自动脚本 端口 bypass 绕过 system proxy',
    page: 'settings',
    settingsTab: 'proxy_net',
    sectionId: 'sysproxy_pac'
  },
  {
    id: 'sec-settings-dns_protect',
    category: 'section',
    group: '设置 · 代理与网络',
    label: 'DNS 模式与防劫持保护',
    keywords: 'dns fake-ip redir-host ipv6 防劫持 泄漏 nameserver 上游',
    page: 'settings',
    settingsTab: 'proxy_net',
    sectionId: 'dns_protect'
  },
  {
    id: 'sec-settings-tun_config',
    category: 'section',
    group: '设置 · 代理与网络',
    label: 'TUN 虚拟网卡参数',
    keywords: 'tun 虚拟网卡 mtu stack gvisor mixed system strict route',
    page: 'settings',
    settingsTab: 'proxy_net',
    sectionId: 'tun_config'
  },
  {
    id: 'sec-settings-lan_bypass',
    category: 'section',
    group: '设置 · 代理与网络',
    label: '直连旁路内网白名单',
    keywords: '旁路 内网 白名单 直连 局域网 bypass cidr 192.168',
    page: 'settings',
    settingsTab: 'proxy_net',
    sectionId: 'lan_bypass'
  },
  {
    id: 'sec-settings-engine_kernel',
    category: 'section',
    group: '设置 · 代理与网络',
    label: '分流引擎与 Mihomo 内核',
    keywords: '引擎 mihomo windivert ruleInject onDemandTun 嗅探 sniffer tcp 并发 统一延迟',
    page: 'settings',
    settingsTab: 'proxy_net',
    sectionId: 'engine_kernel'
  },
  {
    id: 'sec-settings-prismline_service',
    category: 'section',
    group: '设置 · 代理与网络',
    label: '系统服务与特权诊断',
    keywords: '服务 service PrismlineService 提权 安装 卸载 诊断',
    page: 'settings',
    settingsTab: 'proxy_net',
    sectionId: 'prismline_service'
  },
  {
    id: 'sec-settings-portable_scheme',
    category: 'section',
    group: '设置 · 代理与网络',
    label: '便携模式与协议关联',
    keywords: '便携 portable 协议关联 clash:// url scheme deep link',
    page: 'settings',
    settingsTab: 'proxy_net',
    sectionId: 'portable_scheme'
  },

  // Settings · 托盘与悬浮窗
  {
    id: 'sec-settings-lifecycle',
    category: 'section',
    group: '设置 · 托盘与悬浮窗',
    label: '提权管理、开机自启与静默启动',
    keywords: '开机自启 自启动 静默启动 管理员 提权 计划任务 PrismlineAutorun UAC 托盘 最小化 基线体检 autostart silent elevated admin',
    page: 'settings',
    settingsTab: 'tray_hud',
    sectionId: 'lifecycle'
  },
  {
    id: 'sec-settings-tray_menu_status',
    category: 'section',
    group: '设置 · 托盘与悬浮窗',
    label: '系统托盘菜单与动态状态图标',
    keywords: '托盘 菜单 状态图标 速率 延迟 左键 tray icon tooltip',
    page: 'settings',
    settingsTab: 'tray_hud',
    sectionId: 'tray_menu_status'
  },
  {
    id: 'sec-settings-floating_hud',
    category: 'section',
    group: '设置 · 托盘与悬浮窗',
    label: '桌面悬浮窗 (HUD) 定制',
    keywords: '悬浮窗 hud 流量窗 紧凑 完整 圆角 透明度 锁定 floating widget',
    page: 'settings',
    settingsTab: 'tray_hud',
    sectionId: 'floating_hud'
  },
  {
    id: 'sec-settings-sidebar_status_fields',
    category: 'section',
    group: '设置 · 托盘与悬浮窗',
    label: '侧边栏左下角状态卡字段',
    keywords: '左下角 状态摘要 字段 显隐 排序 延迟 速率 节点',
    page: 'settings',
    settingsTab: 'tray_hud',
    sectionId: 'sidebar_status_fields'
  },
  {
    id: 'sec-settings-hotkeys',
    category: 'section',
    group: '设置 · 托盘与悬浮窗',
    label: '全局快捷键',
    keywords: '快捷键 热键 hotkey shortcut ctrl alt shift',
    page: 'settings',
    settingsTab: 'tray_hud',
    sectionId: 'hotkeys'
  },

  // Settings · 其他标签
  {
    id: 'sec-settings-core_update',
    category: 'section',
    group: '设置 · 内核与更新',
    label: '内核版本、更新与 GitHub 镜像',
    keywords: '更新 内核 版本 github 镜像 加速 update core release mirror',
    page: 'settings',
    settingsTab: 'core_update'
  },
  {
    id: 'sec-settings-backup_sync',
    category: 'section',
    group: '设置 · 备份与同步',
    label: 'WebDAV 云备份与本地导入导出',
    keywords: '备份 恢复 同步 webdav 导出 导入 backup sync',
    page: 'settings',
    settingsTab: 'backup_sync'
  },
  {
    id: 'sec-settings-about',
    category: 'section',
    group: '设置 · 关于',
    label: '关于 Prismline 与许可信息',
    keywords: '关于 版本 开源 协议 about version license',
    page: 'settings',
    settingsTab: 'about'
  },

  // Dashboard widgets
  {
    id: 'sec-dash-route_entry',
    category: 'section',
    group: '概览',
    label: '路由与入口',
    keywords: '概览 代理模式 规则 全局 直连 快速切换 策略组 节点 测速 系统代理 TUN PAC',
    page: 'dashboard',
    sectionId: 'route_entry'
  },
  {
    id: 'sec-dash-core_guard',
    category: 'section',
    group: '概览',
    label: '内核与防护',
    keywords: '内核 启动 停止 进程分流 IPv6 DNS 泄漏 阻断 Redir-Host Fake-IP',
    page: 'dashboard',
    sectionId: 'core_guard'
  },
  {
    id: 'sec-dash-live_status',
    category: 'section',
    group: '概览',
    label: '实时状态与速率图',
    keywords: '实时 速率 走势图 曲线 流量 内存 网卡 连接数 30秒 5分钟 1小时',
    page: 'dashboard',
    sectionId: 'live_status'
  },
  {
    id: 'sec-dash-egress_ai',
    category: 'section',
    group: '概览',
    label: '出口与 AI 探测',
    keywords: '出口 IP 纯净度 风险 地图 ASN 位置 ChatGPT Claude Gemini 解锁 IPPure',
    page: 'dashboard',
    sectionId: 'egress_ai'
  },
  {
    id: 'sec-dash-proxy_quick_switch',
    category: 'section',
    group: '概览',
    label: '代理组速览',
    keywords: '代理组 速览 节点 快切 测速',
    page: 'dashboard',
    sectionId: 'proxy_quick_switch'
  },
  {
    id: 'sec-dash-quick_metrics',
    category: 'section',
    group: '概览',
    label: '快捷计数卡片',
    keywords: '计数 代理 规则 配置 统计',
    page: 'dashboard',
    sectionId: 'quick_metrics'
  },

  // Toolbox sections
  {
    id: 'sec-toolbox-env_audit',
    category: 'section',
    group: '网络工具箱',
    label: '网络基线体检与快照自愈',
    keywords: '体检 基线 诊断 快照 自愈 回滚 端口 占用 audit repair snapshot',
    page: 'toolbox',
    sectionId: 'env_audit'
  },
  {
    id: 'sec-toolbox-nic_metric',
    category: 'section',
    group: '网络工具箱',
    label: '网卡跃点与接口优先级',
    keywords: '网卡 跃点 metric 优先级 接口 以太网 wlan tun',
    page: 'toolbox',
    sectionId: 'nic_metric'
  },
  {
    id: 'sec-toolbox-exit_matrix',
    category: 'section',
    group: '网络工具箱',
    label: '真实出口与双通道连通矩阵',
    keywords: '出口 矩阵 连通 直连 代理 matrix connectivity',
    page: 'toolbox',
    sectionId: 'exit_matrix'
  },
  {
    id: 'sec-toolbox-dns_latency',
    category: 'section',
    group: '网络工具箱',
    label: 'DNS 劫持与三轮 TTFB 测速',
    keywords: 'dns 劫持 ttfb 查询 延迟 测速',
    page: 'toolbox',
    sectionId: 'dns_latency'
  },
  {
    id: 'sec-toolbox-route_trace',
    category: 'section',
    group: '网络工具箱',
    label: '来回程路由追踪与线路识别',
    keywords: '路由追踪 traceroute 回程 去程 线路 cn2 cmin2 9929',
    page: 'toolbox',
    sectionId: 'route_trace'
  },
  {
    id: 'sec-toolbox-bandwidth_speedtest',
    category: 'section',
    group: '网络工具箱',
    label: '真实吞吐带宽测速',
    keywords: '带宽 吞吐 下载 上传 测速 speedtest bandwidth',
    page: 'toolbox',
    sectionId: 'bandwidth_speedtest'
  },
  {
    id: 'sec-toolbox-deep_probes',
    category: 'section',
    group: '网络工具箱',
    label: '六维并发深层协议探测',
    keywords: '协议 探测 http3 quic webrtc ipv6 mtu udp deep probe',
    page: 'toolbox',
    sectionId: 'deep_probes'
  },
  {
    id: 'sec-toolbox-terminal_proxy',
    category: 'section',
    group: '网络工具箱',
    label: '终端代理配置',
    keywords: '终端 powershell cmd bash git curl npm pip 环境变量 代理',
    page: 'toolbox',
    sectionId: 'terminal_proxy'
  },
  {
    id: 'sec-toolbox-kernel_maintenance',
    category: 'section',
    group: '网络工具箱',
    label: '内核缓存与数据目录维护',
    keywords: '缓存 清理 数据目录 日志 维护 cache dir',
    page: 'toolbox',
    sectionId: 'kernel_maintenance'
  },

  // Functional features on other pages
  {
    id: 'feat-overlay-easytier',
    category: 'section',
    group: '异地组网',
    label: 'EasyTier 虚拟局域网与 ICMP 测速',
    keywords: '异地组网 easytier wintun icmp ping 测速 自启 节点 配置服务器 mesh',
    page: 'overlay_mesh'
  },
  {
    id: 'feat-overlay-tailscale',
    category: 'section',
    group: '异地组网',
    label: 'Tailscale 组网与自动连接',
    keywords: 'tailscale 组网 自动连接 exit node',
    page: 'overlay_mesh'
  },
  {
    id: 'feat-node-monitor',
    category: 'section',
    group: '节点监控',
    label: '节点可用性监控与自动切换',
    keywords: '监控 自动切换 掉线 告警 延迟 历史',
    page: 'node_monitor'
  },
  {
    id: 'feat-rules-simulator',
    category: 'section',
    group: '分流规则',
    label: '分流规则匹配模拟器与自定义规则',
    keywords: '分流规则 模拟 匹配 domain ip-cidr geosite geoip process-name',
    page: 'rules'
  },
  {
    id: 'feat-app-proxy',
    category: 'section',
    group: '应用分流',
    label: '按应用进程分流与 UWP 回环',
    keywords: '应用 分流 进程 exe uwp loopback 直连 代理 锁',
    page: 'apps'
  },
  {
    id: 'feat-chains',
    category: 'section',
    group: '链式代理',
    label: '前置跳板与落地节点链式代理',
    keywords: '链式代理 dialer-proxy 跳板 落地 中转 住宅',
    page: 'chains'
  },
  {
    id: 'feat-proxy-pool',
    category: 'section',
    group: '多端口代理池',
    label: '多端口独立代理池映射',
    keywords: '代理池 多端口 端口映射 socks5 http',
    page: 'proxy_pool'
  },
  {
    id: 'feat-link-agg',
    category: 'section',
    group: '链路聚合',
    label: '多网卡与多代理负载均衡聚合',
    keywords: '链路聚合 负载均衡 多网卡 multipath',
    page: 'link_aggregation'
  },
  {
    id: 'feat-resources',
    category: 'section',
    group: '外部资源',
    label: 'Proxy/Rule Providers 与 GeoX 数据库',
    keywords: '外部资源 provider geox geoip geosite mmdb asn 更新',
    page: 'resources'
  },
  {
    id: 'feat-logs',
    category: 'section',
    group: '运行日志',
    label: '内核与应用实时日志、归档诊断包',
    keywords: '日志 log error warn 归档 诊断 导出',
    page: 'logs'
  }
]

export function tokenizeSearchQuery(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
}

export function buildGlobalSearchEntries(data: GlobalSearchSourceData): GlobalSearchEntry[] {
  const out: GlobalSearchEntry[] = [...STATIC_SEARCH_ENTRIES]

  for (const p of data.profiles.profiles.slice(0, 30)) {
    out.push({
      id: `dyn-profile-${p.id}`,
      category: 'profile',
      group: '订阅配置',
      label: p.name,
      description: p.id === data.profiles.activeId ? '当前启用订阅' : '已导入订阅',
      keywords: `订阅 profile ${p.name}`,
      page: 'profiles',
      highlightQuery: p.name
    })
  }

  for (const g of data.proxies.groups.filter((x) => !x.hidden).slice(0, 40)) {
    out.push({
      id: `dyn-group-${g.name}`,
      category: 'node',
      group: '代理组',
      label: g.name,
      description: `${g.groupType} · ${g.all.length} 节点`,
      keywords: `代理组 group ${g.name} ${g.now ?? ''}`,
      page: 'proxies',
      filterQuery: g.name,
      highlightQuery: g.name
    })
  }

  const seenNodes = new Set<string>()
  for (const node of Object.values(data.proxies.nodes)) {
    if (seenNodes.size >= 120) break
    if (node.all.length > 0 || seenNodes.has(node.name)) continue
    seenNodes.add(node.name)
    out.push({
      id: `dyn-node-${node.name}`,
      category: 'node',
      group: '代理节点',
      label: node.name,
      description: node.delay && node.delay > 0 ? `${node.proxyType} · ${node.delay} ms` : node.proxyType,
      keywords: `节点 node ${node.name} ${node.proxyType}`,
      page: 'proxies',
      filterQuery: node.name,
      highlightQuery: node.name
    })
  }

  for (const c of data.chains.slice(0, 40)) {
    out.push({
      id: `dyn-chain-${c.id}`,
      category: 'rule',
      group: '链式代理',
      label: c.name,
      description: `${c.dialerProxy} → ${c.landingNode}`,
      keywords: `链式 chain ${c.name} ${c.dialerProxy} ${c.landingNode}`,
      page: 'chains',
      filterQuery: c.name,
      highlightQuery: c.name
    })
  }

  for (const r of data.appRules.slice(0, 60)) {
    out.push({
      id: `dyn-app-${r.id}`,
      category: 'rule',
      group: '应用分流',
      label: r.name || r.matchValue,
      description: r.matchValue,
      keywords: `应用 app ${r.name} ${r.matchValue} ${r.exePath ?? ''}`,
      page: 'apps',
      filterQuery: r.name || r.matchValue,
      highlightQuery: r.name || r.matchValue
    })
  }

  for (const u of data.userRules.slice(0, 60)) {
    out.push({
      id: `dyn-urule-${u.id}`,
      category: 'rule',
      group: '分流规则',
      label: `${u.ruleType}, ${u.payload}`,
      description: u.target,
      keywords: `规则 rule ${u.ruleType} ${u.payload} ${u.target} ${u.comment ?? ''}`,
      page: 'rules',
      filterQuery: u.payload,
      highlightQuery: u.payload
    })
  }

  return out
}

export function scoreGlobalSearchEntry(entry: GlobalSearchEntry, query: string): number {
  const tokens = tokenizeSearchQuery(query)
  if (tokens.length === 0) return 0
  const labelLow = entry.label.toLowerCase()
  const groupLow = entry.group.toLowerCase()
  const descLow = (entry.description ?? '').toLowerCase()
  const kwLow = entry.keywords.toLowerCase()
  const combined = `${labelLow} ${groupLow} ${descLow} ${kwLow}`
  for (const tok of tokens) {
    if (!combined.includes(tok)) return 0
  }
  const full = query.trim().toLowerCase()
  let score = 10
  if (labelLow === full) score += 120
  else if (labelLow.startsWith(full)) score += 80
  else if (labelLow.includes(full)) score += 50
  if (groupLow.includes(full)) score += 20
  if (entry.category === 'page') score += 12
  else if (entry.category === 'section') score += 10
  else if (entry.category === 'field') score += 8
  return score
}

export function searchGlobalEntries(
  entries: GlobalSearchEntry[],
  query: string,
  limit = 18
): GlobalSearchEntry[] {
  const tokens = tokenizeSearchQuery(query)
  if (tokens.length === 0) {
    return entries.filter((e) => e.category === 'section').slice(0, limit)
  }
  return entries
    .map((entry) => ({ entry, score: scoreGlobalSearchEntry(entry, query) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.entry)
}
