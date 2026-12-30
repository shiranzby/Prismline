import { Globe, Plus, RefreshCw, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../services/api'
import { useAppStore } from '../store/useAppStore'
import {
  DEFAULT_GITHUB_MIRROR_PREFIXES,
  type CoreReleaseCheck,
  type MirrorProbeResult,
  type UnifiedUpdateCheckResult
} from '../types/sparklex'
import { openExternalUrl } from '../utils/openExternalUrl'
import { CSelect } from './CSelect'
import { SegmentedTabs } from './SegmentedTabs'
import { ToggleSwitch } from './ToggleSwitch'

export function UpdateCenterPanel() {
  const settings = useAppStore((s) => s.settings)
  const patchSettings = useAppStore((s) => s.patchSettings)
  const refreshCore = useAppStore((s) => s.refreshCore)
  const notify = useAppStore((s) => s.notify)

  const [updateChannel, setUpdateChannel] = useState<'stable' | 'alpha'>('stable')
  const [updateUseProxy, setUpdateUseProxy] = useState(false)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [releaseCheck, setReleaseCheck] = useState<CoreReleaseCheck | null>(null)
  const [releaseCheckErr, setReleaseCheckErr] = useState<string | null>(null)
  const [updatingCore, setUpdatingCore] = useState(false)
  const [coreUpdateMsg, setCoreUpdateMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const [appReleaseCheck, setAppReleaseCheck] = useState<CoreReleaseCheck | null>(null)
  const [checkingAppRelease, setCheckingAppRelease] = useState(false)
  const [appReleaseErr, setAppReleaseErr] = useState<string | null>(null)

  const [unifiedResult, setUnifiedResult] = useState<UnifiedUpdateCheckResult | null>(null)
  const [checkingAll, setCheckingAll] = useState(false)
  const [mirrorProbes, setMirrorProbes] = useState<MirrorProbeResult[]>([])
  const [probingMirrors, setProbingMirrors] = useState(false)
  const [newMirrorDraft, setNewMirrorDraft] = useState('')
  const reqSeqRef = useRef(0)
  const appSeqRef = useRef(0)
  const allSeqRef = useRef(0)
  const mirrorSeqRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const mirrorMode = settings?.githubMirrorMode ?? 'auto'
  const prefixes = useMemo(
    () =>
      settings?.githubMirrorPrefixes && settings.githubMirrorPrefixes.length > 0
        ? settings.githubMirrorPrefixes
        : DEFAULT_GITHUB_MIRROR_PREFIXES,
    [settings?.githubMirrorPrefixes]
  )

  const handleAddMirror = () => {
    const clean = newMirrorDraft.trim()
    if (!clean) return
    if (!/^https:\/\/\S+$/i.test(clean)) {
      notify('err', '镜像前缀必须以 https:// 开头')
      return
    }
    const normalized = clean.endsWith('/') ? clean : `${clean}/`
    if (prefixes.includes(normalized)) {
      setNewMirrorDraft('')
      return
    }
    void patchSettings({ githubMirrorPrefixes: [...prefixes, normalized] })
      .then(() => {
        setNewMirrorDraft('')
        notify('ok', '已添加 GitHub 镜像前缀')
      })
      .catch(() => undefined)
  }

  const handleRemoveMirror = (target: string) => {
    void patchSettings({ githubMirrorPrefixes: prefixes.filter((x) => x !== target) }).catch(
      () => undefined
    )
  }

  const handleProbeMirrors = async () => {
    const seq = ++mirrorSeqRef.current
    setProbingMirrors(true)
    try {
      const results = await api.testGithubMirrors()
      if (!mountedRef.current || seq !== mirrorSeqRef.current) return
      setMirrorProbes(results)
      const okCount = results.filter((r) => r.reachable).length
      notify('info', `镜像探测完成：${okCount} / ${results.length} 可达`)
    } catch (e) {
      if (!mountedRef.current || seq !== mirrorSeqRef.current) return
      notify('err', `镜像探测失败：${String(e)}`)
    } finally {
      if (mountedRef.current && seq === mirrorSeqRef.current) setProbingMirrors(false)
    }
  }

  const handleCheckAll = async () => {
    const seq = ++allSeqRef.current
    setCheckingAll(true)
    try {
      const res = await api.checkAllUpdates(updateUseProxy)
      if (!mountedRef.current || seq !== allSeqRef.current) return
      setUnifiedResult(res)
      if (res.app) setAppReleaseCheck(res.app)
      if (res.mihomo) setReleaseCheck(res.mihomo)
      notify('ok', '已完成三端版本统一检测')
    } catch (e) {
      if (!mountedRef.current || seq !== allSeqRef.current) return
      notify('err', `统一检测失败：${String(e)}`)
    } finally {
      if (mountedRef.current && seq === allSeqRef.current) setCheckingAll(false)
    }
  }

  const handleCheckMihomo = () => {
    const seq = ++reqSeqRef.current
    setCheckingUpdate(true)
    setReleaseCheckErr(null)
    void api
      .checkMihomoUpdate(updateChannel, updateUseProxy)
      .then((res) => {
        if (!mountedRef.current || seq !== reqSeqRef.current) return
        setReleaseCheck(res)
        notify(
          res.hasUpdate ? 'info' : 'ok',
          res.hasUpdate
            ? `发现新版本 ${res.latestVersion}`
            : res.channel === 'alpha'
              ? `已获取 Alpha 滚动构建信息 (${res.latestVersion})`
              : `当前已是最新 (${res.latestVersion})`
        )
      })
      .catch((e) => {
        if (!mountedRef.current || seq !== reqSeqRef.current) return
        setReleaseCheckErr(String(e))
      })
      .finally(() => {
        if (mountedRef.current && seq === reqSeqRef.current) setCheckingUpdate(false)
      })
  }

  const handleCheckApp = () => {
    const seq = ++appSeqRef.current
    setCheckingAppRelease(true)
    setAppReleaseErr(null)
    void api
      .checkAppRelease(updateUseProxy)
      .then((res) => {
        if (!mountedRef.current || seq !== appSeqRef.current) return
        setAppReleaseCheck(res)
      })
      .catch((e) => {
        if (!mountedRef.current || seq !== appSeqRef.current) return
        setAppReleaseErr(String(e))
      })
      .finally(() => {
        if (mountedRef.current && seq === appSeqRef.current) setCheckingAppRelease(false)
      })
  }

  const probeByPrefix = useMemo(() => {
    const map = new Map<string, MirrorProbeResult>()
    for (const r of mirrorProbes) map.set(r.prefix, r)
    return map
  }, [mirrorProbes])

  return (
    <div className="space-y-4" data-testid="update-center-panel">
      {/* GitHub Mirror Acceleration */}
      <section className="sx-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
              <Globe className="w-4 h-4 text-[var(--brand)]" />
              <span>GitHub 下载镜像加速策略</span>
            </h2>
            <p className="text-xs text-[var(--muted)] mt-0.5">
              同时作用于 Prismline 应用、Mihomo 内核与 EasyTier 内核的版本检查与在线下载
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="sx-btn text-xs"
              disabled={probingMirrors}
              data-testid="settings-probe-mirrors-btn"
              onClick={() => void handleProbeMirrors()}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${probingMirrors ? 'animate-spin' : ''}`} />
              <span>{probingMirrors ? '测速中...' : '检测镜像连通'}</span>
            </button>
            <button
              type="button"
              className="sx-btn text-xs"
              onClick={() =>
                void patchSettings({
                  githubMirrorPrefixes: [...DEFAULT_GITHUB_MIRROR_PREFIXES]
                }).then(() => notify('ok', '已恢复默认镜像列表'))
              }
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>恢复默认</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
          <div>
            <label className="block text-xs text-[var(--muted)] mb-1">拉取路由策略</label>
            <CSelect
              ariaLabel="GitHub 镜像策略"
              value={mirrorMode}
              options={[
                { value: 'auto', label: '自动回退（本地代理 → 镜像 → 直连）' },
                { value: 'mirror_first', label: '镜像优先' },
                { value: 'direct', label: '仅直连 GitHub' },
                { value: 'proxy_only', label: '仅经本地代理' }
              ]}
              onChange={(v) =>
                void patchSettings({
                  githubMirrorMode: v as 'auto' | 'mirror_first' | 'direct' | 'proxy_only'
                }).catch(() => undefined)
              }
            />
          </div>
          <div className="flex items-center gap-2 pt-5">
            <ToggleSwitch
              checked={updateUseProxy}
              ariaLabel="检查更新时通过本地代理"
              onChange={setUpdateUseProxy}
            />
            <span className="text-xs text-[var(--ink-2)]">检查时优先尝试本地代理端口</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            className="sx-input text-xs font-mono flex-1"
            placeholder="添加 HTTPS 镜像前缀，例如 https://ghfast.top/"
            value={newMirrorDraft}
            onChange={(e) => setNewMirrorDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                handleAddMirror()
              }
            }}
          />
          <button type="button" className="sx-btn text-xs shrink-0" onClick={handleAddMirror}>
            <Plus className="w-3.5 h-3.5" />
            <span>添加镜像</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {prefixes.map((prefix) => {
            const p = probeByPrefix.get(prefix)
            return (
              <div
                key={prefix}
                className="sx-card-subtle px-3 py-2 flex items-center justify-between gap-2 text-xs"
              >
                <span className="font-mono text-[11px] truncate text-[var(--ink)]">{prefix}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {p && (
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono ${
                        p.reachable
                          ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                          : 'bg-[var(--red-bg)] text-[var(--red-ink)]'
                      }`}
                    >
                      {p.reachable ? `${p.latencyMs ?? 0}ms` : p.error || '不可达'}
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={`移除镜像 ${prefix}`}
                    className="p-1 rounded hover:bg-[var(--soft)] text-[var(--muted)] hover:text-[var(--red-ink)] border-0 bg-transparent cursor-pointer"
                    onClick={() => handleRemoveMirror(prefix)}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Unified Update Center */}
      <section className="sx-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[var(--brand)]" />
            <h2 className="text-sm font-semibold text-[var(--ink)]">三端统一更新中心</h2>
          </div>
          <button
            type="button"
            disabled={checkingAll}
            data-testid="settings-check-all-updates-btn"
            className="sx-btn sx-btn-primary text-xs"
            onClick={() => void handleCheckAll()}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingAll ? 'animate-spin' : ''}`} />
            <span>{checkingAll ? '检测中...' : '一键检查全部更新'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          {/* App Card */}
          <div className="sx-card-subtle p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[var(--ink)]">Prismline 客户端</div>
              <button
                type="button"
                data-testid="settings-check-app-release-btn"
                disabled={checkingAppRelease}
                className="sx-btn-sm text-[11px]"
                onClick={handleCheckApp}
              >
                <RefreshCw className={`w-3 h-3 ${checkingAppRelease ? 'animate-spin' : ''}`} />
                <span>检测</span>
              </button>
            </div>
            {appReleaseErr && (
              <div role="alert" className="text-[11px] text-[var(--red-ink)]">{appReleaseErr}</div>
            )}
            {appReleaseCheck ? (
              <div data-testid="settings-app-release-status" className="space-y-2 text-[11px]">
                <div className="font-mono text-[var(--ink-2)]">
                  当前 v{appReleaseCheck.currentVersion} · 最新 {appReleaseCheck.latestVersion}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded-full font-medium ${
                      appReleaseCheck.hasUpdate
                        ? 'bg-[var(--amber-bg)] text-[var(--amber-ink)]'
                        : 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                    }`}
                  >
                    {appReleaseCheck.hasUpdate ? '发现新版本' : '已是最新'}
                  </span>
                  {appReleaseCheck.hasUpdate && appReleaseCheck.releaseUrl && (
                    <button
                      type="button"
                      data-testid="settings-app-release-link"
                      className="sx-btn-sm text-[11px]"
                      onClick={() => openExternalUrl(appReleaseCheck.releaseUrl)}
                    >
                      前往 Release 下载
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-[var(--muted)]">点击检测最新桌面客户端发行版</div>
            )}
          </div>

          {/* Mihomo Core Card */}
          <div className="sx-card-subtle p-4 space-y-2.5" data-testid="settings-core-update-box">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[var(--ink)]">Mihomo 内核</div>
              <SegmentedTabs<'stable' | 'alpha'>
                size="xs"
                role="group"
                ariaLabel="Mihomo 更新通道"
                value={updateChannel}
                onChange={setUpdateChannel}
                options={[
                  { value: 'stable', label: '正式版' },
                  { value: 'alpha', label: 'Alpha' }
                ]}
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={checkingUpdate}
                data-testid="settings-check-mihomo-update"
                className="sx-btn-sm text-[11px]"
                onClick={handleCheckMihomo}
              >
                <RefreshCw className={`w-3 h-3 ${checkingUpdate ? 'animate-spin' : ''}`} />
                <span>{checkingUpdate ? '检查中...' : '检查更新'}</span>
              </button>
            </div>
            {releaseCheckErr && (
              <div role="alert" className="text-[11px] text-[var(--red-ink)]">{releaseCheckErr}</div>
            )}
            {releaseCheck && (
              <div className="space-y-2 text-[11px] pt-1 border-t border-[var(--line)]">
                <div className="font-mono text-[var(--ink-2)]">
                  当前 {releaseCheck.currentVersion || '未运行'} · 最新 {releaseCheck.latestVersion}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded-full font-medium ${
                      releaseCheck.hasUpdate
                        ? 'bg-[var(--amber-bg)] text-[var(--amber-ink)]'
                        : 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                    }`}
                  >
                    {releaseCheck.hasUpdate ? '有新版本' : releaseCheck.channel === 'alpha' ? 'Alpha 滚动版' : '已是最新'}
                  </span>
                  {releaseCheck.hasUpdate &&
                    releaseCheck.downloadUrl &&
                    releaseCheck.assetName &&
                    (releaseCheck.assetSha256 || releaseCheck.checksumUrl) && (
                      <button
                        type="button"
                        data-testid="settings-core-verify-update-btn"
                        disabled={updatingCore}
                        className="sx-btn sx-btn-primary text-[11px] min-h-[26px] px-2 py-0.5"
                        onClick={() => {
                          if (!releaseCheck.downloadUrl || !releaseCheck.assetName) return
                          setUpdatingCore(true)
                          setCoreUpdateMsg(null)
                          void api
                            .downloadAndVerifyMihomo({
                              downloadUrl: releaseCheck.downloadUrl,
                              assetName: releaseCheck.assetName,
                              expectedSha256: releaseCheck.assetSha256 ?? null,
                              checksumUrl: releaseCheck.checksumUrl ?? null,
                              useProxy: updateUseProxy
                            })
                            .then((ver) => {
                              setCoreUpdateMsg({ ok: true, text: `已校验并更新内核：${ver}` })
                              void refreshCore()
                            })
                            .catch((e) => setCoreUpdateMsg({ ok: false, text: String(e) }))
                            .finally(() => setUpdatingCore(false))
                        }}
                      >
                        {updatingCore ? '校验更新中...' : '校验并更新内核'}
                      </button>
                    )}
                </div>
              </div>
            )}
            {coreUpdateMsg && (
              <div
                role={coreUpdateMsg.ok ? 'status' : 'alert'}
                data-testid="settings-core-update-status"
                className={`text-[11px] px-2.5 py-1.5 rounded-lg ${
                  coreUpdateMsg.ok
                    ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                    : 'bg-[var(--red-bg)] text-[var(--red-ink)]'
                }`}
              >
                {coreUpdateMsg.text}
              </div>
            )}
          </div>

          {/* EasyTier Card */}
          <div className="sx-card-subtle p-4 space-y-2.5">
            <div className="text-xs font-semibold text-[var(--ink)]">EasyTier 组网内核</div>
            {unifiedResult?.easytier ? (
              <div className="space-y-2 text-[11px]">
                <div className="font-mono text-[var(--ink-2)]">
                  当前 {unifiedResult.easytier.currentVersion || '未安装'} · 最新 {unifiedResult.easytier.latestVersion}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded-full font-medium ${
                      unifiedResult.easytier.hasUpdate
                        ? 'bg-[var(--amber-bg)] text-[var(--amber-ink)]'
                        : 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                    }`}
                  >
                    {unifiedResult.easytier.hasUpdate ? '发现新版本' : '已是最新'}
                  </span>
                  {unifiedResult.easytier.releaseUrl && (
                    <button
                      type="button"
                      className="sx-btn-sm text-[11px]"
                      onClick={() => openExternalUrl(unifiedResult.easytier!.releaseUrl)}
                    >
                      打开 Release
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-[var(--muted)]">
                点击「一键检查全部更新」查询最新 EasyTier 版本
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}
