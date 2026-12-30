import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AppProxySyncPanel } from '../components/AppProxySyncPanel'
import { CSelect } from '../components/CSelect'
import { CustomNodesManager } from '../components/CustomNodesManager'
import { EasyTierPanel } from '../components/EasyTierPanel'
import { FlagIcon } from '../components/FlagIcon'
import { api } from '../services/api'
import { KNOWN_FLAG_ISO_CODES, inferCountryCodeFromText } from '../utils/countryFlags'
import { getRuleKindColorClass, parseStructuredCoreLog } from '../utils/logParser'

describe('Wave A-C Enhancements', () => {
  it('supports inline per-option action without closing CSelect menu', () => {
    const onChange = vi.fn()
    const onAction = vi.fn()
    render(
      <CSelect
        value="a"
        ariaLabel="节点选择"
        matchTriggerWidth
        options={[
          { value: 'a', label: 'SG-Demo-A', badge: '80ms', actionTitle: '测速 SG-Demo-A', onAction },
          { value: 'b', label: 'JP-Demo-B', badge: '120ms' }
        ]}
        onChange={onChange}
        headerAction={<button type="button">全部测速</button>}
        footer={<div data-testid="custom-footer">自定义页脚</div>}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: '节点选择' }))
    expect(screen.getByTestId('custom-footer')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '测速 SG-Demo-A' }))
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('listbox')).toBeInTheDocument()
  })

  it('covers 240+ ISO country codes and renders adaptive SVG flags without <text>', () => {
    expect(KNOWN_FLAG_ISO_CODES.size).toBeGreaterThanOrEqual(240)
    expect(inferCountryCodeFromText('迪拜专线')).toBe('AE')
    expect(inferCountryCodeFromText('Kazakhstan-01')).toBe('KZ')
    const { container } = render(<FlagIcon code="ZW" size="sm" />)
    expect(container.querySelector('svg[data-flag-code="ZW"]')).not.toBeNull()
    expect(container.querySelector('text')).toBeNull()
  })

  it('parses structured Mihomo logs and assigns distinct colors per rule category', () => {
    const parsed = parseStructuredCoreLog(
      '[TCP] 127.0.0.1:54321(code.exe) --> example.com:443 match ProcessPath(C:\\App\\code.exe) using PROXY[SG-01]'
    )
    expect(parsed).toMatchObject({
      protocol: 'TCP',
      src: '127.0.0.1:54321(code.exe)',
      dst: 'example.com:443',
      processPath: 'C:\\App\\code.exe',
      group: 'PROXY',
      node: 'SG-01'
    })
    expect(getRuleKindColorClass('DOMAIN-SUFFIX')).toContain('green')
    expect(getRuleKindColorClass('IP-CIDR')).toContain('amber')
    expect(getRuleKindColorClass('GEOSITE')).toContain('secondary')
    expect(getRuleKindColorClass('MATCH')).toContain('red')
    expect(getRuleKindColorClass('PROCESS-PATH')).toContain('brand')
  })

  it('opens CustomNodesManager URI import modal and parses RFC-placeholder URIs', async () => {
    render(<CustomNodesManager mode="chains" />)
    fireEvent.click(screen.getByTestId('custom-nodes-open-import-btn'))
    const textarea = await screen.findByTestId('custom-nodes-uri-textarea')
    fireEvent.change(textarea, {
      target: { value: 'socks5://demo-user:demo-pass@203.0.113.10:1080#ResUS' }
    })
    fireEvent.click(screen.getByTestId('custom-nodes-confirm-import-btn'))
    await waitFor(() => expect(screen.getByText('ResUS')).toBeInTheDocument())
  })

  it('renders custom app presets inside AppProxySyncPanel modal', async () => {
    const onSaveCustomApp = vi.fn().mockResolvedValue(undefined)
    render(
      <AppProxySyncPanel
        snapshot={{
          effectivePort: 17890,
          autoSyncOnPortChange: true,
          startupDriftDetected: false,
          startupDriftSummary: null,
          apps: [],
          lastError: null
        }}
        loading={false}
        syncing={false}
        onRefresh={vi.fn()}
        onSyncAll={vi.fn()}
        onSyncApp={vi.fn()}
        onToggleAutoSync={vi.fn()}
        onToggleAppManaged={vi.fn()}
        onToggleEntryManaged={vi.fn()}
        onSaveCustomApp={onSaveCustomApp}
      />
    )
    fireEvent.click(screen.getByTestId('sync-add-custom-app-btn'))
    fireEvent.click(await screen.findByRole('button', { name: 'VS Code' }))
    fireEvent.click(screen.getByTestId('sync-custom-app-save-btn'))
    await waitFor(() =>
      expect(onSaveCustomApp).toHaveBeenCalledWith(
        expect.objectContaining({
          label: 'VS Code',
          format: 'json_field',
          jsonKeyPath: 'http.proxy'
        })
      )
    )
  })

  it('exposes top-bar auto-start switch and quick run button in EasyTierPanel', async () => {
    const snap = await api.getOverlayMeshSnapshot()
    const targetNetId = snap.config.easytierNetworks?.[0]?.id
    const setAutostartSpy = vi.spyOn(api, 'setOverlayAutostart').mockResolvedValue(snap)
    const onSave = vi.fn().mockResolvedValue(true)
    const onUpdateDraft = vi.fn()
    render(
      <EasyTierPanel
        snap={snap}
        draft={snap.config}
        saving={false}
        setErrorMsg={vi.fn()}
        onUpdateDraft={onUpdateDraft}
        onSave={onSave}
        onApplySnapshot={vi.fn()}
        onNotify={vi.fn()}
        pingPortText="80"
        setPingPortText={vi.fn()}
        pingResults={{}}
        pingingId={null}
        onPingPeer={vi.fn()}
        onInstallEasytierNic={vi.fn()}
        etNicBusy={false}
      />
    )
    const autoBtn = screen.getByTestId('easytier-topbar-autostart-toggle')
    const runBtn = screen.getByTestId('easytier-topbar-run-btn')
    expect(autoBtn).toBeInTheDocument()
    expect(runBtn).toBeInTheDocument()
    fireEvent.click(autoBtn)
    await waitFor(() => expect(setAutostartSpy).toHaveBeenCalledTimes(1))
    expect(setAutostartSpy).toHaveBeenCalledWith('network', true, targetNetId)
    expect(onSave).not.toHaveBeenCalled()
  })
})
