import { ArrowRight, Play, Route } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, isTauriEnv } from '../services/api'
import { useAppStore } from '../store/useAppStore'
import type { RouteTraceHop, RouteTraceReport } from '../types/sparklex'
import { ToggleSwitch } from './ToggleSwitch'

const PRESETS = ['1.1.1.1', '8.8.8.8', 'github.com', '223.5.5.5']

function carrierBadgeClass(tag: string): string {
  if (/CN2|9929|CMIN2/i.test(tag)) {
    return 'bg-[var(--green-bg)] text-[var(--green-ink)] border-[var(--green)]/30'
  }
  if (/163|4837|9808|CMI/i.test(tag)) {
    return 'bg-[var(--amber-bg)] text-[var(--amber-ink)] border-[var(--amber)]/30'
  }
  return 'bg-[var(--brand-soft)] text-[var(--brand-text)] border-[var(--brand-line)]'
}

export function RouteTraceCard() {
  const notify = useAppStore((s) => s.notify)
  const [target, setTarget] = useState('1.1.1.1')
  const [viaProxyGeo, setViaProxyGeo] = useState(true)
  const [running, setRunning] = useState(false)
  const [liveHops, setLiveHops] = useState<RouteTraceHop[]>([])
  const [report, setReport] = useState<RouteTraceReport | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!isTauriEnv() || !running) return
    let unlisten: (() => void) | null = null
    void import('@tauri-apps/api/event').then(({ listen }) => {
      void listen<RouteTraceHop>('prismline://route-trace-hop', (ev) => {
        if (!ev.payload) return
        setLiveHops((prev) => {
          const next = [...prev.filter((h) => h.hop !== ev.payload.hop), ev.payload]
          next.sort((a, b) => a.hop - b.hop)
          return next
        })
      }).then((fn) => {
        unlisten = fn
      })
    })
    return () => {
      if (unlisten) unlisten()
    }
  }, [running])

  const handleRun = async () => {
    const clean = target.trim()
    if (!clean) {
      notify('err', '请输入有效的目标域名或公网 IP')
      return
    }
    setRunning(true)
    setError(null)
    setLiveHops([])
    setReport(null)
    try {
      const res = await api.runRouteTrace(clean, 20, viaProxyGeo)
      setReport(res)
      setLiveHops(res.hops)
      notify('ok', `已完成到 ${res.target} 的路由追踪（${res.hops.length} 跳）`)
    } catch (e) {
      const msg = String(e)
      setError(msg)
      notify('err', msg)
    } finally {
      setRunning(false)
    }
  }

  const displayedHops = report?.hops ?? liveHops

  return (
    <section className="sx-card p-4 space-y-3" data-testid="toolbox-route-trace-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
            <Route className="w-4 h-4 text-[var(--brand)]" />
            <span>来回程路由追踪与运营商线路识别</span>
          </h2>
          <p className="text-[11px] text-[var(--muted)] mt-0.5">
            调用系统 tracert 逐跳探测去程并解析 Geo/ASN，识别 CN2 GIA / 9929 / CMIN2 / 163 / 4837 / CMI 骨干特征
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="sx-ctrl-pill-sm">
            <ToggleSwitch
              checked={viaProxyGeo}
              onChange={setViaProxyGeo}
              ariaLabel="经代理补全跳点归属"
            />
            <span>经代理查 Geo/ASN</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setTarget(p)}
            className={`px-2 py-0.5 rounded-full text-[11px] border cursor-pointer transition-colors ${
              target === p
                ? 'bg-[var(--brand-soft)] border-[var(--brand-line)] text-[var(--brand-text)] font-medium'
                : 'bg-[var(--surface-2)] border-[var(--line)] text-[var(--muted)] hover:text-[var(--ink)]'
            }`}
          >
            {p}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !running) void handleRun()
          }}
          placeholder="输入目标域名或公网 IP（如 1.1.1.1）"
          aria-label="路由追踪目标"
          className="sx-input flex-1 min-w-[200px] text-xs font-mono"
        />
        <button
          type="button"
          disabled={running}
          onClick={() => void handleRun()}
          className="sx-btn sx-btn-primary text-xs shrink-0"
          data-testid="route-trace-run-btn"
        >
          <Play className={`w-3.5 h-3.5 ${running ? 'animate-pulse' : ''}`} />
          <span>{running ? '追踪中...' : '开始路由追踪'}</span>
        </button>
      </div>

      {error && (
        <div className="text-xs text-[var(--red-ink)] bg-[var(--red-bg)] px-3 py-2 rounded-lg">
          {error}
        </div>
      )}

      {report && (
        <div className="sx-card-subtle p-3 space-y-1.5 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-[var(--ink)]">{report.outboundSummary}</span>
            <span className="text-[11px] text-[var(--muted)] num">· 耗时 {report.elapsedMs} ms</span>
          </div>
          {report.carrierChain.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {report.carrierChain.map((tag, idx) => (
                <span key={tag} className="inline-flex items-center gap-1">
                  {idx > 0 && <ArrowRight className="w-3 h-3 text-[var(--muted)]" />}
                  <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${carrierBadgeClass(tag)}`}>
                    {tag}
                  </span>
                </span>
              ))}
            </div>
          )}
          <div className="text-[11px] text-[var(--muted)] leading-relaxed">{report.returnRouteNote}</div>
        </div>
      )}

      {displayedHops.length > 0 && (
        <div className="overflow-x-auto max-h-64 overflow-y-auto rounded-lg border border-[var(--line)]">
          <table className="w-full text-[11px] border-collapse">
            <thead className="sticky top-0 bg-[var(--surface-solid)] border-b border-[var(--line)] text-[var(--muted)]">
              <tr>
                <th className="py-1.5 px-2 text-left w-10">#</th>
                <th className="py-1.5 px-2 text-left">IP 地址</th>
                <th className="py-1.5 px-2 text-right">平均延迟</th>
                <th className="py-1.5 px-2 text-left">线路特征</th>
                <th className="py-1.5 px-2 text-left">ASN / 归属地</th>
              </tr>
            </thead>
            <tbody>
              {displayedHops.map((h) => (
                <tr key={h.hop} className="border-b border-[var(--line)]/60 last:border-b-0">
                  <td className="py-1.5 px-2 font-mono text-[var(--muted)] num">{h.hop}</td>
                  <td className="py-1.5 px-2 font-mono text-[var(--ink)]">{h.ip || (h.timeout ? '* * *' : '—')}</td>
                  <td className="py-1.5 px-2 text-right font-mono num">
                    {h.avgRttMs != null ? `${h.avgRttMs} ms` : h.timeout ? '超时' : '—'}
                  </td>
                  <td className="py-1.5 px-2">
                    {h.carrierTag ? (
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${carrierBadgeClass(h.carrierTag)}`}>
                        {h.carrierTag}
                      </span>
                    ) : (
                      <span className="text-[var(--muted)]">—</span>
                    )}
                  </td>
                  <td className="py-1.5 px-2 text-[var(--muted)] truncate max-w-[260px]" title={`${h.asn} ${h.org} ${h.location}`.trim()}>
                    {[h.asn, h.location || h.org].filter(Boolean).join(' · ') || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
