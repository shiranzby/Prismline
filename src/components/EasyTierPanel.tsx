import {
  Activity,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FileUp,
  Globe,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Save,
  ScrollText,
  Server,
  Shield,
  Square,
  Trash2
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CodeEditor } from './CodeEditor'
import { useContextMenu } from './ContextMenu'
import { CSelect, type CSelectOption } from './CSelect'
import { Modal } from './Modal'
import { SegmentedTabs } from './SegmentedTabs'
import { ToggleSwitch } from './ToggleSwitch'
import { api } from '../services/api'
import { copyTextWithFallback } from '../utils/clipboard'
import { formatBytes, formatSpeed } from '../utils/format'
import { encodeQrSvgMatrix } from '../utils/qrSvg'
import type {
  EasyTierAclChain,
  EasyTierAclRule,
  EasyTierFlags,
  EasyTierInstanceRuntime,
  EasyTierNetworkProfile,
  EasyTierPortForwardRule,
  EasyTierProxyNetwork,
  EasyTierReleaseInfo,
  EasyTierVpnPortalClient,
  EasyTierVpnPortalStatus,
  OverlayMeshConfig,
  OverlayMeshSnapshot
} from '../types/sparklex'

interface ThroughputPoint {
  ts: number
  upBps: number
  downBps: number
}

interface EasyTierPanelProps {
  snap: OverlayMeshSnapshot | null
  draft: OverlayMeshConfig
  saving: boolean
  setErrorMsg: (v: string | null) => void
  onUpdateDraft: (
    fn: (prev: OverlayMeshConfig) => OverlayMeshConfig,
    refreshPreview?: boolean,
    markDirty?: boolean
  ) => void
  onSave: (
    overrideCfg?: OverlayMeshConfig,
    forceParsePortText?: boolean,
    skipPublicConfirm?: boolean
  ) => Promise<boolean>
  onApplySnapshot: (next: OverlayMeshSnapshot, syncDraft?: boolean) => void
  onNotify: (kind: 'ok' | 'err' | 'info', msg: string) => void
  pingMode?: 'icmp' | 'tcp'
  setPingMode?: (m: 'icmp' | 'tcp') => void
  pingPortText: string
  setPingPortText: (v: string) => void
  pingResults: Record<string, { ok: boolean; text: string }>
  pingingId: string | null
  onPingPeer: (peerId: string, ip: string) => Promise<void>
  onInstallEasytierNic: () => void
  etNicBusy: boolean
}

const LOG_LEVEL_OPTIONS: CSelectOption[] = [
  { value: 'off', label: 'off（关闭）' },
  { value: 'error', label: 'error' },
  { value: 'warn', label: 'warn' },
  { value: 'info', label: 'info（默认）' },
  { value: 'debug', label: 'debug' },
  { value: 'trace', label: 'trace' }
]

const PROTO_OPTIONS: CSelectOption[] = [
  { value: 'tcp', label: 'TCP' },
  { value: 'udp', label: 'UDP' },
  { value: 'ws', label: 'WS' },
  { value: 'wss', label: 'WSS' },
  { value: 'wg', label: 'WireGuard' }
]

const ENCRYPTION_OPTIONS: CSelectOption[] = [
  { value: 'aes-gcm', label: 'AES-GCM' },
  { value: 'aes-gcm-256', label: 'AES-GCM-256' },
  { value: 'chacha20', label: 'ChaCha20' },
  { value: 'xor', label: 'XOR' },
  { value: 'openssl-aes128-gcm', label: 'OpenSSL AES-128-GCM' },
  { value: 'openssl-aes256-gcm', label: 'OpenSSL AES-256-GCM' },
  { value: 'openssl-chacha20', label: 'OpenSSL ChaCha20' }
]

const COMPRESS_OPTIONS: CSelectOption[] = [
  { value: 'None', label: '不压缩 (None)' },
  { value: 'Zstd', label: 'Zstd' },
  { value: 'Lzo', label: 'Lzo' }
]

const ACL_CHAIN_TYPES: CSelectOption[] = [
  { value: 'inbound', label: 'Inbound（入站）' },
  { value: 'outbound', label: 'Outbound（出站）' },
  { value: 'forward', label: 'Forward（转发）' }
]

const ACL_PROTO_OPTIONS: CSelectOption[] = [
  { value: 'any', label: '全部协议' },
  { value: 'tcp', label: 'TCP' },
  { value: 'udp', label: 'UDP' },
  { value: 'icmp', label: 'ICMP' }
]

const PF_PROTO_OPTIONS: CSelectOption[] = [
  { value: 'tcp', label: 'TCP' },
  { value: 'udp', label: 'UDP' }
]

function createBlankProfile(existingCount: number): EasyTierNetworkProfile {
  const shortId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : `net-${Date.now().toString(36)}`
  return {
    id: `mesh-${shortId}`,
    instanceName: `mesh-${existingCount + 1}`,
    hostname: '',
    dhcp: true,
    ipv4: '',
    networkLength: 24,
    ipv6: '',
    networkName: `demo-mesh-${existingCount + 1}`,
    networkSecret: '',
    peers: [],
    listeners: [
      'tcp://0.0.0.0:11010',
      'udp://0.0.0.0:11010',
      'wg://0.0.0.0:11011',
      'ws://0.0.0.0:11011/',
      'wss://0.0.0.0:11012/'
    ],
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
    vpnPortal: {
      enabled: false,
      wireguardListen: '0.0.0.0:22022',
      wireguardPrivateKey: '',
      clients: []
    },
    acl: {
      enabled: false,
      groupDeclares: [],
      groupMembers: [],
      chains: []
    },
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
  }
}

function splitLinesOrCommas(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\r\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  )
}

