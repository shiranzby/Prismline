import { ArrowRight, Plus, RefreshCw, Server, Trash2, Zap } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../services/api'
import { useAppStore } from '../store/useAppStore'
import type { CustomProxyNodeView, ProxyUriBatchResult } from '../types/sparklex'
import { FlagText } from './FlagIcon'
import { Modal } from './Modal'
import { ToggleSwitch } from './ToggleSwitch'

interface CustomNodesManagerProps {
  mode: 'chains' | 'pool'
  onSetLanding?: (nodeName: string) => void
  onSetDialer?: (nodeName: string) => void
  onAddToPool?: (nodeName: string) => void
}

export function CustomNodesManager({
  mode,
  onSetLanding,
  onSetDialer,
  onAddToPool
}: CustomNodesManagerProps) {
  const { refreshProxies, notify } = useAppStore()
  const [nodes, setNodes] = useState<CustomProxyNodeView[]>([])
  const [loading, setLoading] = useState(true)
  const [importOpen, setImportOpen] = useState(false)
  const [uriText, setUriText] = useState('')
  const [preview, setPreview] = useState<ProxyUriBatchResult | null>(null)
  const [importing, setImporting] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [delays, setDelays] = useState<Record<string, number>>({})
  const [confirmDeleteNode, setConfirmDeleteNode] = useState<CustomProxyNodeView | null>(null)
  const [deleting, setDeleting] = useState(false)

  const loadNodes = useCallback(async () => {
    setLoading(true)
    try {
      const list = await api.listCustomNodes()
      setNodes(list)
    } catch (e) {
      notify('err', `读取自定义节点库失败：${String(e)}`)
    } finally {
      setLoading(false)
    }
  }, [notify])

  useEffect(() => {
    void loadNodes()
  }, [loadNodes])

  const handlePreview = async () => {
    if (!uriText.trim()) {
      setPreview(null)
      return
    }
    try {
      const res = await api.previewParseProxyUris(uriText)
      setPreview(res)
    } catch (e) {
      notify('err', String(e))
    }
  }

  const handleImport = async () => {
    if (!uriText.trim()) {
      notify('err', '请先粘贴至少一条代理 URI')
      return
    }
    setImporting(true)
    try {
      const res = await api.importCustomNodeUris(uriText)
      setNodes(res.nodes)
      await refreshProxies().catch(() => undefined)
      const errPart = res.errors.length > 0 ? `，失败 ${res.errors.length} 条` : ''
      const skipPart = res.skippedCount > 0 ? `，重复跳过 ${res.skippedCount} 条` : ''
      notify(res.addedCount > 0 ? 'ok' : 'info', `已导入 ${res.addedCount} 个自定义节点${skipPart}${errPart}`)
      if (res.errors.length === 0) {
        setUriText('')
        setPreview(null)
        setImportOpen(false)
      } else {
        setPreview({ parsed: [], errors: res.errors })
      }
    } catch (e) {
      notify('err', String(e))
    } finally {
      setImporting(false)
    }
  }

  const handleToggle = async (node: CustomProxyNodeView, enabled: boolean) => {
    try {
      const updated = await api.saveCustomNode({
        id: node.id,
        name: node.name,
        enabled,
        remark: node.remark
      })
      setNodes(updated)
      await refreshProxies().catch(() => undefined)
    } catch (e) {
      notify('err', String(e))
    }
  }

  const handleDelete = async (node: CustomProxyNodeView) => {
    setDeleting(true)
    try {
      const updated = await api.deleteCustomNode(node.id)
      setNodes(updated)
      setConfirmDeleteNode(null)
      await refreshProxies().catch(() => undefined)
      notify('ok', `已删除自定义节点「${node.name}」`)
    } catch (e) {
      notify('err', String(e))
    } finally {
      setDeleting(false)
    }
  }

  const handleTest = async (node: CustomProxyNodeView) => {
    setTestingId(node.id)
    try {
      const ms = await api.testProxyDelay(node.name)
      setDelays((prev) => ({ ...prev, [node.id]: ms }))
      notify(ms > 0 ? 'ok' : 'info', ms > 0 ? `${node.name} 延迟 ${ms} ms` : `${node.name} 测速超时`)
    } catch (e) {
      notify('err', String(e))
    } finally {
      setTestingId(null)
    }
  }

  return (
    <section className="sx-card p-4 space-y-3" data-testid="custom-nodes-manager">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
            <Server className="w-4 h-4 text-[var(--brand)] shrink-0" />
            <span>独立自定义节点库（不依赖订阅更新）</span>
            <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-[var(--surface-2)] text-[var(--muted)] num">
              {nodes.length}
            </span>
          </div>
          <div className="text-[11px] text-[var(--muted)] mt-0.5">
            支持导入动态住宅 IP / 独立 SOCKS5 / HTTP / Hysteria2 / VLESS / Trojan / SS / VMess / TUIC / AnyTLS，自动注入「✨ 自定义节点」策略组
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            className="sx-btn text-xs"
            onClick={() => void loadNodes()}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>刷新</span>
          </button>
          <button
            type="button"
            className="sx-btn sx-btn-primary text-xs"
            data-testid="custom-nodes-open-import-btn"
            onClick={() => {
              setPreview(null)
              setImportOpen(true)
            }}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>批量导入 URI</span>
          </button>
        </div>
      </div>

      {nodes.length === 0 ? (
        <div className="sx-card-subtle p-5 text-center text-xs text-[var(--muted)]">
          暂无自定义节点。点击右上角「批量导入 URI」即可录入独立住宅 IP 或自建节点，重启或切换订阅后依然保留。
        </div>
      ) : (
        <div className="space-y-1.5">
          {nodes.map((node) => {
            const delay = delays[node.id]
            return (
              <div
                key={node.id}
                data-testid={`custom-node-row-${node.id}`}
                className={`sx-card-subtle px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
                  node.enabled ? '' : 'opacity-60'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-[var(--ink)] inline-flex items-center gap-1">
                      <FlagText text={node.name} inferMissingFlag size="xs" />
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--brand-soft)] text-[var(--brand-text)] font-mono uppercase">
                      {node.protocol}
                    </span>
                    {typeof delay === 'number' && (
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded font-mono num ${
                          delay > 0
                            ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                            : 'bg-[var(--red-bg)] text-[var(--red-ink)]'
                        }`}
                      >
                        {delay > 0 ? `${delay}ms` : '超时'}
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[10px] text-[var(--muted)] truncate" title={node.redactedUri}>
                    {node.redactedUri}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {mode === 'chains' && onSetDialer && (
                    <button
                      type="button"
                      disabled={!node.enabled}
                      className="sx-btn-sm text-[11px]"
                      onClick={() => onSetDialer(node.name)}
                    >
                      设为前置
                    </button>
                  )}
                  {mode === 'chains' && onSetLanding && (
                    <button
                      type="button"
                      disabled={!node.enabled}
                      className="sx-btn-sm text-[11px]"
                      onClick={() => onSetLanding(node.name)}
                    >
                      <ArrowRight className="w-3 h-3" />
                      设为落地
                    </button>
                  )}
                  {mode === 'pool' && onAddToPool && (
                    <button
                      type="button"
                      disabled={!node.enabled}
                      className="sx-btn-sm text-[11px]"
                      onClick={() => onAddToPool(node.name)}
                    >
                      <Plus className="w-3 h-3" />
                      加入代理池
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!node.enabled || testingId === node.id}
                    className="sx-btn-sm text-[11px]"
                    onClick={() => void handleTest(node)}
                  >
                    <Zap className={`w-3 h-3 ${testingId === node.id ? 'animate-pulse text-[var(--brand-text)]' : ''}`} />
                    测速
                  </button>
                  <ToggleSwitch
                    checked={node.enabled}
                    ariaLabel={`启用自定义节点 ${node.name}`}
                    onChange={(checked) => void handleToggle(node, checked)}
                  />
                  <button
                    type="button"
                    className="sx-btn-sm px-2 text-[var(--red-ink)] hover:border-[var(--red)]"
                    aria-label={`删除自定义节点 ${node.name}`}
                    onClick={() => setConfirmDeleteNode(node)}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="批量导入自定义代理 URI"
        subtitle="凭据仅存储在本地 custom_nodes.json，列表与日志均自动脱敏"
        widthClass="max-w-xl"
        footer={
          <div className="flex items-center justify-end gap-2">
            <button type="button" className="sx-btn text-xs" onClick={() => void handlePreview()}>
              预解析校验
            </button>
            <button type="button" className="sx-btn text-xs" onClick={() => setImportOpen(false)}>
              取消
            </button>
            <button
              type="button"
              disabled={importing || !uriText.trim()}
              data-testid="custom-nodes-confirm-import-btn"
              className="sx-btn sx-btn-primary text-xs"
              onClick={() => void handleImport()}
            >
              {importing ? '导入中...' : '确认导入'}
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <textarea
            rows={7}
            value={uriText}
            onChange={(e) => setUriText(e.target.value)}
            aria-label="代理 URI 列表"
            data-testid="custom-nodes-uri-textarea"
            placeholder={
              '每行一条代理 URI，# 开头为注释\nsocks5://demo-user:demo-pass@203.0.113.10:1080#住宅US\nhysteria2://demo-pass@proxy.example.invalid:443?sni=example.invalid#SG自建'
            }
            className="sx-input font-mono text-xs"
          />
          {preview && (
            <div className="space-y-1.5 text-xs">
              {preview.parsed.length > 0 && (
                <div className="rounded-lg border border-[var(--green)]/30 bg-[var(--green-bg)] text-[var(--green-ink)] px-3 py-2">
                  可导入 {preview.parsed.length} 条：{preview.parsed.map((p) => `${p.name} (${p.protocol})`).join('、')}
                </div>
              )}
              {preview.errors.length > 0 && (
                <div className="rounded-lg border border-[var(--red)]/30 bg-[var(--red-bg)] text-[var(--red-ink)] px-3 py-2 space-y-0.5">
                  {preview.errors.map((err) => (
                    <div key={err.line} className="font-mono text-[11px]">
                      第 {err.line} 行：{err.error}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={Boolean(confirmDeleteNode)}
        onClose={() => !deleting && setConfirmDeleteNode(null)}
        title="确认删除自定义节点"
        subtitle={
          confirmDeleteNode
            ? `删除「${confirmDeleteNode.name}」后将从独立节点库移除并自动刷新运行配置。`
            : undefined
        }
        widthClass="max-w-md"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="sx-btn text-xs"
              disabled={deleting}
              onClick={() => setConfirmDeleteNode(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="sx-btn text-xs border-[var(--red)]/40 bg-[var(--red-bg)] text-[var(--red-ink)]"
              disabled={deleting}
              onClick={() => confirmDeleteNode && void handleDelete(confirmDeleteNode)}
            >
              {deleting ? '删除中...' : '确认删除'}
            </button>
          </div>
        }
      >
        <div className="text-xs text-[var(--muted)]">
          若链式代理或代理池引用了该节点，删除后对应引用将失效，请留意调整。
        </div>
      </Modal>
    </section>
  )
}
