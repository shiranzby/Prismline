import type { CustomizerItemDef } from '../components/ModuleCustomizerPopover'

export const LOG_FIELD_DEFS: ReadonlyArray<CustomizerItemDef> = [
  { id: 'time', label: '时间' },
  { id: 'source', label: '来源 (CORE/APP)' },
  { id: 'level', label: '级别' },
  { id: 'protocol', label: '协议 ([TCP]/[UDP])' },
  { id: 'src', label: '源地址 / 进程名' },
  { id: 'arrow', label: '方向箭头 (-->)' },
  { id: 'dst', label: '目标地址' },
  { id: 'rule', label: '命中规则' },
  { id: 'processPath', label: '进程完整路径' },
  { id: 'group', label: '策略组' },
  { id: 'node', label: '出口节点' }
]

export const DEFAULT_LOG_VISIBLE_FIELDS: string[] = [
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
]

export interface StructuredCoreLog {
  protocol?: string
  src?: string
  dst?: string
  rule?: string
  processPath?: string
  group?: string
  node?: string
  detail?: string
}

/**
 * Parses standard Mihomo connection log messages such as:
 *   [TCP] 127.0.0.1:54321(chrome.exe) --> example.com:443 match DomainSuffix(example.com) using PROXY[SG-01]
 *   [UDP] 127.0.0.1:12345 --> 1.1.1.1:53 match GeoIP(cn) using DIRECT
 *   [TCP] 127.0.0.1:54321 --> example.com:443 match ProcessPath(C:\App\foo.exe) using PROXY[US-01]
 */
export function parseStructuredCoreLog(message: string): StructuredCoreLog | null {
  const m = message.match(
    /^\[(TCP|UDP|DNS|ICMP)\]\s+(\S+?)(?:\(([^)]*)\))?\s+(-->)\s+(\S+)\s+(?:match|using)\s+(.+)$/i
  )
  if (!m) return null

  const protocol = m[1].toUpperCase()
  const srcAddr = m[2]
  const srcProc = m[3]?.trim()
  const src = srcProc ? `${srcAddr}(${srcProc})` : srcAddr
  const dst = m[5]
  const tail = m[6].trim()

  let rule: string | undefined
  let processPath: string | undefined
  let usingPart = tail

  const usingIdx = tail.lastIndexOf(' using ')
  if (usingIdx >= 0) {
    rule = tail.slice(0, usingIdx).trim()
    usingPart = tail.slice(usingIdx + ' using '.length).trim()
  }

  if (rule) {
    const ppMatch = rule.match(/ProcessPath\((.+)\)$/i)
    if (ppMatch) {
      processPath = ppMatch[1].trim()
    }
  } else if (/\s+match\s+/i.test(message)) {
    rule = usingPart
    usingPart = ''
  }

  let group: string | undefined
  let node: string | undefined
  if (usingPart) {
    const bracketMatch = usingPart.match(/^([^\[\]]+)\[(.+)\]$/)
    if (bracketMatch) {
      group = bracketMatch[1].trim()
      node = bracketMatch[2].trim()
    } else {
      group = usingPart
    }
  }

  return {
    protocol,
    src,
    dst,
    rule,
    processPath,
    group,
    node
  }
}

export function getRuleKindColorClass(kind: string): string {
  const upper = kind.trim().toUpperCase()
  if (upper.startsWith('PROCESS-')) {
    return 'bg-[var(--brand-soft)] text-[var(--brand-text)] border border-[var(--brand-line)]'
  }
  if (upper === 'DOMAIN-SUFFIX' || upper === 'DOMAIN') {
    return 'bg-[var(--green-bg)] text-[var(--green-ink)] border border-[var(--green)]/30'
  }
  if (upper === 'DOMAIN-KEYWORD' || upper === 'DOMAIN-REGEX' || upper === 'GEOSITE') {
    return 'bg-[var(--secondary-soft)] text-[var(--secondary-text)] border border-[var(--secondary)]/30'
  }
  if (upper.startsWith('IP-CIDR') || upper === 'SRC-IP-CIDR' || upper === 'GEOIP') {
    return 'bg-[var(--amber-bg)] text-[var(--amber-ink)] border border-[var(--amber)]/35'
  }
  if (upper === 'DST-PORT' || upper === 'SRC-PORT' || upper === 'NETWORK') {
    return 'bg-[var(--surface-2)] text-[var(--ink)] border border-[var(--line-strong)]'
  }
  if (upper === 'MATCH') {
    return 'bg-[var(--red-bg)] text-[var(--red-ink)] border border-[var(--red)]/30'
  }
  return 'bg-[var(--surface-2)] text-[var(--ink-2)] border border-[var(--line)]'
}