function buildSmoothAreaPaths(
  rawValues: number[],
  pointCap: number,
  width: number,
  height: number,
  maxVal: number
): { line: string; area: string; pts: Array<{ x: number; y: number }> } {
  const cap = Math.max(2, pointCap)
  const safeVals =
    rawValues.length >= cap
      ? rawValues.slice(-cap)
      : [...Array(cap - rawValues.length).fill(0), ...rawValues]
  const padTop = 8
  const padBottom = 4
  const minY = padTop
  const maxY = height - padBottom
  const plotH = Math.max(1, maxY - minY)
  const safeMax = Math.max(1024, maxVal)
  const clamp = (y: number) => Math.max(minY, Math.min(maxY, y))
  const pts = safeVals.map((val, idx) => ({
    x: (idx / Math.max(1, safeVals.length - 1)) * width,
    y: clamp(maxY - Math.max(0, Math.min(1, val / safeMax)) * plotH)
  }))
  if (pts.length === 0) return { line: '', area: '', pts: [] }
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[Math.min(pts.length - 1, i + 2)]
    const cp1x = p1.x + (p2.x - p0.x) / 6
    const cp1y = clamp(p1.y + (p2.y - p0.y) / 6)
    const cp2x = p2.x - (p3.x - p1.x) / 6
    const cp2y = clamp(p2.y - (p3.y - p1.y) / 6)
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`
  }
  const last = pts[pts.length - 1]
  return {
    line: d,
    area: `${d} L ${last.x.toFixed(2)} ${maxY.toFixed(2)} L ${pts[0].x.toFixed(2)} ${maxY.toFixed(2)} Z`,
    pts
  }
}

function QrPreviewSvg({ text }: { text: string }) {
  const qr = useMemo(() => encodeQrSvgMatrix(text), [text])
  if (!text.trim()) return null
  if (qr.truncated) {
    return (
      <div className="rounded-lg border border-[var(--amber-ink)]/30 bg-[var(--amber-bg)] px-3 py-2 text-[11px] text-[var(--amber-ink)]">
        当前 WireGuard 配置较长，超出单码容量上限；请直接复制或下载 `.conf` 文件导入客户端。
      </div>
    )
  }
  const pad = 2
  const viewSize = qr.size + pad * 2
  return (
    <svg
      viewBox={`0 0 ${viewSize} ${viewSize}`}
      className="w-40 h-40 rounded-lg bg-white p-1.5 border border-[var(--line)] shrink-0"
      role="img"
      aria-label="WireGuard 客户端配置二维码"
    >
      <rect x={0} y={0} width={viewSize} height={viewSize} fill="#ffffff" />
      {qr.modules.map((row, r) =>
        row.map((on, c) =>
          on ? (
            <rect key={`${r}-${c}`} x={c + pad} y={r + pad} width={1} height={1} fill="#111827" />
          ) : null
        )
      )}
    </svg>
  )
}

function overlayPingTextClass(state: { ok: boolean; text: string }): string {
  if (!state.ok) return 'text-[var(--red-ink)]'
  const match = state.text.match(/(\d+)/)
  const ms = match ? Number(match[1]) : 0
  if (ms <= 100) return 'text-[var(--green-ink)]'
  if (ms <= 250) return 'text-[var(--amber-ink)]'
  return 'text-[var(--red-ink)]'
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function EasyTierPanel({
  snap,
  draft,
  saving,
  setErrorMsg,
  onUpdateDraft,
  onSave,
  onApplySnapshot,
  onNotify,
  pingMode = 'icmp',
  setPingMode,
  pingPortText,
  setPingPortText,
  pingResults,
  pingingId,
  onPingPeer,
  onInstallEasytierNic,
  etNicBusy
}: EasyTierPanelProps) {
  const { openContextMenu } = useContextMenu()
  const [chartWindow, setChartWindow] = useState<'1m' | '1h' | '24h'>('1m')
  const [chartHoverIdx, setChartHoverIdx] = useState<number | null>(null)
  const [autostartBusy, setAutostartBusy] = useState(false)
  const networks = useMemo<EasyTierNetworkProfile[]>(() => {
    const list = draft.easytierNetworks ?? []
    return list.length > 0 ? list : [createBlankProfile(0)]
  }, [draft.easytierNetworks])

  const activeNetId = useMemo(() => {
    const wanted = draft.easytierActiveNetworkId
    if (wanted && networks.some((n) => n.id === wanted)) return wanted
    return networks[0].id
  }, [draft.easytierActiveNetworkId, networks])

  const activeNet = useMemo(
    () => networks.find((n) => n.id === activeNetId) ?? networks[0],
    [networks, activeNetId]
  )

  const instanceMap = useMemo(() => {
    const map = new Map<string, EasyTierInstanceRuntime>()
    for (const inst of snap?.easytierInstances ?? []) {
      map.set(inst.networkId, inst)
    }
    if (snap?.easytierConfigServerRuntime) {
      map.set(snap.easytierConfigServerRuntime.networkId, snap.easytierConfigServerRuntime)
    }
    return map
  }, [snap?.easytierConfigServerRuntime, snap?.easytierInstances])

  const externalInst = instanceMap.get('__external__') ?? null
  const configServerInst =
    snap?.easytierConfigServerRuntime ?? instanceMap.get('__config_server__') ?? null

  const [selectedRuntimeKey, setSelectedRuntimeKey] = useState<string>(() => {
    if (configServerInst?.running) return '__config_server__'
    if (externalInst?.running) return '__external__'
    return activeNet.id
  })
  const autoSelectedVirtualRef = useRef(
    Boolean(configServerInst?.running || externalInst?.running)
  )
  useEffect(() => {
    if (!autoSelectedVirtualRef.current) {
      if (configServerInst?.running) {
        autoSelectedVirtualRef.current = true
        setSelectedRuntimeKey('__config_server__')
      } else if (externalInst?.running) {
        autoSelectedVirtualRef.current = true
        setSelectedRuntimeKey('__external__')
      }
    } else if (
      (selectedRuntimeKey === '__config_server__' && !configServerInst?.running) ||
      (selectedRuntimeKey === '__external__' && !externalInst?.running)
    ) {
      setSelectedRuntimeKey(activeNet.id)
    } else if (
      selectedRuntimeKey !== '__config_server__' &&
      selectedRuntimeKey !== '__external__' &&
      selectedRuntimeKey !== activeNet.id
    ) {
      setSelectedRuntimeKey(activeNet.id)
    }
  }, [activeNet.id, configServerInst?.running, externalInst?.running, selectedRuntimeKey])

  const isVirtualRuntime =
    selectedRuntimeKey === '__config_server__' || selectedRuntimeKey === '__external__'
  const activeInst =
    selectedRuntimeKey === '__config_server__'
      ? (configServerInst?.running ? configServerInst : null)
      : selectedRuntimeKey === '__external__'
        ? (externalInst?.running ? externalInst : null)
        : (instanceMap.get(activeNet.id) ?? null)
  const activeRunning = Boolean(activeInst?.running)

  const [viewMode, setViewMode] = useState<'status' | 'edit'>(activeRunning ? 'status' : 'edit')
  const prevNetIdRef = useRef<string>(selectedRuntimeKey)
  const autoSwitchedToStatusRef = useRef(false)
  useEffect(() => {
    if (prevNetIdRef.current !== selectedRuntimeKey) {
      prevNetIdRef.current = selectedRuntimeKey
      setViewMode(activeRunning ? 'status' : 'edit')
    } else if (!autoSwitchedToStatusRef.current && activeRunning) {
      autoSwitchedToStatusRef.current = true
      setViewMode('status')
    }
  }, [selectedRuntimeKey, activeRunning])

  const [chartHistory, setChartHistory] = useState<Record<string, ThroughputPoint[]>>({})
  useEffect(() => {
    if (!activeInst?.running) return
    const key = selectedRuntimeKey
    setChartHistory((prev) => {
      const cur = prev[key] ?? []
      const next = [
        ...cur,
        { ts: Date.now(), upBps: activeInst.upBps, downBps: activeInst.downBps }
      ].slice(-60)
      return { ...prev, [key]: next }
    })
  }, [activeInst?.running, activeInst?.upBps, activeInst?.downBps, selectedRuntimeKey])

  const [busyAction, setBusyAction] = useState(false)
  const [showNodeDetail, setShowNodeDetail] = useState(false)
  const [showSecret, setShowSecret] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [showPortForwards, setShowPortForwards] = useState(false)
  const [showAcl, setShowAcl] = useState(false)

  const [newProfilePeer, setNewProfilePeer] = useState('')

  // Modals
  const [tomlModalOpen, setTomlModalOpen] = useState(false)
  const [tomlText, setTomlText] = useState('')
  const [tomlBusy, setTomlBusy] = useState(false)

  const [importModalOpen, setImportModalOpen] = useState(false)
  const [importFormat, setImportFormat] = useState<'toml' | 'cli'>('toml')
  const [importText, setImportText] = useState('')
  const [importBusy, setImportBusy] = useState(false)

  const [vpnModalOpen, setVpnModalOpen] = useState(false)
  const [vpnLoading, setVpnLoading] = useState(false)
  const [vpnStatus, setVpnStatus] = useState<EasyTierVpnPortalStatus | null>(null)
  const [vpnError, setVpnError] = useState<string | null>(null)

  const [eventsModalOpen, setEventsModalOpen] = useState(false)

  const [configServerOpen, setConfigServerOpen] = useState(false)
  const [configServerInput, setConfigServerInput] = useState(draft.easytierConfigServer ?? '')
  const [configServerBusy, setConfigServerBusy] = useState(false)

  const [releaseModalOpen, setReleaseModalOpen] = useState(false)
  const [releaseLoading, setReleaseLoading] = useState(false)
  const [releaseInstalling, setReleaseInstalling] = useState(false)
  const [releaseInfo, setReleaseInfo] = useState<EasyTierReleaseInfo | null>(null)
  const [releaseUseProxy, setReleaseUseProxy] = useState(true)

  // New ProxyNetwork / PortForward drafts
  const [newPf, setNewPf] = useState<EasyTierPortForwardRule>({
    proto: 'tcp',
    bindAddr: '127.0.0.1:8080',
    dstAddr: '10.144.144.50:80',
    comment: ''
  })
  const [newProxyNet, setNewProxyNet] = useState({ cidr: '', mappedCidr: '', allow: 'tcp,udp' })
  const [newVpnClient, setNewVpnClient] = useState({ name: '', virtualIp: '', groups: '' })

  const isActiveNetPersisted = Boolean(
    snap?.config.easytierNetworks?.some((n) => n.id === activeNet.id)
  )

  const handleInstantAutostart = async (checked: boolean) => {
    if (autostartBusy || saving || busyAction) return
    if (!isActiveNetPersisted) {
      onUpdateDraft((prev) => {
        const list = prev.easytierNetworks && prev.easytierNetworks.length > 0
          ? prev.easytierNetworks
          : [createBlankProfile(0)]
        return {
          ...prev,
          easytierNetworks: list.map((n) =>
            n.id === activeNet.id ? { ...n, autoStart: checked } : n
          )
        }
      })
      onNotify('info', '该网络尚未保存，已更新草稿；点击「保存并应用」后正式生效')
      return
    }
    setAutostartBusy(true)
    setErrorMsg(null)
    try {
      const next = await api.setOverlayAutostart('network', checked, activeNet.id)
      onApplySnapshot(next, false)
      // Preserve rawTomlOverride while updating autoStart in local draft without marking dirty
      onUpdateDraft(
        (prev) => {
          const list = prev.easytierNetworks && prev.easytierNetworks.length > 0
            ? prev.easytierNetworks
            : [createBlankProfile(0)]
          return {
            ...prev,
            easytierNetworks: list.map((n) =>
              n.id === activeNet.id ? { ...n, autoStart: checked } : n
            )
          }
        },
        false,
        false
      )
      onNotify(
        'ok',
        checked
          ? `已开启「${activeNet.instanceName || activeNet.networkName}」随软件自动启动`
          : `已关闭「${activeNet.instanceName || activeNet.networkName}」随软件自动启动`
      )
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrorMsg(msg)
      onNotify('err', msg)
    } finally {
      setAutostartBusy(false)
    }
  }

  const updateActiveNetwork = (fn: (prev: EasyTierNetworkProfile) => EasyTierNetworkProfile) => {
    onUpdateDraft((prev) => {
      const list = prev.easytierNetworks && prev.easytierNetworks.length > 0
        ? prev.easytierNetworks
        : [createBlankProfile(0)]
      const targetId = prev.easytierActiveNetworkId && list.some((n) => n.id === prev.easytierActiveNetworkId)
        ? prev.easytierActiveNetworkId
        : list[0].id
      const nextList = list.map((n) =>
        n.id === targetId ? { ...fn(n), rawTomlOverride: null } : n
      )
      const updated = nextList.find((n) => n.id === targetId) ?? nextList[0]
      return {
        ...prev,
        easytierActiveNetworkId: targetId,
        easytierNetworks: nextList,
        easytierNetworkName: updated.networkName,
        easytierNetworkSecret: updated.networkSecret,
        easytierIpv4: updated.ipv4,
        easytierPeers: updated.peers
      }
    })
  }

  const updateFlags = <K extends keyof EasyTierFlags>(key: K, val: EasyTierFlags[K]) => {
    updateActiveNetwork((n) => ({
      ...n,
      flags: { ...n.flags, [key]: val }
    }))
  }

  const handleCreateNetwork = () => {
    const fresh = createBlankProfile(networks.length)
    autoSelectedVirtualRef.current = true
    autoSwitchedToStatusRef.current = true
    prevNetIdRef.current = fresh.id
    onUpdateDraft((prev) => ({
      ...prev,
      easytierActiveNetworkId: fresh.id,
      easytierNetworks: [...(prev.easytierNetworks ?? []), fresh]
    }))
    setSelectedRuntimeKey(fresh.id)
    setViewMode('edit')
    onNotify('ok', `已创建新网络配置：${fresh.instanceName}`)
  }

  const handleDuplicateNetwork = () => {
    const shortId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().slice(0, 8)
        : `dup-${Date.now().toString(36)}`
    const clone: EasyTierNetworkProfile = {
      ...structuredClone(activeNet),
      id: `mesh-${shortId}`,
      instanceName: `${activeNet.instanceName || activeNet.networkName}-copy`,
      autoStart: false
    }
    autoSelectedVirtualRef.current = true
    autoSwitchedToStatusRef.current = true
    prevNetIdRef.current = clone.id
    onUpdateDraft((prev) => ({
      ...prev,
      easytierActiveNetworkId: clone.id,
      easytierNetworks: [...(prev.easytierNetworks ?? []), clone]
    }))
    setSelectedRuntimeKey(clone.id)
    setViewMode('edit')
    onNotify('ok', `已复制网络配置：${clone.instanceName}`)
  }

  const handleDeleteNetwork = () => {
    if (networks.length <= 1) {
      onNotify('info', '至少保留一个 EasyTier 网络配置')
      return
    }
    const deletedIdx = networks.findIndex((n) => n.id === activeNet.id)
    const remaining = networks.filter((n) => n.id !== activeNet.id)
    const fallbackIdx = deletedIdx > 0 ? deletedIdx - 1 : 0
    const fallbackNet = remaining[fallbackIdx] ?? remaining[0]
    const fallbackRunning = Boolean(instanceMap.get(fallbackNet.id)?.running)
    autoSelectedVirtualRef.current = true
    autoSwitchedToStatusRef.current = true
    prevNetIdRef.current = fallbackNet.id
    onUpdateDraft((prev) => ({
      ...prev,
      easytierActiveNetworkId: fallbackNet.id,
      easytierNetworks: remaining
    }))
    setSelectedRuntimeKey(fallbackNet.id)
    setViewMode(fallbackRunning ? 'status' : 'edit')
    onNotify('ok', `已删除网络配置：${activeNet.instanceName || activeNet.networkName}，已切换至 ${fallbackNet.instanceName || fallbackNet.networkName}`)
  }

  const handleToggleRunInstance = async () => {
    if (busyAction || saving || isVirtualRuntime) return
    setBusyAction(true)
    setErrorMsg(null)
    try {
      if (activeRunning) {
        const next = await api.stopEasytierInstance(activeNet.id)
        onApplySnapshot(next, false)
        onNotify('ok', `已停止 EasyTier 网络：${activeNet.instanceName || activeNet.networkName}`)
      } else {
        const savedOk = await onSave({
          ...draft,
          easytierActiveNetworkId: activeNet.id,
          easytierNetworks: networks
        })
        if (!savedOk) return
        const next = await api.startEasytierInstance(activeNet.id)
        onApplySnapshot(next, false)
        setViewMode('status')
        onNotify('ok', `已启动 EasyTier 网络：${activeNet.instanceName || activeNet.networkName}`)
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrorMsg(msg)
      onNotify('err', msg)
    } finally {
      setBusyAction(false)
    }
  }

  const handleOpenTomlEditor = async () => {
    setTomlBusy(true)
    setErrorMsg(null)
    try {
      const rendered = activeNet.rawTomlOverride?.trim()
        ? activeNet.rawTomlOverride
        : await api.renderEasytierToml(activeNet)
      setTomlText(rendered)
      setTomlModalOpen(true)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrorMsg(msg)
      onNotify('err', msg)
    } finally {
      setTomlBusy(false)
    }
  }

  const handleApplyTomlEditor = async () => {
    setTomlBusy(true)
    setErrorMsg(null)
    try {
      const parsed = await api.parseEasytierImport(tomlText, 'toml', activeNet)
      updateActiveNetwork(() => ({
        ...parsed,
        id: activeNet.id,
        rawTomlOverride: null
      }))
      setTomlModalOpen(false)
      onNotify('ok', 'TOML 配置已解析并回填到表单')
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrorMsg(msg)
      onNotify('err', msg)
    } finally {
      setTomlBusy(false)
    }
  }

  const handleApplyImport = async () => {
    if (!importText.trim()) return
    setImportBusy(true)
    setErrorMsg(null)
    try {
      const parsed = await api.parseEasytierImport(importText, importFormat, activeNet)
      updateActiveNetwork(() => ({
        ...parsed,
        id: activeNet.id,
        rawTomlOverride: null
      }))
      setImportModalOpen(false)
      setImportText('')
      onNotify('ok', `已成功导入 ${importFormat.toUpperCase()} 配置`)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrorMsg(msg)
      onNotify('err', msg)
    } finally {
      setImportBusy(false)
    }
  }

  const handleOpenVpnPortal = async () => {
    setVpnModalOpen(true)
    setVpnLoading(true)
    setVpnError(null)
    try {
      const res = await api.getEasytierVpnPortal(activeNet.id)
      setVpnStatus(res)
    } catch (e) {
      setVpnStatus(null)
      setVpnError(e instanceof Error ? e.message : String(e))
    } finally {
      setVpnLoading(false)
    }
  }

  const handleSaveConfigServer = async (disconnect = false) => {
    setConfigServerBusy(true)
    setErrorMsg(null)
    try {
      const next = disconnect || !configServerInput.trim()
        ? await api.stopEasytierConfigServer()
        : await api.startEasytierConfigServer(configServerInput.trim())
      onApplySnapshot(next, false)
      setConfigServerOpen(false)
      onNotify(
        'ok',
        disconnect || !configServerInput.trim() ? '已断开配置服务器' : '已连接配置服务器'
      )
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrorMsg(msg)
      onNotify('err', msg)
    } finally {
      setConfigServerBusy(false)
    }
  }

  const handleToggleRunMode = async () => {
    const cur = draft.easytierRunMode || 'normal'
    const nextMode = cur === 'normal' ? 'service' : cur === 'service' ? 'remote' : 'normal'
    const ok = await onSave({ ...draft, easytierRunMode: nextMode })
    if (!ok) return
    const label =
      nextMode === 'service'
        ? '服务模式 (PrismlineService)'
        : nextMode === 'remote'
          ? '远程模式 (只读 RPC 托管)'
          : '普通模式'
    onNotify('ok', `已切换为${label}`)
  }

  const handleCheckRelease = async (proxyFlag = releaseUseProxy) => {
    setReleaseModalOpen(true)
    setReleaseLoading(true)
    setErrorMsg(null)
    try {
      const info = await api.checkEasytierRelease(proxyFlag)
      setReleaseInfo(info)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrorMsg(msg)
      onNotify('err', msg)
    } finally {
      setReleaseLoading(false)
    }
  }

  const handleInstallRelease = async () => {
    if (!releaseInfo?.downloadUrl || !releaseInfo.assetName) return
    setReleaseInstalling(true)
    setErrorMsg(null)
    try {
      const ver = await api.installEasytierRelease({
        downloadUrl: releaseInfo.downloadUrl,
        assetName: releaseInfo.assetName,
        expectedSha256: releaseInfo.assetSha256,
        useProxy: releaseUseProxy
      })
      onNotify('ok', `EasyTier 内核已安装并校验完成 (${ver})`)
      setReleaseModalOpen(false)
      const fresh = await api.getOverlayMeshSnapshot()
      onApplySnapshot(fresh, false)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrorMsg(msg)
      onNotify('err', msg)
    } finally {
      setReleaseInstalling(false)
    }
  }

  const handleAddProfilePeer = () => {
    const val = newProfilePeer.trim()
    if (!val) return
    if (val.startsWith('-') || /[,\r\n\0\s]/.test(val) || !/^(tcp|udp|ws|wss|wg):\/\/.+/i.test(val)) {
      setErrorMsg('初始节点 URL 仅支持 tcp/udp/ws/wss/wg 协议，且不能以 - 开头或含空格/逗号')
      return
    }
    if (activeNet.peers.includes(val)) return
    updateActiveNetwork((n) => ({ ...n, peers: [...n.peers, val] }))
    setNewProfilePeer('')
  }

  const networkSelectOptions: CSelectOption[] = networks.map((n) => {
    const rt = instanceMap.get(n.id)
    return {
      value: n.id,
      label: n.instanceName || n.networkName || n.id,
      hint: n.id,
      badge: rt?.running ? '运行中' : '已停止'
    }
  })
  if (configServerInst?.running && !networkSelectOptions.some((o) => o.value === '__config_server__')) {
    networkSelectOptions.unshift({
      value: '__config_server__',
      label: '配置服务器托管网络',
      hint: configServerInst.rpcPort ? `RPC 127.0.0.1:${configServerInst.rpcPort}` : undefined,
      badge: '运行中'
    })
  }
  if (externalInst?.running && !networkSelectOptions.some((o) => o.value === '__external__')) {
    networkSelectOptions.unshift({
      value: '__external__',
      label:
        externalInst.runMode === 'remote'
          ? '远程 RPC 连接网络'
          : '外部运行中网络 (EasyTier)',
      hint: externalInst.rpcPort ? `RPC 127.0.0.1:${externalInst.rpcPort}` : undefined,
      badge: '运行中'
    })
  }

  const { chartCap, chartWindowSeries, chartTicks } = (() => {
    if (chartWindow === '1h') {
      const src = activeInst?.history1h ?? []
      return {
        chartCap: 60,
        chartWindowSeries: src.map((p) => ({ ts: p.tsMs, upBps: p.upBps, downBps: p.downBps })),
        chartTicks: ['-60 分钟', '-30 分钟', '现在']
      }
    }
    if (chartWindow === '24h') {
      const src = activeInst?.history24h ?? []
      return {
        chartCap: 96,
        chartWindowSeries: src.map((p) => ({ ts: p.tsMs, upBps: p.upBps, downBps: p.downBps })),
        chartTicks: ['-24 小时', '-12 小时', '现在']
      }
    }
    const backend1m = (activeInst?.history1m ?? []).map((p) => ({
      ts: p.tsMs,
      upBps: p.upBps,
      downBps: p.downBps
    }))
    const local1m = chartHistory[selectedRuntimeKey] ?? []
    const merged = backend1m.length >= local1m.length ? backend1m : local1m
    return {
      chartCap: 60,
      chartWindowSeries: merged,
      chartTicks: ['-60 秒', '-30 秒', '现在']
    }
  })()
  const series = chartWindowSeries.length > 0
    ? chartWindowSeries
    : [{ ts: Date.now(), upBps: activeInst?.upBps ?? 0, downBps: activeInst?.downBps ?? 0 }]
  const paddedSeries = (() => {
    const cap = Math.max(2, chartCap)
    if (series.length >= cap) return series.slice(-cap)
    const stepMs = chartWindow === '24h' ? 900_000 : chartWindow === '1h' ? 60_000 : 1000
    const firstTs = series[0]?.ts ?? Date.now()
    const padCount = cap - series.length
    const pads: ThroughputPoint[] = Array.from({ length: padCount }, (_, i) => ({
      ts: firstTs - (padCount - i) * stepMs,
      upBps: 0,
      downBps: 0
    }))
    return [...pads, ...series]
  })()
  const maxChartBps = Math.max(
    1024,
    ...series.map((p) => Math.max(p.upBps, p.downBps))
  ) * 1.15
  const upPaths = buildSmoothAreaPaths(
    paddedSeries.map((p) => p.upBps),
    chartCap,
    800,
    132,
    maxChartBps
  )
  const downPaths = buildSmoothAreaPaths(
    paddedSeries.map((p) => p.downBps),
    chartCap,
    800,
    132,
    maxChartBps
  )
  const hoverPt = chartHoverIdx !== null ? paddedSeries[chartHoverIdx] ?? null : null
  const hoverUpCoord = chartHoverIdx !== null ? upPaths.pts[chartHoverIdx] ?? null : null
  const hoverDownCoord = chartHoverIdx !== null ? downPaths.pts[chartHoverIdx] ?? null : null
  const hoverStepSecs = chartWindow === '24h' ? 900 : chartWindow === '1h' ? 60 : 1
  const hoverTimeText = hoverPt
    ? new Date(hoverPt.ts).toLocaleString('zh-CN', {
        hour12: false,
        ...(chartWindow === '24h' ? { month: '2-digit', day: '2-digit' } : {}),
        hour: '2-digit',
        minute: '2-digit',
        ...(chartWindow === '1m' ? { second: '2-digit' } : {})
      })
    : ''

  const externalEtPeers = (snap?.peers ?? []).filter((p) => p.provider === 'easytier')

  const flagGroups: Array<{
    title: string
    items: Array<{ key: keyof EasyTierFlags; label: string; hint?: string }>
  }> = [
    {
      title: '基础与虚拟网卡',
      items: [
        { key: 'enableEncryption', label: '启用加密' },
        { key: 'enableIpv6', label: '启用 IPv6' },
        { key: 'latencyFirst', label: '延迟优先' },
        { key: 'enableExitNode', label: '允许作为出口节点' },
        { key: 'noTun', label: '无 TUN 模式 (no_tun)' },
        { key: 'useSmoltcp', label: '用户态协议栈 (smoltcp)' },
        { key: 'acceptDns', label: 'MagicDNS (accept_dns)' },
        { key: 'privateMode', label: '私有模式' }
      ]
    },
    {
      title: 'P2P、打洞与中继',
      items: [
        { key: 'disableP2p', label: '禁用 P2P' },
        { key: 'p2pOnly', label: '仅允许 P2P' },
        { key: 'disableRelayData', label: '禁用数据中继' },
        { key: 'relayAllPeerRpc', label: '转发所有 RPC' },
        { key: 'disableUdpHolePunching', label: '禁用 UDP 打洞' },
        { key: 'disableTcpHolePunching', label: '禁用 TCP 打洞' },
        { key: 'disableSymHolePunching', label: '禁用对称打洞' },
        { key: 'disableUpnp', label: '禁用 UPnP' }
      ]
    },
    {
      title: '传输加速与多线',
      items: [
        { key: 'multiThread', label: '多线程转发' },
        { key: 'bindDevice', label: '绑定物理网卡' },
        { key: 'enableKcpProxy', label: '启用 KCP 代理' },
        { key: 'disableKcpInput', label: '拒绝 KCP 入站' },
        { key: 'disableRelayKcp', label: '禁用 KCP 中继' },
        { key: 'enableQuicProxy', label: '启用 QUIC 代理' },
        { key: 'disableQuicInput', label: '拒绝 QUIC 入站' },
        { key: 'disableRelayQuic', label: '禁用 QUIC 中继' },
        { key: 'proxyForwardBySystem', label: '系统转发子网代理' },
        { key: 'enableUdpBroadcastRelay', label: 'UDP 广播中继' },
        { key: 'enableUdpFec', label: 'UDP 前向纠错 (FEC)' }
      ]
    }
  ]

  return (
    <div className="space-y-4" data-testid="easytier-panel">
      {/* Multi-network selector + binary check bar */}
      <section className="sx-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
            <div className="min-w-[220px] max-w-[360px] flex-1">
              <CSelect
                value={selectedRuntimeKey}
                options={networkSelectOptions}
                onChange={(id) => {
                  setSelectedRuntimeKey(id)
                  if (id !== '__config_server__' && id !== '__external__') {
                    onUpdateDraft((prev) => ({ ...prev, easytierActiveNetworkId: id }))
                  } else {
                    setViewMode('status')
                  }
                }}
                ariaLabel="选择 EasyTier 网络"
                testId="easytier-network-select"
              />
            </div>
            <button
              type="button"
              className="sx-btn sx-btn-primary text-xs"
              onClick={handleCreateNetwork}
              data-testid="easytier-create-network-btn"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>创建新网络</span>
            </button>
            <button
              type="button"
              className="sx-btn text-xs"
              onClick={handleDuplicateNetwork}
              title="复制当前网络配置"
              aria-label="复制当前网络配置"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              className="sx-btn text-xs"
              onClick={handleDeleteNetwork}
              disabled={networks.length <= 1}
              title="删除当前网络配置"
              aria-label="删除当前网络配置"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-[11px] font-mono text-[var(--ink-2)]">
              <span>内核</span>
              <span>{snap?.easytierVersion || (snap?.detectedEasytierBin ? '已探测' : '未安装')}</span>
            </span>
            <button
              type="button"
              className="sx-btn text-xs"
              disabled={etNicBusy}
              onClick={onInstallEasytierNic}
              data-testid="easytier-install-nic-btn"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{etNicBusy ? '校验中...' : snap?.virtualNicStatus?.easytierDriverReady ? '验证虚拟网卡' : '安装虚拟网卡'}</span>
            </button>
            <button
              type="button"
              className="sx-btn text-xs"
              onClick={() => void handleCheckRelease()}
              data-testid="easytier-check-release-btn"
            >
              <Download className="w-3.5 h-3.5" />
              <span>检查/下载内核</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--line)]/70">
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedTabs<'status' | 'edit'>
              options={[
                { value: 'status', label: '网络状态', testId: 'easytier-view-status' },
                { value: 'edit', label: '编辑网络', testId: 'easytier-view-edit' }
              ]}
              value={viewMode}
              onChange={setViewMode}
              size="sm"
              variant="brand"
              ariaLabel="EasyTier 视图切换"
              testId="easytier-view-tabs"
            />
            <button
              type="button"
              className="sx-btn-sm h-8 min-h-0 px-2.5 text-xs inline-flex items-center gap-1.5"
              onClick={() => void handleToggleRunMode()}
              disabled={saving}
              data-testid="easytier-run-mode-btn"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>
                {draft.easytierRunMode === 'service'
                  ? '服务模式'
                  : draft.easytierRunMode === 'remote'
                    ? '远程模式'
                    : '普通模式'}
              </span>
            </button>
            <button
              type="button"
              className="sx-btn-sm h-8 min-h-0 px-2.5 text-xs inline-flex items-center gap-1.5"
              onClick={() => {
                setConfigServerInput(draft.easytierConfigServer ?? '')
                setConfigServerOpen(true)
              }}
              data-testid="easytier-config-server-btn"
            >
              <Server className="w-3.5 h-3.5" />
              <span>配置服务器</span>
              {snap?.easytierConfigServerRunning && (
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-[var(--green-ink)]" />
              )}
            </button>
            <div className="w-[126px] shrink-0">
              <CSelect
                value={draft.easytierLogLevel || 'info'}
                options={LOG_LEVEL_OPTIONS}
                onChange={(easytierLogLevel) => onUpdateDraft((prev) => ({ ...prev, easytierLogLevel }))}
                ariaLabel="EasyTier 日志级别"
                testId="easytier-log-level-select"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted)]">
            {!isVirtualRuntime && (
              <div className="h-8 px-2.5 rounded-[9px] border border-[var(--line)] bg-[var(--surface-2)]/70 inline-flex items-center gap-2 text-[11px] font-medium text-[var(--ink-2)] whitespace-nowrap">
                <ToggleSwitch
                  checked={Boolean(activeNet.autoStart)}
                  disabled={saving || busyAction || autostartBusy}
                  ariaLabel="随软件自动启动当前 EasyTier 网络"
                  testId="easytier-topbar-autostart-toggle"
                  onChange={(checked) => void handleInstantAutostart(checked)}
                />
                <span>随软件自启</span>
              </div>
            )}
            <span
              className={`h-8 inline-flex items-center gap-1 rounded-full px-2.5 font-medium whitespace-nowrap ${
                activeRunning
                  ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                  : 'bg-[var(--surface-2)] text-[var(--muted)]'
              }`}
            >
              {activeRunning
                ? `运行中${activeInst?.pid ? ` · PID ${activeInst.pid}` : activeInst?.rpcPort ? ` · RPC :${activeInst.rpcPort}` : ''}`
                : '已停止'}
            </span>
            {!isVirtualRuntime && (
              <button
                type="button"
                data-testid="easytier-topbar-run-btn"
                disabled={busyAction || saving}
                className={`sx-btn-sm h-8 min-h-0 px-3 text-[11px] whitespace-nowrap ${
                  activeRunning
                    ? 'border-[var(--red)]/35 bg-[var(--red-bg)] text-[var(--red-ink)]'
                    : 'sx-btn-primary'
                }`}
                onClick={() => void handleToggleRunInstance()}
              >
                {activeRunning ? (
                  <>
                    <Square className="w-3 h-3" />
                    <span>{busyAction ? '停止中...' : '停止网络'}</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3 h-3" />
                    <span>{busyAction ? '启动中...' : '启动网络'}</span>
                  </>
                )}
              </button>
            )}
            {snap?.detectedEasytierCliBin && (
              <span className="font-mono text-[10px]">CLI 就绪</span>
            )}
          </div>
        </div>
      </section>

      {/* View 1: Network Status */}
      {viewMode === 'status' && (
        <section
          className="sx-card p-4 space-y-4"
          data-testid="easytier-status-view"
          onContextMenu={(e) => {
            openContextMenu(e, [
              { kind: 'label', id: 'et-status-hdr', label: `EasyTier · ${activeNet.instanceName || activeNet.networkName}` },
              ...(!isVirtualRuntime
                ? [
                    {
                      id: 'et-ctx-toggle',
                      label: activeRunning ? '停止网络' : '启动网络',
                      icon: activeRunning ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />,
                      onSelect: () => void handleToggleRunInstance()
                    }
                  ]
                : []),
              {
                id: 'et-ctx-edit',
                label: '切换到编辑网络',
                onSelect: () => setViewMode('edit')
              },
              {
                id: 'et-ctx-vpn',
                label: '显示 VPN 门户配置',
                icon: <QrCode className="w-3.5 h-3.5" />,
                onSelect: () => void handleOpenVpnPortal()
              },
              {
                id: 'et-ctx-events',
                label: '显示事件日志',
                icon: <ScrollText className="w-3.5 h-3.5" />,
                onSelect: () => setEventsModalOpen(true)
              },
              { kind: 'separator', id: 'et-ctx-sep' },
              {
                id: 'et-ctx-new',
                label: '创建新网络',
                icon: <Plus className="w-3.5 h-3.5" />,
                onSelect: handleCreateNetwork
              },
              {
                id: 'et-ctx-dup',
                label: '复制当前网络配置',
                icon: <Copy className="w-3.5 h-3.5" />,
                onSelect: handleDuplicateNetwork
              }
            ])
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--ink)]">当前节点信息</h3>
              <p className="text-[11px] text-[var(--muted)] mt-0.5">
                {selectedRuntimeKey === '__config_server__'
                  ? '配置服务器托管网络（只读遥测）'
                  : selectedRuntimeKey === '__external__'
                    ? `${activeInst?.runMode === 'remote' ? '远程 RPC 连接网络' : '外部运行中网络 (EasyTier)'}（只读遥测）`
                    : `${activeNet.instanceName || activeNet.networkName} (${activeNet.id})`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
              <SegmentedTabs<'1m' | '1h' | '24h'>
                size="xs"
                ariaLabel="EasyTier 流量图时间窗口"
                testId="easytier-chart-window-tabs"
                value={chartWindow}
                onChange={setChartWindow}
                options={[
                  { value: '1m', label: '1分钟' },
                  { value: '1h', label: '1小时' },
                  { value: '24h', label: '24小时' }
                ]}
              />
              <span className="inline-flex items-center gap-1.5 text-[var(--green-ink)]">
                <span className="w-2 h-2 rounded-full bg-[var(--green-ink)]" />
                上传：{formatSpeed(activeInst?.upBps ?? 0)}
              </span>
              <span className="inline-flex items-center gap-1.5 text-[var(--brand-text)]">
                <span className="w-2 h-2 rounded-full bg-[var(--brand)]" />
                下载：{formatSpeed(activeInst?.downBps ?? 0)}
              </span>
            </div>
          </div>

          {activeInst?.lastError && !activeRunning && (
            <div
              role="alert"
              data-testid="easytier-last-error"
              className="rounded-xl border border-[var(--amber-line)] bg-[var(--amber-bg)] px-3 py-2 text-[11px] text-[var(--amber-ink)] break-words"
            >
              最近一次启动异常：{activeInst.lastError}
            </div>
          )}

          {/* Full-bleed Edge-to-Edge Live Throughput Chart with Interactive Hover Tooltip */}
          <div data-reorder-ignore="true" className="relative rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/45 overflow-hidden">
            <svg
              viewBox="0 0 800 132"
              preserveAspectRatio="none"
              data-testid="easytier-throughput-svg"
              className="w-full h-[132px] block cursor-crosshair"
              aria-label="EasyTier 实时上下行吞吐曲线"
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                if (rect.width <= 0 || paddedSeries.length === 0) return
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
                const idx = Math.round(ratio * (paddedSeries.length - 1))
                setChartHoverIdx(idx)
              }}
              onMouseLeave={() => setChartHoverIdx(null)}
            >
              <line x1="0" y1="33" x2="800" y2="33" stroke="var(--line)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
              <line x1="0" y1="66" x2="800" y2="66" stroke="var(--line)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
              <line x1="0" y1="99" x2="800" y2="99" stroke="var(--line)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
              <line x1="0" y1="128" x2="800" y2="128" stroke="var(--line)" vectorEffect="non-scaling-stroke" />
              {upPaths.area && <path d={upPaths.area} fill="var(--green-ink)" fillOpacity="0.16" />}
              {downPaths.area && <path d={downPaths.area} fill="var(--brand)" fillOpacity="0.16" />}
              {upPaths.line && <path d={upPaths.line} fill="none" stroke="var(--green-ink)" strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
              {downPaths.line && <path d={downPaths.line} fill="none" stroke="var(--brand)" strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
              {hoverUpCoord && (
                <>
                  <line
                    x1={hoverUpCoord.x}
                    y1="0"
                    x2={hoverUpCoord.x}
                    y2="132"
                    stroke="var(--ink-2)"
                    strokeOpacity="0.45"
                    strokeDasharray="3 3"
                    vectorEffect="non-scaling-stroke"
                  />
                  <circle cx={hoverUpCoord.x} cy={hoverUpCoord.y} r="3.5" fill="var(--surface)" stroke="var(--green-ink)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
                </>
              )}
              {hoverDownCoord && (
                <circle cx={hoverDownCoord.x} cy={hoverDownCoord.y} r="3.5" fill="var(--surface)" stroke="var(--brand)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
              )}
            </svg>
            {hoverPt && chartHoverIdx !== null && (
              <div
                data-testid="easytier-chart-tooltip"
                className={`pointer-events-none absolute top-2 z-10 min-w-[188px] rounded-xl border border-[var(--line-strong)] bg-[var(--popover-surface)] px-3 py-2 text-[11px] shadow-lg ${
                  chartHoverIdx < paddedSeries.length / 2 ? 'right-3' : 'left-3'
                }`}
                style={{ backdropFilter: 'var(--popover-blur)', WebkitBackdropFilter: 'var(--popover-blur)' }}
              >
                <div className="font-semibold text-[var(--ink)] mb-1 tabular-nums">{hoverTimeText}</div>
                <div className="flex items-center justify-between gap-3 text-[var(--ink-2)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[var(--green-ink)]" /> 上传
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatSpeed(hoverPt.upBps)} · {formatBytes(hoverPt.upBps * hoverStepSecs)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 text-[var(--ink-2)] mt-0.5">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[var(--brand)]" /> 下载
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatSpeed(hoverPt.downBps)} · {formatBytes(hoverPt.downBps * hoverStepSecs)}
                  </span>
                </div>
              </div>
            )}
            <div className="px-3 py-1.5 border-t border-[var(--line)]/60 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--muted)] tabular-nums">
              <span>{chartTicks[0]} · 累计上传 {formatBytes(activeInst?.txTotalBytes ?? 0)}</span>
              <span>{chartTicks[1]} · 峰值 {formatSpeed(maxChartBps / 1.15)}</span>
              <span>{chartTicks[2]} · 累计下载 {formatBytes(activeInst?.rxTotalBytes ?? 0)}</span>
            </div>
          </div>

          {/* Collapsible Node Detail */}
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/35">
            <button
              type="button"
              className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-[var(--ink-2)] bg-transparent border-0 cursor-pointer"
              aria-expanded={showNodeDetail}
              onClick={() => setShowNodeDetail((v) => !v)}
            >
              <span>显示节点详细信息</span>
              {showNodeDetail ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
            {showNodeDetail && (
              <div className="px-3 pb-3 pt-1 border-t border-[var(--line)]/60 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
                {activeInst?.nodeDetail ? (
                  <>
                    <div><span className="text-[var(--muted)]">Peer ID：</span><span className="font-mono">{activeInst.nodeDetail.peerId || '-'}</span></div>
                    <div><span className="text-[var(--muted)]">网卡名：</span><span className="font-mono">{activeInst.nodeDetail.devName || '-'}</span></div>
                    <div><span className="text-[var(--muted)]">虚拟 IPv4：</span><span className="font-mono">{activeInst.nodeDetail.virtualIpv4 || '-'}</span></div>
                    <div><span className="text-[var(--muted)]">虚拟 IPv6：</span><span className="font-mono">{activeInst.nodeDetail.virtualIpv6 || '-'}</span></div>
                    <div><span className="text-[var(--muted)]">公网 IP：</span><span className="font-mono">{activeInst.nodeDetail.publicIpv4 || activeInst.nodeDetail.publicIpv6 || '-'}</span></div>
                    <div><span className="text-[var(--muted)]">NAT (UDP/TCP)：</span><span className="font-mono">{activeInst.nodeDetail.udpNatType || '-'} / {activeInst.nodeDetail.tcpNatType || '-'}</span></div>
                    <div className="sm:col-span-2 lg:col-span-3">
                      <span className="text-[var(--muted)]">本地 IP：</span>
                      <span className="font-mono">{activeInst.nodeDetail.localIpv4s.join(', ') || '-'}</span>
                    </div>
                    <div className="sm:col-span-2 lg:col-span-3">
                      <span className="text-[var(--muted)]">监听地址：</span>
                      <span className="font-mono break-all">{activeInst.nodeDetail.listeners.join(', ') || '-'}</span>
                    </div>
                    <div className="sm:col-span-2 lg:col-span-3">
                      <span className="text-[var(--muted)]">代理网段：</span>
                      <span className="font-mono">{activeInst.nodeDetail.proxyCidrs.join(', ') || '无'}</span>
                    </div>
                  </>
                ) : (
                  <div className="text-[var(--muted)] col-span-full">当前实例未运行或暂无 RPC 节点详情。</div>
                )}
              </div>
            )}
          </div>

          {/* VPN Portal + Event Logs */}
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              className="sx-btn text-xs"
              onClick={() => void handleOpenVpnPortal()}
              data-testid="easytier-vpn-portal-btn"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>显示 VPN 门户配置</span>
            </button>
            <button
              type="button"
              className="sx-btn text-xs"
              onClick={() => setEventsModalOpen(true)}
              data-testid="easytier-events-btn"
            >
              <ScrollText className="w-3.5 h-3.5" />
              <span>显示事件日志</span>
            </button>
          </div>

          {/* 10-column EasyTier Peer Table */}
          <div className="space-y-2.5 pt-2 border-t border-[var(--line)]/70">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-semibold text-[var(--ink)]">节点信息</h4>
                <span className="inline-flex items-center rounded-full bg-[var(--brand-soft)] text-[var(--brand-text)] px-2 py-0.5 text-[11px] font-medium tabular-nums">
                  {activeInst?.peers.length ?? 0}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {setPingMode && (
                  <SegmentedTabs<'icmp' | 'tcp'>
                    size="xs"
                    ariaLabel="测速方式"
                    testId="overlay-ping-mode-tabs"
                    value={pingMode}
                    onChange={setPingMode}
                    options={[
                      { value: 'icmp', label: 'ICMP 延迟' },
                      { value: 'tcp', label: 'TCP 端口' }
                    ]}
                  />
                )}
                {pingMode === 'tcp' && (
                  <div className="flex items-center gap-1.5">
                    <label htmlFor="overlay-ping-port" className="text-[11px] text-[var(--muted)] whitespace-nowrap">
                      探测端口
                    </label>
                    <input
                      id="overlay-ping-port"
                      type="number"
                      min={1}
                      max={65535}
                      value={pingPortText}
                      onChange={(e) => setPingPortText(e.target.value)}
                      className="sx-input w-[76px] !min-h-[30px] h-[30px] py-0.5 text-xs tabular-nums"
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse min-w-[820px]">
                <thead>
                  <tr className="border-b border-[var(--line)] text-left text-[11px] text-[var(--muted)]">
                    <th className="py-2 pr-2 font-medium">虚拟IPv4地址</th>
                    <th className="py-2 px-2 font-medium">主机名</th>
                    <th className="py-2 px-2 font-medium">路由</th>
                    <th className="py-2 px-2 font-medium">协议</th>
                    <th className="py-2 px-2 font-medium">延迟</th>
                    <th className="py-2 px-2 font-medium">上传</th>
                    <th className="py-2 px-2 font-medium">下载</th>
                    <th className="py-2 px-2 font-medium">丢包率</th>
                    <th className="py-2 px-2 font-medium">NAT 类型</th>
                    <th className="py-2 px-2 font-medium">内核版本</th>
                    <th className="py-2 pl-2 font-medium text-right">测速</th>
                  </tr>
                </thead>
                <tbody>
                  {(activeInst?.peers ?? []).map((p) => {
                    const rowId = `et-${p.peerId || p.ipv4}`
                    const pingState = pingResults[rowId]
                    return (
                      <tr
                        key={rowId}
                        onContextMenu={(e) => {
                          openContextMenu(e, [
                            { kind: 'label', id: `et-peer-hdr-${rowId}`, label: `${p.hostname || p.ipv4} (${p.cidr || p.ipv4 || '-'})` },
                            ...(p.cost !== 'Local' && p.ipv4
                              ? [
                                  {
                                    id: `et-peer-ping-${rowId}`,
                                    label: pingMode === 'tcp' ? 'TCP 端口测速' : 'ICMP 延迟测速',
                                    icon: <Activity className="w-3.5 h-3.5" />,
                                    onSelect: () => void onPingPeer(rowId, p.ipv4)
                                  }
                                ]
                              : []),
                            {
                              id: `et-peer-ip-${rowId}`,
                              label: '复制虚拟 IP',
                              icon: <Copy className="w-3.5 h-3.5" />,
                              disabled: !p.ipv4 && !p.cidr,
                              onSelect: () => {
                                const val = p.ipv4 || p.cidr
                                void copyTextWithFallback(val).then((ok) => {
                                  if (ok) onNotify('ok', `已复制虚拟 IP：${val}`)
                                })
                              }
                            },
                            {
                              id: `et-peer-host-${rowId}`,
                              label: '复制主机名',
                              disabled: !p.hostname,
                              onSelect: () => {
                                void copyTextWithFallback(p.hostname).then((ok) => {
                                  if (ok) onNotify('ok', '已复制主机名')
                                })
                              }
                            },
                            {
                              id: `et-peer-detail-${rowId}`,
                              label: '复制链路详情',
                              onSelect: () => {
                                const info = `${p.hostname} | ${p.cidr || p.ipv4} | ${p.cost} | ${p.tunnelProto} | ${p.latMs} | NAT ${p.natType}`
                                void copyTextWithFallback(info).then((ok) => {
                                  if (ok) onNotify('ok', '已复制节点链路详情')
                                })
                              }
                            }
                          ])
                        }}
                        className="border-b border-[var(--line)]/60 last:border-b-0 hover:bg-[var(--surface-2)]/35 transition-colors"
                      >
                        <td className="py-2 pr-2 font-mono text-[var(--ink)]">{p.cidr || p.ipv4 || '-'}</td>
                        <td className="py-2 px-2 font-medium text-[var(--ink)]">{p.hostname || '-'}</td>
                        <td className="py-2 px-2 text-[var(--muted)]">{p.cost === 'Local' ? '本机' : p.cost || '-'}</td>
                        <td className="py-2 px-2 font-mono text-[var(--ink-2)]">{p.tunnelProto || '-'}</td>
                        <td className="py-2 px-2 tabular-nums text-[var(--ink-2)]">{p.latMs || '-'}</td>
                        <td className="py-2 px-2 tabular-nums text-[var(--ink-2)]">{p.txBytesText || '-'}</td>
                        <td className="py-2 px-2 tabular-nums text-[var(--ink-2)]">{p.rxBytesText || '-'}</td>
                        <td className="py-2 px-2 tabular-nums text-[var(--ink-2)]">{p.lossRate || '-'}</td>
                        <td className="py-2 px-2 text-[var(--muted)]">{p.natType || '-'}</td>
                        <td className="py-2 px-2 font-mono text-[var(--muted)]">{p.version || '-'}</td>
                        <td className="py-2 pl-2 text-right">
                          {p.cost === 'Local' || !p.ipv4 ? (
                            <span className="text-[11px] text-[var(--muted)]">-</span>
                          ) : (
                            <div className="inline-flex items-center gap-1.5">
                              {pingState && (
                                <span
                                  data-testid={`overlay-ping-result-${rowId}`}
                                  className={`text-[10px] tabular-nums ${overlayPingTextClass(pingState)}`}
                                >
                                  {pingState.text}
                                </span>
                              )}
                              <button
                                type="button"
                                data-testid={`overlay-ping-btn-${rowId}`}
                                className="sx-btn text-[11px] py-0.5 px-2"
                                disabled={pingingId === rowId}
                                onClick={() => void onPingPeer(rowId, p.ipv4)}
                              >
                                <Activity className="w-3 h-3" />
                                <span>{pingingId === rowId ? '探测中' : '测速'}</span>
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                  {(activeInst?.peers.length ?? 0) === 0 && (
                    <tr>
                      <td colSpan={11} className="py-6 text-center text-xs text-[var(--muted)]">
                        {activeRunning
                          ? '正在等待对等节点同步或 easytier-cli RPC 返回...'
                          : '当前实例未启动；点击下方「运行网络」启动后查看对等节点'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {externalEtPeers.length > 0 && (
              <div className="text-[11px] text-[var(--muted)] flex flex-wrap items-center gap-2 pt-1">
                <span>外部探测到 EasyTier 适配器：</span>
                {externalEtPeers.map((ep) => (
                  <span key={ep.id} className="font-mono rounded-md bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px]">
                    {ep.hostname} · {ep.virtualIp}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-center pt-2">
            <button
              type="button"
              disabled={busyAction || saving}
              onClick={() => void handleToggleRunInstance()}
              data-testid="easytier-run-toggle-btn"
              className={`sx-btn text-xs px-5 ${
                activeRunning
                  ? 'bg-[var(--red-solid)] text-white border-transparent hover:opacity-90'
                  : 'sx-btn-primary'
              }`}
            >
              {activeRunning ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{activeRunning ? '禁用网络' : '运行网络'}</span>
            </button>
          </div>
        </section>
      )}

      {/* View 2: Edit Network */}
      {viewMode === 'edit' && (
        <section className="sx-card p-4 space-y-4" data-testid="easytier-edit-view">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[var(--ink)]">编辑网络</h3>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="sx-btn text-xs"
                onClick={() => void handleOpenTomlEditor()}
                disabled={tomlBusy}
                data-testid="easytier-edit-toml-btn"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                <span>编辑为文件</span>
              </button>
              <button
                type="button"
                className="sx-btn text-xs"
                onClick={() => setImportModalOpen(true)}
                data-testid="easytier-import-btn"
              >
                <FileUp className="w-3.5 h-3.5" />
                <span>导入配置</span>
              </button>
              <button
                type="button"
                className="sx-btn sx-btn-primary text-xs"
                onClick={() => void onSave()}
                disabled={saving}
              >
                <Save className="w-3.5 h-3.5" />
                <span>保存配置</span>
              </button>
            </div>
          </div>

          {/* Basic Settings */}
          <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/30 p-3.5">
            <div className="text-xs font-semibold text-[var(--ink)]">基础设置</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="et-prof-ipv4" className="text-[11px] font-medium text-[var(--ink-2)]">
                    虚拟 IPv4 地址
                  </label>
                  <div className="inline-flex items-center gap-1.5 text-[11px] text-[var(--ink-2)]">
                    <ToggleSwitch
                      checked={activeNet.dhcp}
                      onChange={(dhcp) => updateActiveNetwork((n) => ({ ...n, dhcp }))}
                      ariaLabel="启用 DHCP 自动分配虚拟 IPv4"
                      testId="easytier-dhcp-toggle"
                    />
                    <span>DHCP</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="et-prof-ipv4"
                    type="text"
                    disabled={activeNet.dhcp}
                    value={activeNet.ipv4}
                    onChange={(e) => updateActiveNetwork((n) => ({ ...n, ipv4: e.target.value }))}
                    className="sx-input flex-1 text-xs font-mono disabled:opacity-55"
                    placeholder={activeNet.dhcp ? '由 DHCP 自动分配' : '10.144.144.2'}
                  />
                  <span className="text-xs text-[var(--muted)]">/</span>
                  <input
                    aria-label="子网掩码前缀长度"
                    type="number"
                    min={8}
                    max={32}
                    value={activeNet.networkLength}
                    onChange={(e) =>
                      updateActiveNetwork((n) => ({
                        ...n,
                        networkLength: Math.max(8, Math.min(32, Number(e.target.value) || 24))
                      }))
                    }
                    className="sx-input w-[64px] text-xs tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="et-prof-inst-name" className="block text-[11px] font-medium text-[var(--ink-2)] mb-1">
                  实例显示名称
                </label>
                <input
                  id="et-prof-inst-name"
                  type="text"
                  value={activeNet.instanceName}
                  onChange={(e) => updateActiveNetwork((n) => ({ ...n, instanceName: e.target.value }))}
                  className="sx-input w-full text-xs"
                  placeholder="demo-mesh"
                />
              </div>

              <div>
                <label htmlFor="et-prof-netname" className="block text-[11px] font-medium text-[var(--ink-2)] mb-1">
                  网络名称
                </label>
                <input
                  id="et-prof-netname"
                  type="text"
                  value={activeNet.networkName}
                  onChange={(e) => updateActiveNetwork((n) => ({ ...n, networkName: e.target.value }))}
                  className="sx-input w-full text-xs font-mono"
                  placeholder="demo-mesh"
                />
              </div>

              <div>
                <label htmlFor="et-prof-secret" className="block text-[11px] font-medium text-[var(--ink-2)] mb-1">
                  网络密码
                </label>
                <div className="relative flex items-center">
                  <input
                    id="et-prof-secret"
                    type={showSecret ? 'text' : 'password'}
                    value={activeNet.networkSecret}
                    onChange={(e) => updateActiveNetwork((n) => ({ ...n, networkSecret: e.target.value }))}
                    className="sx-input w-full text-xs font-mono pr-9"
                    placeholder="填写共享密钥"
                  />
                  <button
                    type="button"
                    aria-label={showSecret ? '隐藏网络密码' : '显示网络密码'}
                    onClick={() => setShowSecret((v) => !v)}
                    className="absolute right-1.5 p-1 rounded-md text-[var(--muted)] hover:text-[var(--ink)] border-0 bg-transparent cursor-pointer"
                  >
                    {showSecret ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>

            {/* Peers */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="et-prof-new-peer" className="text-[11px] font-medium text-[var(--ink-2)]">
                  初始节点（Peers）
                </label>
                <button
                  type="button"
                  className="text-[11px] text-[var(--brand-text)] bg-transparent border-0 cursor-pointer hover:underline"
                  onClick={() => {
                    const preset = 'tcp://public.easytier.top:11010'
                    if (!activeNet.peers.includes(preset)) {
                      updateActiveNetwork((n) => ({ ...n, peers: [...n.peers, preset] }))
                    }
                  }}
                >
                  + 填入官方公共节点示例
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  id="et-prof-new-peer"
                  type="text"
                  value={newProfilePeer}
                  onChange={(e) => setNewProfilePeer(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                      e.preventDefault()
                      handleAddProfilePeer()
                    }
                  }}
                  className="sx-input flex-1 min-w-[200px] text-xs font-mono"
                  placeholder="tcp://203.0.113.10:11010"
                />
                <button type="button" className="sx-btn text-xs" onClick={handleAddProfilePeer}>
                  <Plus className="w-3.5 h-3.5" />
                  <span>添加初始节点</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {activeNet.peers.map((peer) => (
                  <span
                    key={peer}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1 text-[11px] font-mono"
                  >
                    <span className="truncate max-w-[300px]">{peer}</span>
                    <button
                      type="button"
                      aria-label={`删除初始节点 ${peer}`}
                      onClick={() =>
                        updateActiveNetwork((n) => ({ ...n, peers: n.peers.filter((x) => x !== peer) }))
                      }
                      className="p-0.5 rounded hover:bg-[var(--red-bg)] hover:text-[var(--red-ink)] border-0 bg-transparent cursor-pointer text-[var(--muted)]"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <ToggleSwitch
                checked={activeNet.autoStart}
                disabled={saving || busyAction || autostartBusy}
                testId="easytier-edit-autostart-toggle"
                onChange={(checked) => void handleInstantAutostart(checked)}
                ariaLabel="应用启动时自动拉起该 EasyTier 网络"
              />
              <span className="text-[11px] text-[var(--ink-2)]">随 Prismline 自动启动该网络实例（即时生效）</span>
            </div>
          </div>

          {/* Collapsible Advanced Settings */}
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/25">
            <button
              type="button"
              className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-[var(--ink)] bg-transparent border-0 cursor-pointer"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((v) => !v)}
              data-testid="easytier-advanced-toggle"
            >
              <span>高级设置（监听 / 路由 / 子网代理 / VPN 门户 / Flags 矩阵）</span>
              {showAdvanced ? <ChevronDown className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            </button>
            {showAdvanced && (
              <div className="px-3.5 pb-4 pt-2 border-t border-[var(--line)]/70 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label htmlFor="et-hostname" className="block text-[11px] text-[var(--ink-2)] mb-1">主机名</label>
                    <input id="et-hostname" type="text" className="sx-input w-full text-xs" value={activeNet.hostname} onChange={(e) => updateActiveNetwork((n) => ({ ...n, hostname: e.target.value }))} placeholder="workstation" />
                  </div>
                  <div>
                    <label htmlFor="et-ipv6" className="block text-[11px] text-[var(--ink-2)] mb-1">虚拟 IPv6</label>
                    <input id="et-ipv6" type="text" className="sx-input w-full text-xs font-mono" value={activeNet.ipv6} onChange={(e) => updateActiveNetwork((n) => ({ ...n, ipv6: e.target.value }))} placeholder="fd00::2/64" />
                  </div>
                  <div>
                    <label htmlFor="et-socks5-proxy" className="block text-[11px] text-[var(--ink-2)] mb-1">SOCKS5 代理地址</label>
                    <input id="et-socks5-proxy" type="text" className="sx-input w-full text-xs font-mono" value={activeNet.socks5Proxy} onChange={(e) => updateActiveNetwork((n) => ({ ...n, socks5Proxy: e.target.value }))} placeholder="1080" />
                  </div>
                  <div>
                    <label htmlFor="et-rpc-port" className="block text-[11px] text-[var(--ink-2)] mb-1">RPC 端口（0 自动）</label>
                    <input id="et-rpc-port" type="number" min={0} max={65535} className="sx-input w-full text-xs tabular-nums" value={activeNet.rpcPortalPort} onChange={(e) => updateActiveNetwork((n) => ({ ...n, rpcPortalPort: Math.max(0, Math.min(65535, Number(e.target.value) || 0)) }))} />
                  </div>
                  <div>
                    <span className="block text-[11px] text-[var(--ink-2)] mb-1">默认隧道协议</span>
                    <CSelect value={activeNet.flags.defaultProtocol} options={PROTO_OPTIONS} onChange={(v) => updateFlags('defaultProtocol', v)} ariaLabel="默认隧道协议" />
                  </div>
                  <div>
                    <label htmlFor="et-dev-name" className="block text-[11px] text-[var(--ink-2)] mb-1">网卡名 (dev_name)</label>
                    <input id="et-dev-name" type="text" className="sx-input w-full text-xs font-mono" value={activeNet.flags.devName} onChange={(e) => updateFlags('devName', e.target.value)} placeholder="自动" />
                  </div>
                  <div>
                    <label htmlFor="et-mtu" className="block text-[11px] text-[var(--ink-2)] mb-1">MTU (576–1500)</label>
                    <input id="et-mtu" type="number" min={576} max={1500} className="sx-input w-full text-xs tabular-nums" value={activeNet.flags.mtu} onChange={(e) => updateFlags('mtu', Math.max(576, Math.min(1500, Number(e.target.value) || 1380)))} />
                  </div>
                  <div>
                    <span className="block text-[11px] text-[var(--ink-2)] mb-1">加密算法</span>
                    <CSelect value={activeNet.flags.encryptionAlgorithm} options={ENCRYPTION_OPTIONS} onChange={(v) => updateFlags('encryptionAlgorithm', v)} ariaLabel="加密算法" />
                  </div>
                  <div>
                    <span className="block text-[11px] text-[var(--ink-2)] mb-1">数据压缩</span>
                    <CSelect value={activeNet.flags.dataCompressAlgo} options={COMPRESS_OPTIONS} onChange={(v) => updateFlags('dataCompressAlgo', v)} ariaLabel="数据压缩算法" />
                  </div>
                  <div>
                    <label htmlFor="et-mt-count" className="block text-[11px] text-[var(--ink-2)] mb-1">工作线程数 (1–16)</label>
                    <input id="et-mt-count" type="number" min={1} max={16} className="sx-input w-full text-xs tabular-nums" value={activeNet.flags.multiThreadCount} onChange={(e) => updateFlags('multiThreadCount', Math.max(1, Math.min(16, Number(e.target.value) || 2)))} />
                  </div>
                  <div>
                    <label htmlFor="et-relay-wl" className="block text-[11px] text-[var(--ink-2)] mb-1">中继网络白名单</label>
                    <input id="et-relay-wl" type="text" className="sx-input w-full text-xs font-mono" value={activeNet.flags.relayNetworkWhitelist} onChange={(e) => updateFlags('relayNetworkWhitelist', e.target.value)} placeholder="*" />
                  </div>
                  <div>
                    <label htmlFor="et-recv-limit" className="block text-[11px] text-[var(--ink-2)] mb-1">接收限速 (bps, 0 不限)</label>
                    <input id="et-recv-limit" type="number" min={0} className="sx-input w-full text-xs tabular-nums" value={activeNet.flags.instanceRecvBpsLimit} onChange={(e) => updateFlags('instanceRecvBpsLimit', Math.max(0, Number(e.target.value) || 0))} />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="et-listeners" className="block text-[11px] text-[var(--ink-2)] mb-1">监听地址（每行或逗号分隔）</label>
                    <textarea id="et-listeners" rows={2} className="sx-input w-full text-xs font-mono" value={activeNet.listeners.join('\n')} onChange={(e) => updateActiveNetwork((n) => ({ ...n, listeners: splitLinesOrCommas(e.target.value) }))} />
                  </div>
                  <div>
                    <label htmlFor="et-mapped-listeners" className="block text-[11px] text-[var(--ink-2)] mb-1">公网映射地址 (mapped_listeners)</label>
                    <textarea id="et-mapped-listeners" rows={2} className="sx-input w-full text-xs font-mono" value={activeNet.mappedListeners.join('\n')} onChange={(e) => updateActiveNetwork((n) => ({ ...n, mappedListeners: splitLinesOrCommas(e.target.value) }))} placeholder="tcp://203.0.113.10:11010" />
                  </div>
                  <div>
                    <label htmlFor="et-routes" className="block text-[11px] text-[var(--ink-2)] mb-1">自定义路由 (routes)</label>
                    <textarea id="et-routes" rows={2} className="sx-input w-full text-xs font-mono" value={activeNet.routes.join('\n')} onChange={(e) => updateActiveNetwork((n) => ({ ...n, routes: splitLinesOrCommas(e.target.value) }))} />
                  </div>
                  <div>
                    <label htmlFor="et-exit-nodes" className="block text-[11px] text-[var(--ink-2)] mb-1">出口节点 (exit_nodes)</label>
                    <textarea id="et-exit-nodes" rows={2} className="sx-input w-full text-xs font-mono" value={activeNet.exitNodes.join('\n')} onChange={(e) => updateActiveNetwork((n) => ({ ...n, exitNodes: splitLinesOrCommas(e.target.value) }))} />
                  </div>
                  <div>
                    <label htmlFor="et-tcp-wl" className="block text-[11px] text-[var(--ink-2)] mb-1">TCP 端口白名单</label>
                    <input id="et-tcp-wl" type="text" className="sx-input w-full text-xs font-mono" value={activeNet.tcpWhitelist.join(',')} onChange={(e) => updateActiveNetwork((n) => ({ ...n, tcpWhitelist: splitLinesOrCommas(e.target.value) }))} placeholder="80,443" />
                  </div>
                  <div>
                    <label htmlFor="et-udp-wl" className="block text-[11px] text-[var(--ink-2)] mb-1">UDP 端口白名单</label>
                    <input id="et-udp-wl" type="text" className="sx-input w-full text-xs font-mono" value={activeNet.udpWhitelist.join(',')} onChange={(e) => updateActiveNetwork((n) => ({ ...n, udpWhitelist: splitLinesOrCommas(e.target.value) }))} placeholder="53,51820" />
                  </div>
                  <div className="md:col-span-2">
                    <label htmlFor="et-stun" className="block text-[11px] text-[var(--ink-2)] mb-1">自定义 STUN 服务器</label>
                    <input id="et-stun" type="text" className="sx-input w-full text-xs font-mono" value={activeNet.stunServers.join(',')} onChange={(e) => updateActiveNetwork((n) => ({ ...n, stunServers: splitLinesOrCommas(e.target.value) }))} placeholder="stun.example.com:3478" />
                  </div>
                </div>

                {/* Proxy Networks CRUD */}
                <div className="space-y-2 border-t border-[var(--line)]/60 pt-3">
                  <div className="text-xs font-medium text-[var(--ink)]">子网代理 (proxy_network)</div>
                  <div className="flex flex-wrap gap-2">
                    <input aria-label="子网代理 CIDR" type="text" className="sx-input text-xs font-mono flex-1 min-w-[140px]" placeholder="192.168.10.0/24" value={newProxyNet.cidr} onChange={(e) => setNewProxyNet((s) => ({ ...s, cidr: e.target.value }))} />
                    <input aria-label="映射网段" type="text" className="sx-input text-xs font-mono flex-1 min-w-[140px]" placeholder="映射 CIDR（可选）" value={newProxyNet.mappedCidr} onChange={(e) => setNewProxyNet((s) => ({ ...s, mappedCidr: e.target.value }))} />
                    <input aria-label="允许协议" type="text" className="sx-input text-xs font-mono w-[120px]" placeholder="tcp,udp" value={newProxyNet.allow} onChange={(e) => setNewProxyNet((s) => ({ ...s, allow: e.target.value }))} />
                    <button
                      type="button"
                      className="sx-btn text-xs"
                      onClick={() => {
                        const cidr = newProxyNet.cidr.trim()
                        if (!cidr.includes('/')) return
                        const item: EasyTierProxyNetwork = {
                          cidr,
                          mappedCidr: newProxyNet.mappedCidr.trim() || null,
                          allow: splitLinesOrCommas(newProxyNet.allow)
                        }
                        updateActiveNetwork((n) => ({ ...n, proxyNetworks: [...n.proxyNetworks, item] }))
                        setNewProxyNet({ cidr: '', mappedCidr: '', allow: 'tcp,udp' })
                      }}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>添加</span>
                    </button>
                  </div>
                  {activeNet.proxyNetworks.map((pn, idx) => (
                    <div key={`${pn.cidr}-${idx}`} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-mono">
                      <span>{pn.cidr}{pn.mappedCidr ? ` → ${pn.mappedCidr}` : ''} ({pn.allow.join(',') || 'all'})</span>
                      <button type="button" aria-label={`删除子网代理 ${pn.cidr}`} className="border-0 bg-transparent text-[var(--muted)] hover:text-[var(--red-ink)] cursor-pointer" onClick={() => updateActiveNetwork((n) => ({ ...n, proxyNetworks: n.proxyNetworks.filter((_, i) => i !== idx) }))}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                {/* VPN Portal Config */}
                <div className="space-y-2 border-t border-[var(--line)]/60 pt-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[var(--ink)]">VPN 门户 (WireGuard)</span>
                    <ToggleSwitch
                      checked={activeNet.vpnPortal.enabled}
                      onChange={(enabled) => updateActiveNetwork((n) => ({ ...n, vpnPortal: { ...n.vpnPortal, enabled } }))}
                      ariaLabel="启用 VPN 门户"
                    />
                  </div>
                  {activeNet.vpnPortal.enabled && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input aria-label="WireGuard 监听地址" type="text" className="sx-input text-xs font-mono" value={activeNet.vpnPortal.wireguardListen} onChange={(e) => updateActiveNetwork((n) => ({ ...n, vpnPortal: { ...n.vpnPortal, wireguardListen: e.target.value } }))} placeholder="0.0.0.0:22022" />
                        <input aria-label="WireGuard 私钥" type="password" className="sx-input text-xs font-mono" value={activeNet.vpnPortal.wireguardPrivateKey} onChange={(e) => updateActiveNetwork((n) => ({ ...n, vpnPortal: { ...n.vpnPortal, wireguardPrivateKey: e.target.value } }))} placeholder="留空由 EasyTier 自动生成" />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <input aria-label="客户端名称" type="text" className="sx-input text-xs flex-1 min-w-[110px]" placeholder="客户端名" value={newVpnClient.name} onChange={(e) => setNewVpnClient((s) => ({ ...s, name: e.target.value }))} />
                        <input aria-label="客户端虚拟 IP" type="text" className="sx-input text-xs font-mono flex-1 min-w-[140px]" placeholder="10.144.144.100/32" value={newVpnClient.virtualIp} onChange={(e) => setNewVpnClient((s) => ({ ...s, virtualIp: e.target.value }))} />
                        <input aria-label="客户端分组" type="text" className="sx-input text-xs flex-1 min-w-[100px]" placeholder="分组（逗号分隔）" value={newVpnClient.groups} onChange={(e) => setNewVpnClient((s) => ({ ...s, groups: e.target.value }))} />
                        <button
                          type="button"
                          className="sx-btn text-xs"
                          onClick={() => {
                            if (!newVpnClient.name.trim() || !newVpnClient.virtualIp.trim()) return
                            const c: EasyTierVpnPortalClient = {
                              name: newVpnClient.name.trim(),
                              virtualIp: newVpnClient.virtualIp.trim(),
                              groups: splitLinesOrCommas(newVpnClient.groups)
                            }
                            updateActiveNetwork((n) => ({
                              ...n,
                              vpnPortal: { ...n.vpnPortal, clients: [...n.vpnPortal.clients, c] }
                            }))
                            setNewVpnClient({ name: '', virtualIp: '', groups: '' })
                          }}
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>添加客户端</span>
                        </button>
                      </div>
                      {activeNet.vpnPortal.clients.map((c, idx) => (
                        <div key={`${c.name}-${idx}`} className="flex items-center justify-between rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-mono">
                          <span>{c.name} · {c.virtualIp}{c.groups.length ? ` [${c.groups.join(',')}]` : ''}</span>
                          <button type="button" aria-label={`删除客户端 ${c.name}`} className="border-0 bg-transparent text-[var(--muted)] hover:text-[var(--red-ink)] cursor-pointer" onClick={() => updateActiveNetwork((n) => ({ ...n, vpnPortal: { ...n.vpnPortal, clients: n.vpnPortal.clients.filter((_, i) => i !== idx) } }))}>
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Flags Matrix */}
                <div className="space-y-3 border-t border-[var(--line)]/60 pt-3">
                  {flagGroups.map((grp) => (
                    <div key={grp.title} className="space-y-2">
                      <div className="text-[11px] font-semibold text-[var(--muted)]">{grp.title}</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                        {grp.items.map((item) => (
                          <div key={item.key} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--line)]/80 bg-[var(--surface)] px-2.5 py-1.5">
                            <span className="text-[11px] text-[var(--ink-2)] truncate">{item.label}</span>
                            <ToggleSwitch
                              checked={Boolean(activeNet.flags[item.key])}
                              onChange={(v) => updateFlags(item.key, v as EasyTierFlags[typeof item.key])}
                              ariaLabel={item.label}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Collapsible Port Forwards */}
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/25">
            <button
              type="button"
              className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-[var(--ink)] bg-transparent border-0 cursor-pointer"
              aria-expanded={showPortForwards}
              onClick={() => setShowPortForwards((v) => !v)}
            >
              <span>端口转发（{activeNet.portForwards.length}）</span>
              {showPortForwards ? <ChevronDown className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            </button>
            {showPortForwards && (
              <div className="px-3.5 pb-3.5 pt-2 border-t border-[var(--line)]/70 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="w-[96px]">
                    <CSelect value={newPf.proto} options={PF_PROTO_OPTIONS} onChange={(proto) => setNewPf((s) => ({ ...s, proto }))} ariaLabel="转发协议" />
                  </div>
                  <input aria-label="本地绑定地址" type="text" className="sx-input text-xs font-mono flex-1 min-w-[140px]" placeholder="127.0.0.1:8080" value={newPf.bindAddr} onChange={(e) => setNewPf((s) => ({ ...s, bindAddr: e.target.value }))} />
                  <input aria-label="目标地址" type="text" className="sx-input text-xs font-mono flex-1 min-w-[140px]" placeholder="10.144.144.50:80" value={newPf.dstAddr} onChange={(e) => setNewPf((s) => ({ ...s, dstAddr: e.target.value }))} />
                  <input aria-label="转发备注" type="text" className="sx-input text-xs w-[120px]" placeholder="备注" value={newPf.comment} onChange={(e) => setNewPf((s) => ({ ...s, comment: e.target.value }))} />
                  <button
                    type="button"
                    className="sx-btn text-xs"
                    onClick={() => {
                      if (!newPf.bindAddr.trim() || !newPf.dstAddr.trim()) return
                      updateActiveNetwork((n) => ({
                        ...n,
                        portForwards: [...n.portForwards, { ...newPf, bindAddr: newPf.bindAddr.trim(), dstAddr: newPf.dstAddr.trim() }]
                      }))
                      setNewPf({ proto: 'tcp', bindAddr: '', dstAddr: '', comment: '' })
                    }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>添加</span>
                  </button>
                </div>
                {activeNet.portForwards.map((pf, idx) => (
                  <div key={`${pf.proto}-${pf.bindAddr}-${idx}`} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-mono">
                    <span>{pf.proto.toUpperCase()} {pf.bindAddr} → {pf.dstAddr}{pf.comment ? ` (${pf.comment})` : ''}</span>
                    <button type="button" aria-label={`删除端口转发 ${pf.bindAddr}`} className="border-0 bg-transparent text-[var(--muted)] hover:text-[var(--red-ink)] cursor-pointer" onClick={() => updateActiveNetwork((n) => ({ ...n, portForwards: n.portForwards.filter((_, i) => i !== idx) }))}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Collapsible ACL */}
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/25">
            <button
              type="button"
              className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-[var(--ink)] bg-transparent border-0 cursor-pointer"
              aria-expanded={showAcl}
              onClick={() => setShowAcl((v) => !v)}
              data-testid="easytier-acl-toggle"
            >
              <span className="inline-flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5" />
                访问控制 ACL（{activeNet.acl.chains.length} 链）
              </span>
              {showAcl ? <ChevronDown className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            </button>
            {showAcl && (
              <div className="px-3.5 pb-4 pt-2 border-t border-[var(--line)]/70 space-y-3" data-testid="easytier-acl-panel">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs text-[var(--ink-2)]">
                    <ToggleSwitch
                      checked={activeNet.acl.enabled}
                      onChange={(enabled) => updateActiveNetwork((n) => ({ ...n, acl: { ...n.acl, enabled } }))}
                      ariaLabel="启用 EasyTier ACL 访问控制"
                      testId="easytier-acl-enable-switch"
                    />
                    <span>启用 ACL (acl_v1)</span>
                  </div>
                  <button
                    type="button"
                    className="sx-btn text-xs"
                    onClick={() => {
                      const nextChain: EasyTierAclChain = {
                        name: `Chain-${activeNet.acl.chains.length + 1}`,
                        chainType: 'inbound',
                        enabled: true,
                        defaultAllow: true,
                        rules: []
                      }
                      updateActiveNetwork((n) => ({
                        ...n,
                        acl: { ...n.acl, enabled: true, chains: [...n.acl.chains, nextChain] }
                      }))
                    }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>新增规则链</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="et-acl-declares" className="block text-[11px] text-[var(--ink-2)] mb-1">声明组 (group.declares)</label>
                    <input id="et-acl-declares" type="text" className="sx-input w-full text-xs font-mono" value={activeNet.acl.groupDeclares.join(',')} onChange={(e) => updateActiveNetwork((n) => ({ ...n, acl: { ...n.acl, groupDeclares: splitLinesOrCommas(e.target.value) } }))} placeholder="admin,member" />
                  </div>
                  <div>
                    <label htmlFor="et-acl-members" className="block text-[11px] text-[var(--ink-2)] mb-1">本机所属组 (group.members)</label>
                    <input id="et-acl-members" type="text" className="sx-input w-full text-xs font-mono" value={activeNet.acl.groupMembers.join(',')} onChange={(e) => updateActiveNetwork((n) => ({ ...n, acl: { ...n.acl, groupMembers: splitLinesOrCommas(e.target.value) } }))} placeholder="member" />
                  </div>
                </div>

                {activeNet.acl.chains.map((chain, cIdx) => (
                  <div key={`${chain.name}-${cIdx}`} className="rounded-lg border border-[var(--line)] bg-[var(--surface)] p-3 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <input aria-label="规则链名称" type="text" className="sx-input text-xs w-[140px]" value={chain.name} onChange={(e) => updateActiveNetwork((n) => ({ ...n, acl: { ...n.acl, chains: n.acl.chains.map((c, i) => (i === cIdx ? { ...c, name: e.target.value } : c)) } }))} />
                      <div className="w-[140px]">
                        <CSelect value={chain.chainType} options={ACL_CHAIN_TYPES} onChange={(chainType) => updateActiveNetwork((n) => ({ ...n, acl: { ...n.acl, chains: n.acl.chains.map((c, i) => (i === cIdx ? { ...c, chainType } : c)) } }))} ariaLabel="规则链方向" />
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-2)]">
                        <ToggleSwitch checked={chain.defaultAllow} onChange={(defaultAllow) => updateActiveNetwork((n) => ({ ...n, acl: { ...n.acl, chains: n.acl.chains.map((c, i) => (i === cIdx ? { ...c, defaultAllow } : c)) } }))} ariaLabel="默认放行" />
                        默认放行
                      </span>
                      <button
                        type="button"
                        className="sx-btn text-[11px] py-1 px-2 ml-auto"
                        onClick={() => {
                          const newRule: EasyTierAclRule = {
                            name: `rule-${chain.rules.length + 1}`,
                            description: '',
                            priority: 100,
                            allow: true,
                            protocol: 'tcp',
                            ports: [],
                            sourceIps: [],
                            destinationIps: [],
                            sourceGroups: [],
                            destinationGroups: [],
                            stateful: true
                          }
                          updateActiveNetwork((n) => ({
                            ...n,
                            acl: {
                              ...n.acl,
                              chains: n.acl.chains.map((c, i) =>
                                i === cIdx ? { ...c, rules: [...c.rules, newRule] } : c
                              )
                            }
                          }))
                        }}
                      >
                        <Plus className="w-3 h-3" />
                        <span>加规则</span>
                      </button>
                      <button type="button" aria-label={`删除链 ${chain.name}`} className="border-0 bg-transparent text-[var(--muted)] hover:text-[var(--red-ink)] cursor-pointer" onClick={() => updateActiveNetwork((n) => ({ ...n, acl: { ...n.acl, chains: n.acl.chains.filter((_, i) => i !== cIdx) } }))}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {chain.rules.map((rule, rIdx) => (
                      <div key={`${rule.name}-${rIdx}`} className="grid grid-cols-1 sm:grid-cols-6 gap-1.5 items-center text-[11px] pt-1 border-t border-[var(--line)]/50">
                        <input aria-label="规则名" type="text" className="sx-input text-[11px]" value={rule.name} onChange={(e) => updateActiveNetwork((n) => ({ ...n, acl: { ...n.acl, chains: n.acl.chains.map((c, i) => (i === cIdx ? { ...c, rules: c.rules.map((r, j) => (j === rIdx ? { ...r, name: e.target.value } : r)) } : c)) } }))} placeholder="规则名" />
                        <CSelect value={rule.protocol || 'any'} options={ACL_PROTO_OPTIONS} onChange={(protocol) => updateActiveNetwork((n) => ({ ...n, acl: { ...n.acl, chains: n.acl.chains.map((c, i) => (i === cIdx ? { ...c, rules: c.rules.map((r, j) => (j === rIdx ? { ...r, protocol } : r)) } : c)) } }))} ariaLabel="规则协议" />
                        <input aria-label="端口" type="text" className="sx-input text-[11px] font-mono" value={rule.ports.join(',')} onChange={(e) => updateActiveNetwork((n) => ({ ...n, acl: { ...n.acl, chains: n.acl.chains.map((c, i) => (i === cIdx ? { ...c, rules: c.rules.map((r, j) => (j === rIdx ? { ...r, ports: splitLinesOrCommas(e.target.value) } : r)) } : c)) } }))} placeholder="端口 如 80,443" />
                        <input aria-label="源 IP" type="text" className="sx-input text-[11px] font-mono" value={rule.sourceIps.join(',')} onChange={(e) => updateActiveNetwork((n) => ({ ...n, acl: { ...n.acl, chains: n.acl.chains.map((c, i) => (i === cIdx ? { ...c, rules: c.rules.map((r, j) => (j === rIdx ? { ...r, sourceIps: splitLinesOrCommas(e.target.value) } : r)) } : c)) } }))} placeholder="源 CIDR" />
                        <input aria-label="目标 IP" type="text" className="sx-input text-[11px] font-mono" value={rule.destinationIps.join(',')} onChange={(e) => updateActiveNetwork((n) => ({ ...n, acl: { ...n.acl, chains: n.acl.chains.map((c, i) => (i === cIdx ? { ...c, rules: c.rules.map((r, j) => (j === rIdx ? { ...r, destinationIps: splitLinesOrCommas(e.target.value) } : r)) } : c)) } }))} placeholder="目标 CIDR" />
                        <div className="flex items-center justify-end gap-1.5">
                          <ToggleSwitch checked={rule.allow} onChange={(allow) => updateActiveNetwork((n) => ({ ...n, acl: { ...n.acl, chains: n.acl.chains.map((c, i) => (i === cIdx ? { ...c, rules: c.rules.map((r, j) => (j === rIdx ? { ...r, allow } : r)) } : c)) } }))} ariaLabel="允许动作" />
                          <span className="text-[10px]">{rule.allow ? '允许' : '拒绝'}</span>
                          <button type="button" aria-label={`删除规则 ${rule.name}`} className="border-0 bg-transparent text-[var(--muted)] hover:text-[var(--red-ink)] cursor-pointer" onClick={() => updateActiveNetwork((n) => ({ ...n, acl: { ...n.acl, chains: n.acl.chains.map((c, i) => (i === cIdx ? { ...c, rules: c.rules.filter((_, j) => j !== rIdx) } : c)) } }))}>
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-center pt-1">
            <button
              type="button"
              className="sx-btn sx-btn-primary text-xs px-6"
              disabled={busyAction || saving}
              onClick={() => void handleToggleRunInstance()}
            >
              <Play className="w-3.5 h-3.5" />
              <span>{activeRunning ? '已运行 · 重启请先在状态页禁用' : '运行网络 →'}</span>
            </button>
          </div>
        </section>
      )}

      {/* Modal: Edit as TOML */}
      <Modal
        open={tomlModalOpen}
        title="编辑为文件 (TOML)"
        subtitle={`${activeNet.instanceName || activeNet.networkName} · 应用后将解析回填到表单`}
        onClose={() => setTomlModalOpen(false)}
        widthClass="max-w-3xl"
        footer={
          <>
            <button type="button" className="sx-btn text-xs" onClick={() => setTomlModalOpen(false)}>取消</button>
            <button
              type="button"
              className="sx-btn sx-btn-primary text-xs"
              disabled={tomlBusy}
              onClick={() => void handleApplyTomlEditor()}
              data-testid="easytier-toml-apply-btn"
            >
              {tomlBusy ? '解析中...' : '解析并应用'}
            </button>
          </>
        }
      >
        <div data-testid="easytier-toml-modal">
          <CodeEditor
            ariaLabel="EasyTier TOML 配置编辑器"
            language="toml"
            value={tomlText}
            onChange={setTomlText}
            minRows={16}
            maxHeightClass="max-h-[60vh]"
            testId="easytier-toml-editor"
          />
        </div>
      </Modal>

      {/* Modal: Import TOML / CLI */}
      <Modal
        open={importModalOpen}
        title="导入 EasyTier 配置"
        subtitle="支持标准 TOML 文件内容或 easytier-core CLI 启动参数"
        onClose={() => setImportModalOpen(false)}
        widthClass="max-w-2xl"
        footer={
          <>
            <button type="button" className="sx-btn text-xs" onClick={() => setImportModalOpen(false)}>取消</button>
            <button type="button" className="sx-btn sx-btn-primary text-xs" disabled={importBusy || !importText.trim()} onClick={() => void handleApplyImport()}>
              {importBusy ? '导入中...' : '导入到当前网络'}
            </button>
          </>
        }
      >
        <div className="space-y-3" data-testid="easytier-import-modal">
          <SegmentedTabs<'toml' | 'cli'>
            options={[
              { value: 'toml', label: 'TOML 配置' },
              { value: 'cli', label: 'CLI 启动参数' }
            ]}
            value={importFormat}
            onChange={setImportFormat}
            size="sm"
            variant="brand"
            ariaLabel="导入格式"
          />
          <CodeEditor
            ariaLabel="导入配置内容"
            language="toml"
            value={importText}
            onChange={setImportText}
            minRows={10}
            placeholder={
              importFormat === 'toml'
                ? '[network_identity]\nnetwork_name = "demo-mesh"\nnetwork_secret = "demo-secret"'
                : 'easytier-core -i 10.144.144.2/24 --network-name demo-mesh -p tcp://203.0.113.10:11010'
            }
          />
        </div>
      </Modal>

      {/* Modal: VPN Portal */}
      <Modal
        open={vpnModalOpen}
        title="VPN 门户配置 (WireGuard)"
        subtitle={vpnStatus ? `${vpnStatus.vpnType} · 监听 ${vpnStatus.listener}` : '获取客户端配置文件与二维码'}
        onClose={() => setVpnModalOpen(false)}
        widthClass="max-w-2xl"
      >
        <div className="space-y-3" data-testid="easytier-vpn-portal-modal">
          {vpnLoading && <div className="text-xs text-[var(--muted)]">正在查询 VPN 门户状态...</div>}
          {vpnError && <div className="text-xs text-[var(--red-ink)]">{vpnError}</div>}
          {!vpnLoading && !vpnError && (vpnStatus?.clients.length ?? 0) === 0 && (
            <div className="text-xs text-[var(--muted)]">当前网络未配置或未检测到 WireGuard 门户客户端。</div>
          )}
          {(vpnStatus?.clients ?? []).map((client) => (
            <div key={client.name} className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/35 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[var(--ink)]">
                  {client.name} <span className="font-mono text-[var(--muted)] font-normal">({client.virtualIp})</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className="sx-btn text-[11px] py-1 px-2"
                    onClick={() => {
                      void copyTextWithFallback(client.clientConfig).then((ok) =>
                        onNotify(ok ? 'ok' : 'info', ok ? '已复制 WireGuard 配置' : '请手动复制配置')
                      )
                    }}
                  >
                    <Copy className="w-3 h-3" />
                    <span>复制</span>
                  </button>
                  <button
                    type="button"
                    className="sx-btn text-[11px] py-1 px-2"
                    onClick={() => downloadTextFile(`${client.name}.conf`, client.clientConfig)}
                  >
                    <Download className="w-3 h-3" />
                    <span>下载 .conf</span>
                  </button>
                </div>
              </div>
              {client.error ? (
                <div className="text-[11px] text-[var(--red-ink)]">{client.error}</div>
              ) : (
                <div className="flex flex-wrap gap-3 items-start">
                  <QrPreviewSvg text={client.clientConfig} />
                  <pre className="flex-1 min-w-[200px] rounded-lg border border-[var(--line)] bg-[var(--surface)] p-2.5 text-[11px] font-mono whitespace-pre-wrap break-all m-0">
                    {client.clientConfig}
                  </pre>
                </div>
              )}
            </div>
          ))}
        </div>
      </Modal>

      {/* Modal: Event Logs */}
      <Modal
        open={eventsModalOpen}
        title="EasyTier 事件日志"
        subtitle={`${activeNet.instanceName || activeNet.networkName} · 最近 ${activeInst?.events.length ?? 0} 条`}
        onClose={() => setEventsModalOpen(false)}
        widthClass="max-w-3xl"
        footer={
          <button
            type="button"
            className="sx-btn text-xs"
            onClick={() => {
              void copyTextWithFallback((activeInst?.events ?? []).join('\n')).then((ok) =>
                onNotify(ok ? 'ok' : 'info', ok ? '已复制事件日志' : '复制失败')
              )
            }}
          >
            <Copy className="w-3.5 h-3.5" />
            <span>复制全部日志</span>
          </button>
        }
      >
        <pre className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/55 p-3 text-[11px] font-mono whitespace-pre-wrap break-all max-h-[55vh] overflow-y-auto m-0">
          {(activeInst?.events ?? []).length > 0
            ? activeInst?.events.join('\n')
            : '暂无事件日志'}
        </pre>
      </Modal>

      {/* Modal: Config Server */}
      <Modal
        open={configServerOpen}
        title="配置服务器"
        subtitle={`本机 Machine ID：${draft.easytierMachineId || '自动生成'}`}
        onClose={() => setConfigServerOpen(false)}
        widthClass="max-w-md"
        footer={
          <>
            {snap?.easytierConfigServerRunning && (
              <button type="button" className="sx-btn text-xs" disabled={configServerBusy} onClick={() => void handleSaveConfigServer(true)}>
                断开
              </button>
            )}
            <button type="button" className="sx-btn text-xs" onClick={() => setConfigServerOpen(false)}>取消</button>
            <button
              type="button"
              className="sx-btn sx-btn-primary text-xs"
              disabled={configServerBusy}
              onClick={() => void handleSaveConfigServer(false)}
              data-testid="easytier-config-server-save-btn"
            >
              {configServerBusy ? '保存中...' : '保存'}
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs" data-testid="easytier-config-server-modal">
          <div>
            <label htmlFor="et-config-server-input" className="block text-[11px] font-medium text-[var(--ink-2)] mb-1">
              配置服务器地址
            </label>
            <input
              id="et-config-server-input"
              type="text"
              className="sx-input w-full text-xs font-mono"
              value={configServerInput}
              onChange={(e) => setConfigServerInput(e.target.value)}
              placeholder="udp://203.0.113.10:22020/demo"
            />
          </div>
          <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-2)]/50 p-2.5 space-y-1 text-[11px] text-[var(--muted)] leading-relaxed">
            <div>配置服务器地址支持以下格式：</div>
            <div className="font-mono text-[var(--ink-2)]">完整 URL：udp://203.0.113.10:22020/demo</div>
            <div className="font-mono text-[var(--ink-2)]">仅用户名：demo（使用官方服务器）</div>
            <div>留空：不连接配置服务器</div>
          </div>
        </div>
      </Modal>

      {/* Modal: EasyTier Binary Release */}
      <Modal
        open={releaseModalOpen}
        title="EasyTier 官方内核管理"
        subtitle="仅从 EasyTier/EasyTier 官方 GitHub Release 下载并校验 SHA-256"
        onClose={() => setReleaseModalOpen(false)}
        widthClass="max-w-lg"
        footer={
          <>
            <button type="button" className="sx-btn text-xs" onClick={() => setReleaseModalOpen(false)}>关闭</button>
            <button
              type="button"
              className="sx-btn sx-btn-primary text-xs"
              disabled={releaseLoading || releaseInstalling || !releaseInfo?.downloadUrl}
              onClick={() => void handleInstallRelease()}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{releaseInstalling ? '下载校验中...' : '下载并安装'}</span>
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-[var(--ink-2)]">经由本地代理下载</span>
            <ToggleSwitch
              checked={releaseUseProxy}
              onChange={(v) => {
                setReleaseUseProxy(v)
                void handleCheckRelease(v)
              }}
              ariaLabel="经由本地代理检查 EasyTier 更新"
            />
          </div>
          {releaseLoading && <div className="text-[var(--muted)]">正在查询官方 GitHub Release...</div>}
          {!releaseLoading && releaseInfo && (
            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/45 p-3 space-y-1.5 text-[11px]">
              <div><span className="text-[var(--muted)]">当前版本：</span><span className="font-mono">{releaseInfo.currentVersion || '未安装'}</span></div>
              <div><span className="text-[var(--muted)]">最新版本：</span><span className="font-mono font-semibold">{releaseInfo.latestVersion}</span></div>
              <div><span className="text-[var(--muted)]">安装包：</span><span className="font-mono">{releaseInfo.assetName || '无匹配架构'}</span></div>
              {releaseInfo.assetSha256 && (
                <div className="break-all"><span className="text-[var(--muted)]">SHA-256：</span><span className="font-mono">{releaseInfo.assetSha256}</span></div>
              )}
            </div>
          )}
        </div>
      </Modal>
    </div>
  )
}
