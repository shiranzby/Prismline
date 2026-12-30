import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../services/api'
import { useAppStore } from '../store/useAppStore'

const NON_TESTABLE_NODES = new Set(['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS', 'COMPATIBLE'])

export type NodeDelayBadgeTone = 'neutral' | 'green' | 'amber' | 'red'

export function isNodeDelayTestable(name: string): boolean {
  const clean = name.trim()
  if (!clean || clean.startsWith('__')) return false
  return !NON_TESTABLE_NODES.has(clean.toUpperCase())
}

export function getNodeDelayBadgeTone(
  delay: number | null | undefined
): NodeDelayBadgeTone {
  if (typeof delay !== 'number' || !Number.isFinite(delay)) {
    return 'neutral'
  }
  if (delay <= 0) return 'red'
  if (delay <= 200) return 'green'
  if (delay <= 2000) return 'amber'
  return 'red'
}

export function getNodeDelayTextClass(delay: number | null | undefined): string {
  switch (getNodeDelayBadgeTone(delay)) {
    case 'green':
      return 'text-[var(--green-ink)]'
    case 'amber':
      return 'text-[var(--amber-ink)]'
    case 'red':
      return 'text-[var(--red-ink)]'
    default:
      return 'text-[var(--muted)]'
  }
}

export function formatNodeDelayBadge(
  delay: number | null | undefined,
  fallback?: string
): string | undefined {
  if (typeof delay === 'number' && Number.isFinite(delay)) {
    return delay > 0 ? `${delay}ms` : '超时'
  }
  return fallback || undefined
}

export interface TestGroupOptions {
  silent?: boolean
  autoOpenCooldownMs?: number
}

