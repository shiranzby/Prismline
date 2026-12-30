import { Gauge, Play } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api, isTauriEnv } from '../services/api'
import { useAppStore } from '../store/useAppStore'
import type { BandwidthSpeedtestReport, BandwidthSpeedtestTick } from '../types/sparklex'
import { formatBytes } from '../utils/format'
import { CSelect } from './CSelect'
import { ToggleSwitch } from './ToggleSwitch'

export function BandwidthSpeedtestCard() {
  const settings = useAppStore((s) => s.settings)
  const notify = useAppStore((s) => s.notify)

  const [provider, setProvider] = useState<'cloudflare' | 'cloudflare_large' | 'custom'>('cloudflare')
  const [customDown, setCustomDown] = useState('')
  const [customUp, setCustomUp] = useState('')
  const [viaProxy, setViaProxy] = useState(true)
  const [running, setRunning] = useState(false)
  const [liveTicks, setLiveTicks] = useState<BandwidthSpeedtestTick[]>([])
  const [report, setReport] = useState<BandwidthSpeedtestReport | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!isTauriEnv() || !running) return
    let unlisten: (() => void) | null = null
    void import('@tauri-apps/api/event').then(({ listen }) => {
      void listen<BandwidthSpeedtestTick>('prismline://speedtest-tick', (ev) => {
        if (!ev.payload) return
        setLiveTicks((prev) => [...prev.slice(-80), ev.payload])
      }).then((fn) => {
        unlisten = fn
      })
    })
    return () => {
      if (unlisten) unlisten()
    }
  }, [running])

  const handleRun = async () => {
    setRunning(true)
    setError(null)
    setLiveTicks([])
    setReport(null)
    try {
      const res = await api.runBandwidthSpeedtest(
        provider,
        provider === 'custom' ? customDown : undefined,
        provider === 'custom' ? customUp : undefined,
        viaProxy,
        6
      )
      setReport(res)
      setLiveTicks(res.ticks)
      notify('ok', `带宽测速完成：↓ ${res.downloadMbps} Mbps / ↑ ${res.uploadMbps} Mbps`)
    } catch (e) {
      const msg = String(e)
      setError(msg)
      notify('err', msg)
    } finally {
      setRunning(false)
    }
  }

  const ticks = report?.ticks ?? liveTicks
  const chart = useMemo(() => {
    const w = 640
    const h = 88
    const maxV = Math.max(
      10,
      ...ticks.map((t) => Math.max(t.downloadMbps, t.uploadMbps))
    )
    const buildPath = (key: 'downloadMbps' | 'uploadMbps') => {
      const pts = ticks.filter((t) => (key === 'downloadMbps' ? t.phase === 'download' : t.phase === 'upload'))
      if (pts.length === 0) return ''
      const stride = pts.length > 1 ? w / (pts.length - 1) : 0
      return pts
        .map((p, idx) => {
          const x = idx * stride
          const y = h - 6 - ((p[key] / maxV) * (h - 14))
          return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`
        })
        .join(' ')
    }
    return {
      maxV,
      dlPath: buildPath('downloadMbps'),
      ulPath: buildPath('uploadMbps')
    }
  }, [ticks])

  return (
    <section className="sx-card p-4 space-y-3" data-testid="toolbox-speedtest-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
            <Gauge className="w-4 h-4 text-[var(--brand)]" />
            <span>真实吞吐带宽测速（下载 / 上传 / 抖动）</span>
          </h2>
          <p className="text-[11px] text-[var(--muted)] mt-0.5">
            实测真实带宽 Mbps 与 MB/s，实时绘制吞吐曲线，支持本机直连与代理通道对比
          </p>
        </div>
        <div className="sx-ctrl-pill-sm">
          <ToggleSwitch checked={viaProxy} onChange={setViaProxy} ariaLabel="经代理测速" />
          <span>经代理 :{settings?.mixedPort ?? 17890}</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="w-48 shrink-0">
          <CSelect
            value={provider}
            ariaLabel="测速源"
            options={[
              { value: 'cloudflare', label: 'Cloudflare (25MB)' },
              { value: 'cloudflare_large', label: 'Cloudflare 大文件 (50MB)' },
              { value: 'custom', label: '自定义 HTTPS 测速源' }
            ]}
            onChange={(v) => setProvider(v as 'cloudflare' | 'cloudflare_large' | 'custom')}
          />
        </div>
        <button
          type="button"
          disabled={running}
          onClick={() => void handleRun()}
          className="sx-btn sx-btn-primary text-xs shrink-0"
          data-testid="bandwidth-speedtest-run-btn"
        >
          <Play className={`w-3.5 h-3.5 ${running ? 'animate-pulse' : ''}`} />
          <span>{running ? '测速中...' : '开始真实带宽测速'}</span>
        </button>
      </div>

      {provider === 'custom' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            type="text"
            value={customDown}
            onChange={(e) => setCustomDown(e.target.value)}
            placeholder="自定义下载测速 URL（HTTPS）"
            className="sx-input text-xs font-mono"
          />
          <input
            type="text"
            value={customUp}
            onChange={(e) => setCustomUp(e.target.value)}
            placeholder="可选上传测速 URL（HTTPS）"
            className="sx-input text-xs font-mono"
          />
        </div>
      )}

      {error && (
        <div className="text-xs text-[var(--red-ink)] bg-[var(--red-bg)] px-3 py-2 rounded-lg">
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="sx-card-subtle p-2.5">
          <div className="text-[10px] text-[var(--muted)]">下载均值 / 峰值</div>
          <div className="text-sm font-bold text-[var(--brand-text)] num mt-0.5">
            {report ? `${report.downloadMbps} Mbps` : '—'}
          </div>
          <div className="text-[10px] text-[var(--muted)] num">
            {report ? `${(report.downloadMbps / 8).toFixed(1)} MB/s · 峰 ${report.peakDownloadMbps}` : '等待测速'}
          </div>
        </div>
        <div className="sx-card-subtle p-2.5">
          <div className="text-[10px] text-[var(--muted)]">上传均值 / 峰值</div>
          <div className="text-sm font-bold text-[var(--amber-ink)] num mt-0.5">
            {report ? `${report.uploadMbps} Mbps` : '—'}
          </div>
          <div className="text-[10px] text-[var(--muted)] num">
            {report ? `${(report.uploadMbps / 8).toFixed(1)} MB/s · 峰 ${report.peakUploadMbps}` : '等待测速'}
          </div>
        </div>
        <div className="sx-card-subtle p-2.5">
          <div className="text-[10px] text-[var(--muted)]">空闲延迟 / 抖动</div>
          <div className="text-sm font-bold text-[var(--ink)] num mt-0.5">
            {report?.latencyMs != null ? `${report.latencyMs} ms` : '—'}
          </div>
          <div className="text-[10px] text-[var(--muted)] num">
            {report?.jitterMs != null ? `抖动 ${report.jitterMs} ms` : '5 轮采样'}
          </div>
        </div>
        <div className="sx-card-subtle p-2.5">
          <div className="text-[10px] text-[var(--muted)]">流量消耗</div>
          <div className="text-sm font-bold text-[var(--ink)] num mt-0.5">
            {report ? formatBytes(report.downloadBytes + report.uploadBytes) : '—'}
          </div>
          <div className="text-[10px] text-[var(--muted)]">
            {report ? report.routeLabel : viaProxy ? '代理通道' : '直连通道'}
          </div>
        </div>
      </div>

      {ticks.length > 0 && (
        <div className="sx-card-subtle p-2.5 space-y-1">
          <div className="flex items-center justify-between text-[10px] text-[var(--muted)]">
            <span>实时吞吐曲线（峰值刻度 {Math.round(chart.maxV)} Mbps）</span>
            <span className="inline-flex items-center gap-2">
              <span className="text-[var(--brand-text)]">● 下载</span>
              <span className="text-[var(--amber-ink)]">● 上传</span>
            </span>
          </div>
          <svg viewBox="0 0 640 88" className="w-full h-20" preserveAspectRatio="none">
            <line x1="0" y1="82" x2="640" y2="82" stroke="var(--line)" strokeWidth="1" />
            {chart.dlPath && (
              <path d={chart.dlPath} fill="none" stroke="var(--brand)" strokeWidth="2.2" vectorEffect="non-scaling-stroke" />
            )}
            {chart.ulPath && (
              <path d={chart.ulPath} fill="none" stroke="var(--amber)" strokeWidth="2.2" vectorEffect="non-scaling-stroke" />
            )}
          </svg>
        </div>
      )}
    </section>
  )
}
