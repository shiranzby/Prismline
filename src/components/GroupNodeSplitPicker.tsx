import { Zap } from 'lucide-react'
import { useMemo } from 'react'
import { formatNodeDelayBadge, getNodeDelayBadgeTone, isNodeDelayTestable, useNodeDelayActions } from '../hooks/useNodeDelayActions'
import type { ProxiesSnapshot, RouteTarget } from '../types/sparklex'
import { orderQuickSwitchGroups } from '../utils/proxyGroups'
import { CSelect, type CSelectOption } from './CSelect'

const FOLLOW_GROUP_VALUE = '__follow_group__'

interface GroupNodeSplitPickerProps {
  value: RouteTarget
  proxies: ProxiesSnapshot
  onChange: (next: RouteTarget) => void
  containerTestId?: string
  groupTestId?: string
  nodeTestId?: string
  groupAriaLabel?: string
  nodeAriaLabel?: string
  followLabel?: string
  className?: string
  disabled?: boolean
}

export function GroupNodeSplitPicker({
  value,
  proxies,
  onChange,
  containerTestId = 'app-default-target-picker',
  groupTestId = 'split-group-select',
  nodeTestId = 'split-node-select',
  groupAriaLabel = '选择策略组',
  nodeAriaLabel = '选择节点（跟随组或锁节点）',
  followLabel = '跟随组当前节点',
  className = '',
  disabled = false
}: GroupNodeSplitPickerProps) {
  const { testingNodes, testingGroups, delayOverrides, testNode, testGroup } = useNodeDelayActions()

  const groups = useMemo(
    () =>
      orderQuickSwitchGroups(
        proxies.groups.filter((g) => !g.hidden && g.name !== 'GLOBAL'),
        proxies.nodes
      ),
    [proxies.groups, proxies.nodes]
  )

  const selectedGroupName = useMemo(() => {
    if ((value.kind === 'proxyGroup' || value.kind === 'proxyNode') && value.group) {
      return value.group
    }
    return groups[0]?.name ?? ''
  }, [groups, value])

  const selectedGroup = useMemo(
    () => groups.find((g) => g.name === selectedGroupName) ?? null,
    [groups, selectedGroupName]
  )

  const groupOptions = useMemo<CSelectOption[]>(() => {
    const opts: CSelectOption[] = groups.map((g) => ({
      value: g.name,
      label: g.name,
      badge: `${g.all.length}`,
      hint: g.now ? `当前: ${g.now}` : undefined
    }))
    if (selectedGroupName && !opts.some((o) => o.value === selectedGroupName)) {
      opts.unshift({
        value: selectedGroupName,
        label: `${selectedGroupName}（缺失）`,
        badge: '失效'
      })
    }
    return opts
  }, [groups, selectedGroupName])

  const nodeOptions = useMemo<CSelectOption[]>(() => {
    if (!selectedGroup) return []
    const opts: CSelectOption[] = [
      {
        value: FOLLOW_GROUP_VALUE,
        label: followLabel,
        badge: '跟随',
        hint: selectedGroup.now ? `当前跟随：${selectedGroup.now}` : '跟随策略组切换'
      }
    ]
    for (const nodeName of selectedGroup.all) {
      const detail = proxies.nodes[nodeName]
      const delay = delayOverrides[nodeName] ?? detail?.delay
      const testable = isNodeDelayTestable(nodeName)
      opts.push({
        value: nodeName,
        label: detail?.dialerProxy ? `⛓ ${nodeName}` : nodeName,
        secondaryBadge: delay != null ? detail?.proxyType : undefined,
        badge: formatNodeDelayBadge(delay, detail?.proxyType),
        badgeTone: getNodeDelayBadgeTone(delay),
        actionTitle: `测速 ${nodeName}`,
        actionBusy: Boolean(testingNodes[nodeName]),
        onAction: testable ? () => void testNode(nodeName) : undefined
      })
    }
    if (value.kind === 'proxyNode' && value.node && !opts.some((o) => o.value === value.node)) {
      opts.push({
        value: value.node,
        label: `${value.node}（已移除）`,
        badge: '失效'
      })
    }
    return opts
  }, [delayOverrides, followLabel, proxies.nodes, selectedGroup, testNode, testingNodes, value])

  const nodeValue = value.kind === 'proxyNode' ? value.node : FOLLOW_GROUP_VALUE
  const isTestingGroup = Boolean(selectedGroup && testingGroups[selectedGroup.name])

  return (
    <div
      data-testid={containerTestId}
      className={`flex flex-wrap sm:flex-nowrap gap-2 items-center ${className}`}
    >
      <div className="min-w-0 max-w-full">
        <CSelect
          value={selectedGroupName}
          options={groupOptions}
          searchable={groupOptions.length > 8}
          disabled={disabled || groupOptions.length === 0}
          ariaLabel={groupAriaLabel}
          testId={groupTestId}
          inferFlags
          autoFitWidth
          maxTriggerWidth={260}
          matchTriggerWidth
          wrapLabels
          placeholder="选择策略组"
          onChange={(nextGroup) => {
            onChange({ kind: 'proxyGroup', group: nextGroup })
          }}
        />
      </div>

      <div className="min-w-0 max-w-full">
        <CSelect
          value={nodeValue}
          options={nodeOptions}
          searchable
          disabled={disabled || !selectedGroup}
          ariaLabel={nodeAriaLabel}
          testId={nodeTestId}
          inferFlags
          mergeActionIntoBadge
          autoFitWidth
          maxTriggerWidth={300}
          matchTriggerWidth
          wrapLabels
          placeholder="选择节点"
          headerAction={
            selectedGroup ? (
              <button
                type="button"
                className="sx-btn-sm text-[11px] whitespace-nowrap"
                disabled={isTestingGroup}
                aria-label="全部测速"
                title="全部测速"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation()
                  void testGroup(selectedGroup.name, selectedGroup.all)
                }}
              >
                <Zap className={`w-3 h-3 ${isTestingGroup ? 'animate-pulse text-[var(--brand-text)]' : ''}`} />
              </button>
            ) : undefined
          }
          onOpenChange={(isOpen) => {
            if (isOpen && selectedGroup) {
              void testGroup(selectedGroup.name, selectedGroup.all, {
                silent: true,
                autoOpenCooldownMs: 2500
              })
            }
          }}
          onChange={(nextNode) => {
            if (!selectedGroupName) return
            if (nextNode === FOLLOW_GROUP_VALUE) {
              onChange({ kind: 'proxyGroup', group: selectedGroupName })
            } else {
              onChange({ kind: 'proxyNode', group: selectedGroupName, node: nextNode })
            }
          }}
        />
      </div>
    </div>
  )
}