export function useNodeDelayActions() {
  const activeProfileId = useAppStore((s) => s.profiles.activeId)
  const refreshProxies = useAppStore((s) => s.refreshProxies)
  const patchNodeDelays = useAppStore((s) => s.patchNodeDelays)
  const notify = useAppStore((s) => s.notify)
  const [testingNodes, setTestingNodes] = useState<Record<string, boolean>>({})
  const [testingGroups, setTestingGroups] = useState<Record<string, boolean>>({})
  const [delayOverrides, setDelayOverrides] = useState<Record<string, number>>({})
  const mountedRef = useRef(true)
  const profileEpochRef = useRef(0)
  const prevProfileIdRef = useRef<string | null | undefined>(activeProfileId)
  const inFlightNodesRef = useRef<Set<string>>(new Set())
  const testingGroupsRef = useRef<Set<string>>(new Set())
  const lastAutoTestedAtRef = useRef<Map<string, number>>(new Map())

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (prevProfileIdRef.current === activeProfileId) return
    prevProfileIdRef.current = activeProfileId
    profileEpochRef.current += 1
    inFlightNodesRef.current.clear()
    testingGroupsRef.current.clear()
    lastAutoTestedAtRef.current.clear()
    setDelayOverrides({})
    setTestingNodes({})
    setTestingGroups({})
  }, [activeProfileId])

  const testNode = useCallback(
    async (nodeName: string) => {
      if (!isNodeDelayTestable(nodeName) || inFlightNodesRef.current.has(nodeName)) return
      const startEpoch = profileEpochRef.current
      inFlightNodesRef.current.add(nodeName)
      setTestingNodes((prev) => ({ ...prev, [nodeName]: true }))
      try {
        const ms = await api.testProxyDelay(nodeName)
        if (mountedRef.current && profileEpochRef.current === startEpoch) {
          setDelayOverrides((prev) => ({ ...prev, [nodeName]: ms }))
          patchNodeDelays({ [nodeName]: ms })
        }
        await refreshProxies().catch(() => undefined)
        if (mountedRef.current && profileEpochRef.current === startEpoch) {
          notify(ms > 0 ? 'ok' : 'info', ms > 0 ? `${nodeName} 延迟 ${ms} ms` : `${nodeName} 测速超时`)
        }
      } catch (e) {
        if (mountedRef.current && profileEpochRef.current === startEpoch) {
          notify('err', `${nodeName} 测速失败：${String(e)}`)
        }
      } finally {
        if (profileEpochRef.current === startEpoch) {
          inFlightNodesRef.current.delete(nodeName)
          if (mountedRef.current) {
            setTestingNodes((prev) => {
              const next = { ...prev }
              delete next[nodeName]
              return next
            })
          }
        }
      }
    },
    [notify, patchNodeDelays, refreshProxies]
  )

  const testGroup = useCallback(
    async (groupKey: string, targets?: string[], opts?: TestGroupOptions) => {
      const key = groupKey || '__all__'
      if (testingGroupsRef.current.has(key)) return
      if (
        opts?.autoOpenCooldownMs &&
        opts.autoOpenCooldownMs > 0 &&
        Date.now() - (lastAutoTestedAtRef.current.get(key) ?? 0) < opts.autoOpenCooldownMs
      ) {
        return
      }
      const startEpoch = profileEpochRef.current
      const pool = Array.from(new Set((targets ?? []).filter(isNodeDelayTestable)))
      testingGroupsRef.current.add(key)
      setTestingGroups((prev) => ({ ...prev, [key]: true }))
      try {
        const settled: Record<string, number> = {}
        let firstHardErr: string | null = null
        if (pool.length > 0) {
          const configured = Number(
            useAppStore.getState().settings?.advanced?.delayTestConcurrency ?? 8
          )
          const concurrency = Number.isFinite(configured)
            ? Math.max(4, Math.min(16, Math.round(configured)))
            : 8
          let cursor = 0
          const worker = async () => {
            while (cursor < pool.length && mountedRef.current && profileEpochRef.current === startEpoch) {
              const idx = cursor
              cursor += 1
              const name = pool[idx]
              if (inFlightNodesRef.current.has(name)) continue
              inFlightNodesRef.current.add(name)
              if (mountedRef.current && profileEpochRef.current === startEpoch) {
                setTestingNodes((prev) => (prev[name] ? prev : { ...prev, [name]: true }))
              }
              let ms: number | null = null
              try {
                ms = await api.testProxyDelay(name)
              } catch (err) {
                const msg = String(err)
                if (/503|504|timeout|超时/i.test(msg)) {
                  ms = 0
                } else if (!firstHardErr) {
                  firstHardErr = msg
                }
              } finally {
                if (profileEpochRef.current === startEpoch) {
                  inFlightNodesRef.current.delete(name)
                  if (mountedRef.current) {
                    setTestingNodes((prev) => {
                      if (!prev[name]) return prev
                      const next = { ...prev }
                      delete next[name]
                      return next
                    })
                  }
                }
              }
              if (ms !== null && profileEpochRef.current === startEpoch) {
                settled[name] = ms
                if (mountedRef.current) {
                  setDelayOverrides((prev) => ({ ...prev, [name]: ms }))
                  patchNodeDelays({ [name]: ms })
                }
              }
            }
          }
          await Promise.all(
            Array.from({ length: Math.min(concurrency, pool.length) }, () => worker())
          )
        } else if (groupKey && groupKey !== '__all__') {
          const fallbackRes = await api.testGroupDelay(groupKey)
          if (profileEpochRef.current !== startEpoch) return
          Object.assign(settled, fallbackRes)
          if (mountedRef.current && Object.keys(fallbackRes).length > 0) {
            setDelayOverrides((prev) => ({ ...prev, ...fallbackRes }))
            patchNodeDelays(fallbackRes)
          }
        }
        if (profileEpochRef.current !== startEpoch) return
        const allFailedHard =
          pool.length > 0 && Object.keys(settled).length === 0 && firstHardErr !== null
        if (!allFailedHard) {
          lastAutoTestedAtRef.current.set(key, Date.now())
        }
        if (!mountedRef.current) return
        if (!opts?.silent) {
          if (allFailedHard) {
            notify('err', `批量测速失败：${firstHardErr}`)
            return
          }
          await refreshProxies().catch(() => undefined)
          if (!mountedRef.current || profileEpochRef.current !== startEpoch) return
          const values = Object.values(settled)
          const okCount = values.filter((v) => v > 0).length
          notify(
            okCount > 0 ? 'ok' : 'info',
            `已完成 ${values.length} 个节点测速（可用 ${okCount} 个）`
          )
        }
      } catch (e) {
        if (mountedRef.current && profileEpochRef.current === startEpoch && !opts?.silent) {
          notify('err', `批量测速失败：${String(e)}`)
        }
      } finally {
        if (profileEpochRef.current === startEpoch) {
          testingGroupsRef.current.delete(key)
          if (mountedRef.current) {
            setTestingGroups((prev) => {
              const next = { ...prev }
              delete next[key]
              return next
            })
          }
        }
      }
    },
    [notify, patchNodeDelays, refreshProxies]
  )

  return {
    testingNodes,
    testingGroups,
    delayOverrides,
    testNode,
    testGroup
  }
}
