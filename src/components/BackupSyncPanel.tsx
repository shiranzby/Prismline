import { Cloud, FolderOpen, HardDrive, RefreshCw, Trash2, Upload } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, isTauriEnv } from '../services/api'
import { useAppStore } from '../store/useAppStore'
import type { LocalBackupEntry, WebDavBackupEntry } from '../types/sparklex'
import { formatBytes } from '../utils/format'
import { Modal } from './Modal'

export function BackupSyncPanel() {
  const settings = useAppStore((s) => s.settings)
  const patchSettings = useAppStore((s) => s.patchSettings)
  const notify = useAppStore((s) => s.notify)

  const [localDirDraft, setLocalDirDraft] = useState(settings?.localBackupDir ?? '')
  const [localBackups, setLocalBackups] = useState<LocalBackupEntry[]>([])
  const [localErr, setLocalErr] = useState<string | null>(null)
  const [localBusy, setLocalBusy] = useState<string | null>(null)

  const [webdavUrlDraft, setWebdavUrlDraft] = useState(
    settings?.webdav?.url || 'https://dav.jianguoyun.com/dav/'
  )
  const [webdavDirDraft, setWebdavDirDraft] = useState(settings?.webdav?.backupPath || 'Prismline')
  const [webdavUserDraft, setWebdavUserDraft] = useState(settings?.webdav?.username || '')
  const [webdavPassDraft, setWebdavPassDraft] = useState(settings?.webdav?.password || '')
  const [webdavEntries, setWebdavEntries] = useState<WebDavBackupEntry[]>([])
  const [webdavListedOnce, setWebdavListedOnce] = useState(false)
  const [webdavErr, setWebdavErr] = useState<string | null>(null)
  const [webdavBusy, setWebdavBusy] = useState<string | null>(null)
  const [webdavRestoreTarget, setWebdavRestoreTarget] = useState<string | null>(null)

  const [backupJsonDraft, setBackupJsonDraft] = useState('')
  const [showRestoreBox, setShowRestoreBox] = useState(false)
  const focusedRef = useRef<string | null>(null)

  useEffect(() => {
    if (!settings) return
    if (focusedRef.current !== 'localDir') setLocalDirDraft(settings.localBackupDir ?? '')
    if (focusedRef.current !== 'webdavUrl') setWebdavUrlDraft(settings.webdav?.url || 'https://dav.jianguoyun.com/dav/')
    if (focusedRef.current !== 'webdavDir') setWebdavDirDraft(settings.webdav?.backupPath || 'Prismline')
    if (focusedRef.current !== 'webdavUser') setWebdavUserDraft(settings.webdav?.username || '')
    if (focusedRef.current !== 'webdavPass') setWebdavPassDraft(settings.webdav?.password || '')
  }, [settings])

  const loadLocalBackups = useCallback(async (dir?: string) => {
    setLocalErr(null)
    try {
      const list = await api.listLocalBackups(dir?.trim() || undefined)
      setLocalBackups(list)
    } catch (e) {
      setLocalErr(String(e))
    }
  }, [])

  useEffect(() => {
    void loadLocalBackups(settings?.localBackupDir)
  }, [loadLocalBackups, settings?.localBackupDir])

  const saveWebDavDraft = async () => {
    const cur = useAppStore.getState().settings?.webdav
    const nextWebDav = {
      url: webdavUrlDraft.trim() || 'https://dav.jianguoyun.com/dav/',
      backupPath: webdavDirDraft.trim() || 'Prismline',
      username: webdavUserDraft.trim(),
      password: webdavPassDraft
    }
    if (
      cur &&
      cur.url === nextWebDav.url &&
      cur.backupPath === nextWebDav.backupPath &&
      cur.username === nextWebDav.username &&
      cur.password === nextWebDav.password
    ) {
      return
    }
    await patchSettings({ webdav: nextWebDav })
  }

  const handleBrowseLocalDir = async () => {
    if (!isTauriEnv()) return
    try {
      const { open } = await import('@tauri-apps/plugin-dialog')
      const picked = await open({ directory: true, multiple: false })
      if (typeof picked !== 'string' || !picked.trim()) return
      setLocalDirDraft(picked)
      await patchSettings({ localBackupDir: picked })
      await loadLocalBackups(picked)
      notify('ok', `本地备份目录已设置为：${picked}`)
    } catch (e) {
      notify('err', String(e))
    }
  }

  const handleSaveSnapshot = async () => {
    setLocalBusy('save')
    setLocalErr(null)
    try {
      const dir = localDirDraft.trim() || undefined
      const entry = await api.saveLocalBackupToDir(dir, false)
      await loadLocalBackups(dir)
      notify('ok', `已保存本地备份：${entry.fileName}`)
    } catch (e) {
      setLocalErr(String(e))
      notify('err', String(e))
    } finally {
      setLocalBusy(null)
    }
  }

  const handleRestoreLocalEntry = async (entry: LocalBackupEntry) => {
    setLocalBusy(`restore:${entry.fileName}`)
    try {
      await api.importLocalBackupFromFile(entry.path)
      await useAppStore.getState().bootstrap()
      notify('ok', `已从本地快照恢复：${entry.fileName}`)
    } catch (e) {
      notify('err', String(e))
    } finally {
      setLocalBusy(null)
    }
  }

  const handleDeleteLocalEntry = async (entry: LocalBackupEntry) => {
    setLocalBusy(`del:${entry.fileName}`)
    try {
      await api.deleteLocalBackup(localDirDraft.trim() || undefined, entry.fileName)
      setLocalBackups((prev) => prev.filter((x) => x.fileName !== entry.fileName))
      notify('ok', `已删除本地快照：${entry.fileName}`)
    } catch (e) {
      notify('err', String(e))
    } finally {
      setLocalBusy(null)
    }
  }

  const handleExportLocalBackup = async () => {
    setLocalBusy('export')
    try {
      if (isTauriEnv()) {
        const { save } = await import('@tauri-apps/plugin-dialog')
        const targetPath = await save({
          defaultPath: `prismline-backup-${new Date().toISOString().slice(0, 10)}.json`,
          filters: [{ name: 'Prismline Backup JSON', extensions: ['json'] }]
        })
        if (!targetPath) return
        const savedPath = await api.exportLocalBackupToFile(targetPath, false)
        notify('ok', `备份已保存至 ${savedPath}`)
        return
      }
      const json = await api.exportLocalBackup(false)
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `prismline-backup-${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(a)
      try {
        a.click()
      } finally {
        a.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
      notify('ok', '已导出全量配置备份 JSON')
    } catch (e) {
      notify('err', String(e))
    } finally {
      setLocalBusy(null)
    }
  }

  const handleImportLocalBackupFile = async () => {
    if (!isTauriEnv()) {
      setShowRestoreBox(true)
      return
    }
    setLocalBusy('import')
    try {
      const { open } = await import('@tauri-apps/plugin-dialog')
      const selected = await open({
        multiple: false,
        filters: [{ name: 'Prismline Backup JSON', extensions: ['json'] }]
      })
      const filePath = typeof selected === 'string' ? selected : null
      if (!filePath) return
      await api.importLocalBackupFromFile(filePath)
      setShowRestoreBox(false)
      setBackupJsonDraft('')
      await useAppStore.getState().bootstrap()
      notify('ok', '已从本地备份文件恢复并同步刷新')
    } catch (e) {
      notify('err', String(e))
    } finally {
      setLocalBusy(null)
    }
  }

  const handleImportLocalBackupJson = async () => {
    if (!backupJsonDraft.trim()) {
      notify('err', '请先粘贴备份 JSON 内容')
      return
    }
    setLocalBusy('import')
    try {
      await api.importLocalBackup(backupJsonDraft)
      setShowRestoreBox(false)
      setBackupJsonDraft('')
      await useAppStore.getState().bootstrap()
      notify('ok', '本地备份已恢复并同步刷新')
    } catch (e) {
      notify('err', String(e))
    } finally {
      setLocalBusy(null)
    }
  }

  const handleWebDavUpload = async () => {
    setWebdavBusy('upload')
    setWebdavErr(null)
    try {
      await saveWebDavDraft()
      const file = await api.webdavUploadBackup()
      notify('ok', `已上传备份至 WebDAV：${file}`)
      const entries = await api.webdavListBackupEntries(false)
      setWebdavEntries(entries)
      setWebdavListedOnce(true)
    } catch (e) {
      const msg = String(e)
      setWebdavErr(msg)
      notify('err', msg)
    } finally {
      setWebdavBusy(null)
    }
  }

  const handleWebDavList = async () => {
    setWebdavBusy('list')
    setWebdavErr(null)
    try {
      await saveWebDavDraft()
      const entries = await api.webdavListBackupEntries(false)
      setWebdavEntries(entries)
      setWebdavListedOnce(true)
      notify('info', entries.length > 0 ? `检测到 ${entries.length} 份云端备份` : '云端目录为空，暂无备份文件')
    } catch (e) {
      const msg = String(e)
      setWebdavErr(msg)
      notify('err', `读取云端备份失败：${msg}`)
    } finally {
      setWebdavBusy(null)
    }
  }

  const handleWebDavRestore = async (fileName: string) => {
    setWebdavBusy(`restore:${fileName}`)
    setWebdavErr(null)
    try {
      await api.webdavRestoreBackup(fileName)
      await useAppStore.getState().bootstrap()
      notify('ok', `已从云端备份恢复：${fileName}`)
    } catch (e) {
      const msg = String(e)
      setWebdavErr(msg)
      notify('err', msg)
    } finally {
      setWebdavBusy(null)
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start" data-testid="settings-backup-webdav-card">
      {/* Local Backup Directory Card */}
      <section className="sx-card p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-[var(--brand)]" />
            <h2 className="text-sm font-semibold text-[var(--ink)]">本地快照与备份目录</h2>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={localBusy !== null}
              onClick={() => void handleExportLocalBackup()}
              className="sx-btn-sm text-[11px]"
            >
              导出 JSON
            </button>
            <button
              type="button"
              disabled={localBusy !== null}
              onClick={() => void handleImportLocalBackupFile()}
              className="sx-btn-sm text-[11px]"
            >
              从文件导入...
            </button>
            <button
              type="button"
              onClick={() => setShowRestoreBox((v) => !v)}
              className="sx-btn-sm text-[11px]"
            >
              粘贴恢复
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            className="sx-input font-mono text-xs flex-1 min-w-[180px]"
            placeholder="留空使用默认数据目录下 backups/"
            value={localDirDraft}
            onFocus={() => {
              focusedRef.current = 'localDir'
            }}
            onChange={(e) => setLocalDirDraft(e.target.value)}
            onBlur={() => {
              focusedRef.current = null
              const next = localDirDraft.trim()
              if (next !== (settings?.localBackupDir ?? '')) {
                void patchSettings({ localBackupDir: next }).catch(() => undefined)
              }
            }}
          />
          <button
            type="button"
            className="sx-btn text-xs shrink-0"
            onClick={() => void handleBrowseLocalDir()}
          >
            浏览
          </button>
          <button
            type="button"
            className="sx-btn text-xs shrink-0"
            onClick={() => void api.openLocalBackupDir(localDirDraft.trim() || undefined).catch((e) => notify('err', String(e)))}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>打开</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={localBusy === 'save'}
            data-testid="backup-save-local-snapshot-btn"
            className="sx-btn sx-btn-primary text-xs"
            onClick={() => void handleSaveSnapshot()}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{localBusy === 'save' ? '保存中...' : '立即创建本地快照'}</span>
          </button>
          <button
            type="button"
            className="sx-btn text-xs"
            onClick={() => void loadLocalBackups(localDirDraft)}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>刷新列表</span>
          </button>
        </div>

        {showRestoreBox && (
          <div className="space-y-2 sx-card-subtle p-3">
            <textarea
              rows={4}
              aria-label="粘贴备份 JSON"
              className="sx-input font-mono text-[11px]"
              placeholder="粘贴此前导出的 prismline-backup-*.json 内容..."
              value={backupJsonDraft}
              onChange={(e) => setBackupJsonDraft(e.target.value)}
            />
            <button
              type="button"
              disabled={localBusy === 'import'}
              onClick={() => void handleImportLocalBackupJson()}
              className="sx-btn sx-btn-primary text-xs"
            >
              确认导入并恢复
            </button>
          </div>
        )}

        {localErr && (
          <div role="alert" className="text-[11px] text-[var(--red-ink)] bg-[var(--red-bg)] px-3 py-2 rounded-lg">
            {localErr}
          </div>
        )}

        <div className="divide-y divide-[var(--line)] border border-[var(--line)] rounded-xl max-h-56 overflow-y-auto" data-testid="local-backup-list">
          {localBackups.length === 0 ? (
            <div className="py-6 text-center text-xs text-[var(--muted)]">
              当前备份目录暂无本地快照，点击「立即创建本地快照」生成
            </div>
          ) : (
            localBackups.map((entry) => (
              <div key={entry.fileName} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-mono text-[11px] truncate text-[var(--ink)]">{entry.fileName}</div>
                  <div className="text-[10px] text-[var(--muted)] num">
                    {formatBytes(entry.sizeBytes)} · {new Date(entry.modifiedAt).toLocaleString()}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={localBusy !== null}
                    className="sx-btn-sm text-[10px] py-0.5 px-2"
                    onClick={() => void handleRestoreLocalEntry(entry)}
                  >
                    恢复
                  </button>
                  <button
                    type="button"
                    aria-label={`删除快照 ${entry.fileName}`}
                    disabled={localBusy !== null}
                    className="p-1 rounded hover:bg-[var(--red-bg)] text-[var(--muted)] hover:text-[var(--red-ink)] border-0 bg-transparent cursor-pointer"
                    onClick={() => void handleDeleteLocalEntry(entry)}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* WebDAV Cloud Sync Card */}
      <section className="sx-card p-5 space-y-3.5">
        <div className="flex items-center gap-2">
          <Cloud className="w-4 h-4 text-[var(--brand)]" />
          <h2 className="text-sm font-semibold text-[var(--ink)]">WebDAV 云端备份同步</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          <input
            type="text"
            aria-label="WebDAV 服务器地址"
            className="sx-input font-mono text-xs"
            placeholder="https://dav.jianguoyun.com/dav/"
            value={webdavUrlDraft}
            onFocus={() => {
              focusedRef.current = 'webdavUrl'
            }}
            onChange={(e) => setWebdavUrlDraft(e.target.value)}
            onBlur={() => {
              focusedRef.current = null
              void saveWebDavDraft().catch(() => undefined)
            }}
          />
          <input
            type="text"
            aria-label="WebDAV 备份目录"
            className="sx-input font-mono text-xs"
            placeholder="Prismline"
            value={webdavDirDraft}
            onFocus={() => {
              focusedRef.current = 'webdavDir'
            }}
            onChange={(e) => setWebdavDirDraft(e.target.value)}
            onBlur={() => {
              focusedRef.current = null
              void saveWebDavDraft().catch(() => undefined)
            }}
          />
          <input
            type="text"
            aria-label="WebDAV 账号"
            className="sx-input text-xs"
            placeholder="WebDAV 账号 / 邮箱"
            value={webdavUserDraft}
            onFocus={() => {
              focusedRef.current = 'webdavUser'
            }}
            onChange={(e) => setWebdavUserDraft(e.target.value)}
            onBlur={() => {
              focusedRef.current = null
              void saveWebDavDraft().catch(() => undefined)
            }}
          />
          <input
            type="password"
            aria-label="WebDAV 应用密码"
            className="sx-input text-xs"
            placeholder="应用专用密码"
            value={webdavPassDraft}
            onFocus={() => {
              focusedRef.current = 'webdavPass'
            }}
            onChange={(e) => setWebdavPassDraft(e.target.value)}
            onBlur={() => {
              focusedRef.current = null
              void saveWebDavDraft().catch(() => undefined)
            }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={webdavBusy !== null}
            onClick={() => void handleWebDavUpload()}
            className="sx-btn sx-btn-primary text-xs"
          >
            {webdavBusy === 'upload' ? '上传中...' : '上传到 WebDAV'}
          </button>
          <button
            type="button"
            disabled={webdavBusy !== null}
            data-testid="webdav-list-btn"
            onClick={() => void handleWebDavList()}
            className="sx-btn text-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${webdavBusy === 'list' ? 'animate-spin' : ''}`} />
            <span>{webdavBusy === 'list' ? '读取中...' : '刷新云端列表'}</span>
          </button>
        </div>

        {webdavErr && (
          <div role="alert" data-testid="webdav-error-alert" className="text-[11px] text-[var(--red-ink)] bg-[var(--red-bg)] px-3 py-2 rounded-lg">
            {webdavErr}
          </div>
        )}

        <div className="divide-y divide-[var(--line)] border border-[var(--line)] rounded-xl max-h-56 overflow-y-auto" data-testid="webdav-backup-list">
          {webdavEntries.length === 0 ? (
            <div className="py-6 text-center text-xs text-[var(--muted)]">
              {webdavListedOnce ? '云端目录为空，暂无备份文件' : '点击「刷新云端列表」查看 WebDAV 目录下的备份文件'}
            </div>
          ) : (
            webdavEntries.map((entry) => (
              <div key={entry.fileName} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-mono text-[11px] truncate text-[var(--ink)]">{entry.fileName}</div>
                  <div className="text-[10px] text-[var(--muted)] num">
                    {entry.sizeBytes != null ? formatBytes(entry.sizeBytes) : '未知大小'}
                    {entry.modifiedAt ? ` · ${entry.modifiedAt}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={webdavBusy !== null}
                  onClick={() => setWebdavRestoreTarget(entry.fileName)}
                  className="sx-btn-sm text-[10px] py-0.5 px-2 shrink-0"
                >
                  恢复
                </button>
              </div>
            ))
          )}
        </div>
      </section>

      <Modal
        open={webdavRestoreTarget !== null}
        title="确认从 WebDAV 云端恢复"
        subtitle={webdavRestoreTarget ?? undefined}
        onClose={() => setWebdavRestoreTarget(null)}
        widthClass="max-w-md"
        footer={
          <>
            <button type="button" className="sx-btn" onClick={() => setWebdavRestoreTarget(null)}>
              取消
            </button>
            <button
              type="button"
              disabled={webdavBusy !== null}
              className="sx-btn bg-[var(--red-solid)] text-white border-transparent hover:opacity-90 disabled:opacity-45"
              onClick={() => {
                if (!webdavRestoreTarget) return
                const file = webdavRestoreTarget
                setWebdavRestoreTarget(null)
                void handleWebDavRestore(file)
              }}
            >
              确认恢复
            </button>
          </>
        }
      >
        <p className="text-xs text-[var(--ink-2)] leading-relaxed">
          恢复云端备份将覆盖当前的设置、订阅列表、应用分流规则与链式配置，并在应用失败时自动回滚。确认继续吗？
        </p>
      </Modal>
    </div>
  )
}
