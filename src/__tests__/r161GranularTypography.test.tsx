import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fireEvent, render, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { api } from '../services/api'
import { SettingsPage } from '../pages/Settings'
import { applyVisualCustomizationToDocument, useAppStore } from '../store/useAppStore'
import { normalizeAdvancedCustomization } from '../types/sparklex'
import {
  WORKSPACE_PRESETS,
  exportWorkspacePresetJson,
  parseWorkspacePresetJson
} from '../utils/workspacePresets'

const repoRoot = path.resolve(__dirname, '../..')

describe('r161 granular typography, preset card alignment, and v0.9.1 release packaging', () => {
  it('normalizes 5 granular font size fields with scientific defaults, v6->v7 migration, zero fallback, and range clamping', () => {
    const def = normalizeAdvancedCustomization({})
    expect(def.layoutSchemaVersion).toBe(7)
    expect(def.pageTitleFontSizePx).toBe(16)
    expect(def.cardTitleFontSizePx).toBe(15)
    expect(def.sidebarFontSizePx).toBe(13)
    expect(def.rowFontSizePx).toBe(13)
    expect(def.badgeFontSizePx).toBe(11)

    // Uncustomized v6 defaults migrate cleanly to v7 scientific defaults
    const migrated = normalizeAdvancedCustomization({
      layoutSchemaVersion: 6,
      pageTitleFontSizePx: 17,
      cardTitleFontSizePx: 16,
      sidebarFontSizePx: 13,
      rowFontSizePx: 14,
      badgeFontSizePx: 12
    })
    expect(migrated.layoutSchemaVersion).toBe(7)
    expect(migrated.pageTitleFontSizePx).toBe(16)
    expect(migrated.cardTitleFontSizePx).toBe(15)
    expect(migrated.sidebarFontSizePx).toBe(13)
    expect(migrated.rowFontSizePx).toBe(13)
    expect(migrated.badgeFontSizePx).toBe(11)

    // User-customized v6 values stay intact
    const customV6 = normalizeAdvancedCustomization({
      layoutSchemaVersion: 6,
      pageTitleFontSizePx: 17,
      cardTitleFontSizePx: 16,
      sidebarFontSizePx: 13,
      rowFontSizePx: 16,
      badgeFontSizePx: 12
    })
    expect(customV6.pageTitleFontSizePx).toBe(17)
    expect(customV6.rowFontSizePx).toBe(16)

    const clamped = normalizeAdvancedCustomization({
      pageTitleFontSizePx: 0,
      cardTitleFontSizePx: 99,
      sidebarFontSizePx: 5,
      rowFontSizePx: 16.4,
      badgeFontSizePx: 20
    })
    expect(clamped.pageTitleFontSizePx).toBe(16)
    expect(clamped.cardTitleFontSizePx).toBe(22)
    expect(clamped.sidebarFontSizePx).toBe(11)
    expect(clamped.rowFontSizePx).toBe(16)
    expect(clamped.badgeFontSizePx).toBe(15)
  })

  it('writes granular typography CSS variables and round-trips preset allowlist without built-in overrides', () => {
    const adv = normalizeAdvancedCustomization({
      pageTitleFontSizePx: 20,
      cardTitleFontSizePx: 19,
      sidebarFontSizePx: 15,
      rowFontSizePx: 16,
      badgeFontSizePx: 13
    })

    for (const p of WORKSPACE_PRESETS) {
      expect(p.preset.pageTitleFontSizePx).toBeUndefined()
      expect(p.preset.cardTitleFontSizePx).toBeUndefined()
      expect(p.preset.sidebarFontSizePx).toBeUndefined()
      expect(p.preset.rowFontSizePx).toBeUndefined()
      expect(p.preset.badgeFontSizePx).toBeUndefined()
    }

    const exported = exportWorkspacePresetJson(adv, 'dark')
    const parsed = parseWorkspacePresetJson(exported)
    expect(parsed.preset.pageTitleFontSizePx).toBe(20)
    expect(parsed.preset.cardTitleFontSizePx).toBe(19)
    expect(parsed.preset.sidebarFontSizePx).toBe(15)
    expect(parsed.preset.rowFontSizePx).toBe(16)
    expect(parsed.preset.badgeFontSizePx).toBe(13)

    const clampedPreset = parseWorkspacePresetJson(
      JSON.stringify({
        schema: 'prismline-workspace-preset',
        version: 1,
        preset: {
          pageTitleFontSizePx: 40,
          cardTitleFontSizePx: 8,
          sidebarFontSizePx: 25,
          rowFontSizePx: 9,
          badgeFontSizePx: 20
        }
      })
    )
    expect(clampedPreset.preset.pageTitleFontSizePx).toBe(24)
    expect(clampedPreset.preset.cardTitleFontSizePx).toBe(13)
    expect(clampedPreset.preset.sidebarFontSizePx).toBe(18)
    expect(clampedPreset.preset.rowFontSizePx).toBe(11)
    expect(clampedPreset.preset.badgeFontSizePx).toBe(15)

    const prevSettings = useAppStore.getState().settings
    if (prevSettings) {
      applyVisualCustomizationToDocument({ ...prevSettings, advanced: adv })
      const rootStyle = document.documentElement.style
      expect(rootStyle.getPropertyValue('--fs-page-title')).toBe('20px')
      expect(rootStyle.getPropertyValue('--fs-card-title')).toBe('19px')
      expect(rootStyle.getPropertyValue('--fs-sidebar-nav')).toBe('15px')
      expect(rootStyle.getPropertyValue('--fs-row-text')).toBe('16px')
      expect(rootStyle.getPropertyValue('--fs-row-badge')).toBe('13px')
      applyVisualCustomizationToDocument(prevSettings)
    }
  })

  it('renders aligned preset cards and interactive granular font size sliders with reset', async () => {
    const prevSettings = useAppStore.getState().settings
    try {
      await useAppStore.getState().bootstrap()
      const view = render(<SettingsPage />)
      for (const id of ['classic-clean', 'glass-acrylic', 'prism-liquid']) {
        const btn = await view.findByTestId(`workspace-preset-${id}`)
        expect(btn.className).toContain('flex-col')
        expect(btn.className).toContain('items-start')
        expect(btn.className).toContain('justify-start')
        const desc = btn.children[1] as HTMLElement
        expect(desc.className).toContain('sx-row-badge')
        expect(desc.className).toContain('font-normal')
        expect(desc.textContent?.trim().length).toBeGreaterThan(0)
      }

      const sliderExpectations = [
        ['font-size-slider', '基础正文字号 增大', '--app-font-size', '15px'],
        ['page-title-font-size-slider', '顶栏页面标题字号 增大', '--fs-page-title', '17px'],
        ['card-title-font-size-slider', '卡片标题字号 增大', '--fs-card-title', '16px'],
        ['sidebar-font-size-slider', '侧边栏导航字号 增大', '--fs-sidebar-nav', '14px'],
        ['row-font-size-slider', '列表与单行字号 增大', '--fs-row-text', '14px'],
        ['badge-font-size-slider', '标签与说明字号 增大', '--fs-row-badge', '12px']
      ] as const

      for (const [testId, plusLabel, cssVar, expected] of sliderExpectations) {
        const wrapper = view.getByTestId(testId)
        const plusBtn = wrapper.querySelector(`button[aria-label="${plusLabel}"]`) as HTMLButtonElement
        expect(plusBtn).not.toBeNull()
        fireEvent.click(plusBtn)
        expect(document.documentElement.style.getPropertyValue(cssVar)).toBe(expected)
      }

      expect(view.getByTestId('typography-live-preview')).toBeInTheDocument()
      expect(view.getByTestId('preview-base-font')).toBeInTheDocument()
      const sidebarPreview = view.getByTestId('preview-sidebar-nav')
      expect(sidebarPreview.className).toContain('sx-sidebar-font')

      fireEvent.click(view.getByRole('tab', { name: /代理与网络/ }))
      const pacCard = await view.findByTestId('settings-pac-card')
      expect(pacCard.textContent).toContain('开启后自动同步当前系统网络代理配置')
      expect(pacCard.textContent).not.toMatch(/Srun|深澜|PPPoE|拨号/i)

      fireEvent.click(view.getByRole('tab', { name: /常规与外观/ }))
      await view.findByTestId('reset-font-sizes-btn')

      // One-click scientific typography presets
      fireEvent.click(view.getByTestId('typography-preset-compact'))
      expect(document.documentElement.style.getPropertyValue('--app-font-size')).toBe('13px')
      expect(document.documentElement.style.getPropertyValue('--fs-page-title')).toBe('15px')
      expect(document.documentElement.style.getPropertyValue('--fs-row-text')).toBe('12px')

      fireEvent.click(view.getByTestId('typography-preset-comfortable'))
      expect(document.documentElement.style.getPropertyValue('--app-font-size')).toBe('15px')
      expect(document.documentElement.style.getPropertyValue('--fs-page-title')).toBe('18px')
      expect(document.documentElement.style.getPropertyValue('--fs-row-badge')).toBe('12px')

      fireEvent.click(view.getByTestId('reset-font-sizes-btn'))
      await waitFor(() => {
        expect(document.documentElement.style.getPropertyValue('--app-font-size')).toBe('14px')
        expect(document.documentElement.style.getPropertyValue('--fs-page-title')).toBe('16px')
        expect(document.documentElement.style.getPropertyValue('--fs-card-title')).toBe('15px')
        expect(document.documentElement.style.getPropertyValue('--fs-sidebar-nav')).toBe('13px')
        expect(document.documentElement.style.getPropertyValue('--fs-row-text')).toBe('13px')
        expect(document.documentElement.style.getPropertyValue('--fs-row-badge')).toBe('11px')
      })

      view.unmount()
    } finally {
      useAppStore.setState({ settings: prevSettings })
      if (prevSettings) applyVisualCustomizationToDocument(prevSettings)
    }
  })

  it('persists typography preset in a single atomic save and rolls back drafts and CSS vars on failure', async () => {
    const prevSettings = useAppStore.getState().settings
    const saveSpy = vi.spyOn(api, 'saveSettings')
    try {
      await useAppStore.getState().bootstrap()
      const base = useAppStore.getState().settings!
      const baseAdv = normalizeAdvancedCustomization(base.advanced)
      const view = render(<SettingsPage />)
      const compactBtn = await view.findByTestId('typography-preset-compact')
      saveSpy.mockClear()

      fireEvent.click(compactBtn)
      await waitFor(() => {
        expect(saveSpy).toHaveBeenCalledTimes(1)
        expect(useAppStore.getState().settings?.font.fontSize).toBe(13)
      })
      const savedAdv = normalizeAdvancedCustomization(useAppStore.getState().settings?.advanced)
      expect(savedAdv.pageTitleFontSizePx).toBe(15)
      expect(savedAdv.cardTitleFontSizePx).toBe(14)
      expect(savedAdv.sidebarFontSizePx).toBe(12)
      expect(savedAdv.rowFontSizePx).toBe(12)
      expect(savedAdv.badgeFontSizePx).toBe(11)

      // Now simulate save failure and confirm full rollback of all 6 drafts and CSS variables.
      saveSpy.mockClear()
      saveSpy.mockRejectedValueOnce(new Error('disk full'))
      fireEvent.click(view.getByTestId('typography-preset-comfortable'))

      await waitFor(() => {
        expect(saveSpy).toHaveBeenCalledTimes(1)
        expect(document.documentElement.style.getPropertyValue('--app-font-size')).toBe('13px')
        expect(document.documentElement.style.getPropertyValue('--fs-page-title')).toBe('15px')
        expect(document.documentElement.style.getPropertyValue('--fs-card-title')).toBe('14px')
        expect(document.documentElement.style.getPropertyValue('--fs-sidebar-nav')).toBe('12px')
        expect(document.documentElement.style.getPropertyValue('--fs-row-text')).toBe('12px')
        expect(document.documentElement.style.getPropertyValue('--fs-row-badge')).toBe('11px')
      })

      expect(view.getByTestId('typography-preset-compact')).toHaveAttribute('aria-pressed', 'true')
      expect(view.getByTestId('typography-preset-comfortable')).toHaveAttribute('aria-pressed', 'false')

      // Reset back to baseline for clean isolation
      saveSpy.mockClear()
      fireEvent.click(view.getByTestId('reset-font-sizes-btn'))
      await waitFor(() => {
        expect(saveSpy).toHaveBeenCalledTimes(1)
        expect(useAppStore.getState().settings?.font.fontSize).toBe(base.font.fontSize)
        const resetAdv = normalizeAdvancedCustomization(useAppStore.getState().settings?.advanced)
        expect(resetAdv.pageTitleFontSizePx).toBe(baseAdv.pageTitleFontSizePx)
      })
      view.unmount()
    } finally {
      saveSpy.mockRestore()
      useAppStore.setState({ settings: prevSettings })
      if (prevSettings) applyVisualCustomizationToDocument(prevSettings)
    }
  })

  it('hardens bundled cores packaging and synchronizes v0.9.1 across manifests and curated release notes', () => {
    const prepareScript = readFileSync(path.join(repoRoot, 'scripts/prepare-bundled-cores.mjs'), 'utf8')
    expect(prepareScript).toContain("GOTOOLCHAIN: 'auto'")
    expect(prepareScript).toContain('tailscale.com/version.shortStamp=')
    expect(prepareScript).toContain('tailscale.com/version.longStamp=')
    expect(prepareScript).toContain("hostname === 'api.github.com'")
    expect(prepareScript).toContain('SEMVER_TAG_RE')
    expect(prepareScript).toContain("'tar.exe'")
    expect(prepareScript).not.toContain("'powershell.exe'")

    const releaseYml = readFileSync(path.join(repoRoot, '.github/workflows/release.yml'), 'utf8')
    expect(releaseYml).toContain('GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}')
    expect(releaseYml).toContain('body_path: ${{ runner.temp }}/release-notes.md')
    expect(releaseYml).toContain('generate_release_notes: false')
    expect(releaseYml).not.toContain('dist-release/release-notes.md')

    const changelog = readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8')
    const sectionStart = changelog.indexOf('## [0.9.1]')
    expect(sectionStart).toBeGreaterThanOrEqual(0)
    const sectionBodyStart = changelog.indexOf('\n', sectionStart) + 1
    const nextSectionIdx = changelog.indexOf('\n## [', sectionBodyStart)
    const sectionBody = changelog.slice(sectionBodyStart, nextSectionIdx === -1 ? undefined : nextSectionIdx)
    expect(sectionBody).toContain('Readability, contrast & packaging polish')
    expect(sectionBody).not.toMatch(/Srun|深澜|PPPoE|\bRAS\b|拨号|dial-?up|Win10/i)

    const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
    const tauri = JSON.parse(readFileSync(path.join(repoRoot, 'src-tauri/tauri.conf.json'), 'utf8'))
    const cargo = readFileSync(path.join(repoRoot, 'src-tauri/Cargo.toml'), 'utf8')
    const lock = readFileSync(path.join(repoRoot, 'src-tauri/Cargo.lock'), 'utf8')
    const websiteHtml = readFileSync(path.join(repoRoot, 'website/index.html'), 'utf8')
    const apiSrc = readFileSync(path.join(repoRoot, 'src/services/api.ts'), 'utf8')
    expect(pkg.version).toBe('0.9.1')
    expect(tauri.version).toBe('0.9.1')
    expect(cargo).toMatch(/name = "prismline"\r?\nversion = "0\.9\.1"/)
    expect(lock).toMatch(/name = "prismline"\r?\nversion = "0\.9\.1"/)
    expect(websiteHtml).not.toContain('0.9.0')
    expect(websiteHtml).toContain('Prismline_0.9.1_x64-setup.exe')
    expect(apiSrc).toContain("currentVersion: '0.9.1'")
    expect(apiSrc).toContain("latestVersion: 'v0.9.1'")

    const layoutSrc = readFileSync(path.join(repoRoot, 'src/components/Layout.tsx'), 'utf8')
    expect(layoutSrc).toContain('sx-status-card')
    expect(layoutSrc).toContain('sx-status-card-title font-medium text-[var(--muted)]">状态摘要')
    expect(layoutSrc).not.toContain('text-[var(--muted)]/80">状态摘要')
    expect(layoutSrc).toContain('sx-status-card-speed')
    expect(layoutSrc).not.toContain('text-[10px] font-medium text-[var(--muted)]/80">状态摘要')

    const settingsSrc = readFileSync(path.join(repoRoot, 'src/pages/Settings.tsx'), 'utf8')
    expect(settingsSrc).not.toMatch(/深澜|Srun/)

    const logsSrc = readFileSync(path.join(repoRoot, 'src/pages/Logs.tsx'), 'utf8')
    expect(logsSrc).toContain('sx-log-badge min-w-[4.4ch]')
    expect(logsSrc).toContain('sx-log-badge min-w-[5.4ch]')
    expect(logsSrc).not.toContain('text-[12.5px]')

    const appCss = readFileSync(path.join(repoRoot, 'src/styles/app.css'), 'utf8')
    expect(appCss).toContain('.sx-sidebar-font')
    expect(appCss).toContain('.sx-log-badge')
    expect(appCss).toContain('.sx-status-card')
    expect(appCss).toContain('var(--fs-sidebar-nav')

    const sysproxySrc = readFileSync(path.join(repoRoot, 'src-tauri/src/sysproxy.rs'), 'utf8')
    expect(sysproxySrc).toContain('RasEnumConnectionsW')
    expect(sysproxySrc).toContain('RasEnumEntriesW')
    expect(sysproxySrc).toContain('INTERNET_OPTION_PER_CONNECTION_OPTION')
    expect(sysproxySrc).toContain('GlobalFree')
    expect(sysproxySrc).toContain('dialup_snapshots')
    const cargoSrc = readFileSync(path.join(repoRoot, 'src-tauri/Cargo.toml'), 'utf8')
    expect(cargoSrc).toContain('"Win32_NetworkManagement_Rras"')
  })
})
