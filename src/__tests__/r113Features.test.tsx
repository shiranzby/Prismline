import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ContextMenuProvider, useContextMenu } from '../components/ContextMenu'
import { CSelect } from '../components/CSelect'
import { EasyTierPanel } from '../components/EasyTierPanel'
import { NicMetricCard } from '../components/NicMetricCard'
import { ServiceBrandIcon } from '../components/ServiceBrandIcon'
import { getNodeDelayBadgeTone, getNodeDelayTextClass } from '../hooks/useNodeDelayActions'
import { OverlayMeshPage } from '../pages/OverlayMesh'
import { api } from '../services/api'
import type { OverlayMeshConfig } from '../types/sparklex'

afterEach(() => {
  cleanup()
})

describe('R113 feature suite', () => {
  it('grades node delay badge tones at exact thresholds', () => {
    expect(getNodeDelayBadgeTone(null)).toBe('neutral')
    expect(getNodeDelayBadgeTone(undefined)).toBe('neutral')
    expect(getNodeDelayBadgeTone(0)).toBe('red')
    expect(getNodeDelayBadgeTone(-5)).toBe('red')
    expect(getNodeDelayBadgeTone(1)).toBe('green')
    expect(getNodeDelayBadgeTone(200)).toBe('green')
    expect(getNodeDelayBadgeTone(201)).toBe('amber')
    expect(getNodeDelayBadgeTone(2000)).toBe('amber')
    expect(getNodeDelayBadgeTone(2001)).toBe('red')

    expect(getNodeDelayTextClass(120)).toContain('--green-ink')
    expect(getNodeDelayTextClass(350)).toContain('--amber-ink')
    expect(getNodeDelayTextClass(0)).toContain('--red-ink')
    expect(getNodeDelayTextClass(2500)).toContain('--red-ink')
    expect(getNodeDelayTextClass(undefined)).toContain('--muted')
  })

  it('renders CSelect option badges with color tone attributes', () => {
    render(
      <CSelect
        value="sg"
        ariaLabel="测试节点"
        onChange={vi.fn()}
        options={[
          { value: 'sg', label: 'SG', badge: '77ms', badgeTone: 'green' },
          { value: 'us', label: 'US', badge: '280ms', badgeTone: 'amber' },
          { value: 'hk', label: 'HK', badge: '超时', badgeTone: 'red' },
          { value: 'auto', label: 'Auto', badge: 'URLTest', badgeTone: 'neutral' }
        ]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: '测试节点' }))
    const listbox = within(screen.getByRole('listbox'))
    expect(listbox.getByText('77ms').closest('[data-badge-tone]')?.getAttribute('data-badge-tone')).toBe('green')
    expect(listbox.getByText('280ms').closest('[data-badge-tone]')?.getAttribute('data-badge-tone')).toBe('amber')
    expect(listbox.getByText('超时').closest('[data-badge-tone]')?.getAttribute('data-badge-tone')).toBe('red')
    expect(listbox.getByText('URLTest').closest('[data-badge-tone]')?.getAttribute('data-badge-tone')).toBe('neutral')
  })

  it('renders accurate AI brand icons for ChatGPT, Claude and Gemini', () => {
    const { container } = render(
      <div>
        <ServiceBrandIcon serviceId="chatgpt" label="ChatGPT" size="sm" />
        <ServiceBrandIcon serviceId="claude" label="Claude" size="sm" />
        <ServiceBrandIcon serviceId="gemini" label="Gemini" size="sm" />
      </div>
    )
    const svgs = container.querySelectorAll('svg')
    expect(svgs.length).toBe(3)
    // ChatGPT uses #10A37F background with complex knot path
    expect(svgs[0].innerHTML).toContain('#10A37F')
    expect(svgs[0].innerHTML).toContain('M22.2819')
    // Claude uses #D97757 background with 12-ray organic sunburst path
    expect(svgs[1].innerHTML).toContain('#D97757')
    expect(svgs[1].innerHTML).toContain('M4.709')
    // Gemini uses clean white backing with gradient concave 4-point star
    expect(svgs[2].innerHTML).toContain('#FFFFFF')
    expect(svgs[2].innerHTML).toContain('#1BA1E3')
    expect(svgs[2].innerHTML).toContain('M12 3.2C')
  })

  it('renders NicMetricCard, supports swap and advanced metric editing', async () => {
    const onNotify = vi.fn()
    render(
      <ContextMenuProvider>
        <NicMetricCard onNotify={onNotify} />
      </ContextMenuProvider>
    )
    await waitFor(() => {
      expect(screen.getByTestId('nic-metric-row-12')).toBeInTheDocument()
      expect(screen.getByTestId('nic-metric-row-7')).toBeInTheDocument()
      expect(screen.getByTestId('nic-swap-btn')).not.toBeDisabled()
    })
    fireEvent.click(screen.getByTestId('nic-swap-btn'))
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith('ok', expect.stringContaining('对调'))
    })
    fireEvent.click(screen.getByTestId('nic-metric-advanced-toggle'))
    expect(screen.getByTestId('nic-metric-advanced-12')).toBeInTheDocument()
    const input = screen.getByLabelText('以太网 IPv4 跃点数') as HTMLInputElement
    fireEvent.change(input, { target: { value: '15' } })
    fireEvent.click(screen.getByTestId('nic-apply-btn-12'))
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith('ok', expect.stringContaining('自定义跃点'))
    })
  })

  it('renders OverlayMesh top 50/50 split layout with coexist card and NIC install buttons', async () => {
    render(
      <ContextMenuProvider>
        <OverlayMeshPage />
      </ContextMenuProvider>
    )
    await waitFor(() => {
      expect(screen.getByTestId('overlay-top-split-grid')).toBeInTheDocument()
      expect(screen.getByTestId('overlay-workbench-card')).toBeInTheDocument()
      expect(screen.getByTestId('overlay-coexist-card')).toBeInTheDocument()
      expect(screen.getByTestId('overlay-install-et-nic-btn')).toBeInTheDocument()
      expect(screen.getByTestId('overlay-install-ts-nic-btn')).toBeInTheDocument()
    })
    expect(screen.getByTestId('overlay-top-split-grid').className).toContain('xl:grid-cols-2')
  })

  it('makes EasyTier chart edge-to-edge with 1m/1h/24h tabs and handles create/delete fallback', async () => {
    const snap = await api.getOverlayMeshSnapshot()
    const baseNet = snap.config.easytierNetworks![0]
    const net2 = { ...structuredClone(baseNet), id: 'mesh-second', instanceName: 'second-net', networkName: 'second-net' }
    const initialDraft: OverlayMeshConfig = {
      ...snap.config,
      easytierActiveNetworkId: net2.id,
      easytierNetworks: [baseNet, net2]
    }
    let latestDraft: OverlayMeshConfig = initialDraft
    function StatefulHarness() {
      const [draft, setDraft] = useState<OverlayMeshConfig>(initialDraft)
      latestDraft = draft
      return (
        <ContextMenuProvider>
          <EasyTierPanel
            snap={{
              ...snap,
              easytierInstances: [
                {
                  networkId: net2.id,
                  running: true,
                  runMode: 'normal',
                  pid: 1234,
                  rpcPort: 15888,
                  upBps: 2048,
                  downBps: 4096,
                  txTotalBytes: 10000,
                  rxTotalBytes: 20000,
                  nodeDetail: null,
                  peers: [],
                  events: [],
                  lastError: null,
                  history1m: [{ tsMs: 1, upBps: 1000, downBps: 2000 }],
                  history1h: [{ tsMs: 2, upBps: 1500, downBps: 3000 }],
                  history24h: [{ tsMs: 3, upBps: 2000, downBps: 4000 }]
                }
              ]
            }}
            draft={draft}
            saving={false}
            setErrorMsg={vi.fn()}
            onUpdateDraft={(fn) => setDraft((prev) => fn(prev))}
            onSave={vi.fn().mockResolvedValue(true)}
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
        </ContextMenuProvider>
      )
    }
    render(<StatefulHarness />)

    await waitFor(() => {
      const svg = screen.getByTestId('easytier-throughput-svg')
      expect(svg.getAttribute('preserveAspectRatio')).toBe('none')
    })
    expect(screen.getByTestId('easytier-chart-window-tabs')).toBeInTheDocument()
    fireEvent.click(screen.getByText('24小时'))
    expect(screen.getByText(/-24 小时/)).toBeInTheDocument()

    // Deleting net2 must fall back to previous network (baseNet)
    fireEvent.click(screen.getByRole('button', { name: '删除当前网络配置' }))
    await waitFor(() => {
      expect(latestDraft.easytierActiveNetworkId).toBe(baseNet.id)
    })

    // Creating a new network must auto-select it and switch to edit mode
    fireEvent.click(screen.getByTestId('easytier-create-network-btn'))
    await waitFor(() => {
      expect(latestDraft.easytierNetworks?.length).toBe(2)
      expect(latestDraft.easytierActiveNetworkId).toBe(latestDraft.easytierNetworks?.[1].id)
      expect(screen.getByTestId('easytier-view-edit').getAttribute('aria-selected')).toBe('true')
    })
  })

  it('replaces default context menu with global, editable and custom menus', () => {
    const customAction = vi.fn()
    function Harness() {
      const { openContextMenu } = useContextMenu()
      return (
        <div>
          <div data-testid="blank-area">空白</div>
          <input data-testid="edit-input" defaultValue="hello" />
          <div
            data-testid="custom-card"
            onContextMenu={(e) => {
              openContextMenu(e, [{ id: 'do-it', label: '自定义动作', onSelect: customAction }])
            }}
          >
            卡片
          </div>
        </div>
      )
    }

    render(
      <ContextMenuProvider>
        <Harness />
      </ContextMenuProvider>
    )

    // 1. Blank area opens global menu and cancels default browser menu
    const blankEv = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 80 })
    fireEvent(screen.getByTestId('blank-area'), blankEv)
    expect(blankEv.defaultPrevented).toBe(true)
    expect(screen.getByTestId('prismline-context-menu')).toBeInTheDocument()
    expect(screen.getByTestId('ctx-item-global-refresh')).toBeInTheDocument()

    // Escape closes it
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('prismline-context-menu')).toBeNull()

    // 2. Editable input opens edit menu
    fireEvent.contextMenu(screen.getByTestId('edit-input'))
    expect(screen.getByTestId('ctx-item-edit-paste')).toBeInTheDocument()
    expect(screen.getByTestId('ctx-item-edit-select-all')).toBeInTheDocument()

    // 3. Custom card opens custom menu and triggers handler
    fireEvent.contextMenu(screen.getByTestId('custom-card'))
    fireEvent.click(screen.getByTestId('ctx-item-do-it'))
    expect(customAction).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('prismline-context-menu')).toBeNull()
  })
})
