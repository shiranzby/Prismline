import type { OverlayMeshConfig } from '../types/sparklex'

export function isTailscaleCidr(cidr: string): boolean {
  const [ipStr, pfxStr] = cidr.trim().split('/')
  const pfx = Number(pfxStr)
  if (!Number.isInteger(pfx)) return false
  if (ipStr.includes(':')) {
    return pfx >= 48 && ipStr.toLowerCase().startsWith('fd7a:115c:a1e0:')
  }
  const oct = ipStr.split('.').map(Number)
  return oct.length === 4 && pfx >= 10 && oct[0] === 100 && oct[1] >= 64 && oct[1] <= 127
}

export function isEasytierDomain(raw: string): boolean {
  const t = raw.trim().toLowerCase()
  const bare = t.startsWith('+.') ? t.slice(2) : t.startsWith('.') ? t.slice(1) : t
  return bare === 'et.net' || bare.endsWith('.et.net')
}

export function getEffectiveEasytierCidrs(cfg: OverlayMeshConfig): string[] {
  if (cfg.easytierCidrs && cfg.easytierCidrs.length > 0) return cfg.easytierCidrs
  return cfg.virtualCidrs.filter((c) => !isTailscaleCidr(c))
}

export function getEffectiveTailscaleCidrs(cfg: OverlayMeshConfig): string[] {
  if (cfg.tailscaleCidrs && cfg.tailscaleCidrs.length > 0) return cfg.tailscaleCidrs
  return cfg.virtualCidrs.filter((c) => isTailscaleCidr(c))
}

export function getEffectiveEasytierDomains(cfg: OverlayMeshConfig): string[] {
  if (cfg.easytierDomains && cfg.easytierDomains.length > 0) return cfg.easytierDomains
  return cfg.meshDomains.filter((d) => isEasytierDomain(d))
}

export function getEffectiveTailscaleDomains(cfg: OverlayMeshConfig): string[] {
  if (cfg.tailscaleDomains && cfg.tailscaleDomains.length > 0) return cfg.tailscaleDomains
  return cfg.meshDomains.filter((d) => !isEasytierDomain(d))
}

export function filterOverlayRulesByProvider(
  rules: string[],
  filter: 'all' | 'easytier' | 'tailscale',
  cfg?: OverlayMeshConfig | null
): string[] {
  if (filter === 'all') return rules
  const etCidrs = new Set((cfg ? getEffectiveEasytierCidrs(cfg) : []).map((c) => c.toLowerCase()))
  const tsCidrs = new Set((cfg ? getEffectiveTailscaleCidrs(cfg) : []).map((c) => c.toLowerCase()))
  const etDoms = new Set(
    (cfg ? getEffectiveEasytierDomains(cfg) : []).map((d) => d.trim().toLowerCase().replace(/^\+?\./, ''))
  )
  const tsDoms = new Set(
    (cfg ? getEffectiveTailscaleDomains(cfg) : []).map((d) => d.trim().toLowerCase().replace(/^\+?\./, ''))
  )

  return rules.filter((line) => {
    const low = line.toLowerCase()
    const parts = line.split(',')
    const kind = (parts[0] ?? '').trim().toUpperCase()
    const payload = (parts[1] ?? '').trim().toLowerCase()
    const target = (parts[2] ?? '').trim()

    if (kind === 'PROCESS-NAME') {
      const isTs = payload.startsWith('tailscale')
      return filter === 'tailscale' ? isTs : !isTs
    }
    if (filter === 'easytier') {
      if (target === '_sx_overlay_easytier') return true
      if (kind.startsWith('IP-CIDR')) return etCidrs.has(payload) || (!tsCidrs.has(payload) && !isTailscaleCidr(payload))
      if (kind === 'DOMAIN-SUFFIX') return etDoms.has(payload) || (!tsDoms.has(payload) && isEasytierDomain(payload))
      return low.includes('easytier')
    }
    // tailscale
    if (target === '_sx_overlay_easytier') return false
    if (kind.startsWith('IP-CIDR')) return tsCidrs.has(payload) || isTailscaleCidr(payload)
    if (kind === 'DOMAIN-SUFFIX') return tsDoms.has(payload) || !isEasytierDomain(payload)
    return low.includes('tailscale')
  })
}
