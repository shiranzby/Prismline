import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

function rewritePublicFontCssUrls(base: string): Plugin {
  const normalizedBase = base.endsWith('/') ? base : `${base}/`
  return {
    name: 'rewrite-public-font-css-urls',
    generateBundle(_, bundle) {
      if (normalizedBase === '/') return
      for (const item of Object.values(bundle)) {
        if (item.type === 'asset' && item.fileName.endsWith('.css') && typeof item.source === 'string') {
          item.source = item.source
            .replace(/url\(\s*['"]?\/fonts\//g, `url(${normalizedBase}fonts/`)
        }
      }
    }
  }
}

const configuredBase = process.env.VITE_BASE_PATH || '/'

export default defineConfig({
  base: configuredBase,
  plugins: [react(), tailwindcss(), rewritePublicFontCssUrls(configuredBase)],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/')
          if (norm.includes('/node_modules/')) {
            if (norm.includes('/react-virtuoso/')) return 'vendor-virtuoso'
            if (norm.includes('/js-yaml/')) return 'vendor-yaml'
            if (norm.includes('/@tauri-apps/')) return 'vendor-tauri'
            if (norm.includes('/lucide-react/') || norm.includes('/zustand/')) return 'vendor-ui'
            if (
              norm.includes('/react/') ||
              norm.includes('/react-dom/') ||
              norm.includes('/scheduler/')
            ) {
              return 'vendor-react'
            }
            return undefined
          }
          if (
            /\/src\/components\/(EasyTierPanel|TailscalePanel|OverlayCoexistCard|NicMetricCard|DnsQueryWorkbenchCard|RouteTraceCard|BandwidthSpeedtestCard)\.tsx$/.test(
              norm
            )
          ) {
            return 'app-panels-net'
          }
          if (
            /\/src\/components\/(AppProxySyncPanel|OverridesManagerPanel|CustomNodesManager|NodeCardLayoutStudio|IpPureInspector|TrayHudSettingsPanel|UpdateCenterPanel|BackupSyncPanel|PageSectionHost)\.tsx$/.test(
              norm
            )
          ) {
            return 'app-panels'
          }
          if (/\/src\/components\//.test(norm)) {
            return 'app-components'
          }
          if (/\/src\/(services|store|hooks|utils|types|vendor)\//.test(norm)) {
            return 'app-shared'
          }
          if (norm.includes('/src/pages/Settings.tsx')) return 'pages-settings'
          if (/\/src\/pages\/(Dashboard|Proxies|Profiles)\.tsx$/.test(norm)) return 'pages-core'
          if (/\/src\/pages\/(Connections|Rules|AppProxy|Chains)\.tsx$/.test(norm)) return 'pages-net'
          if (
            /\/src\/pages\/(Toolbox|TrafficStats|OverlayMesh|ProxyPool|NodeMonitor|Resources|LinkAggregation|Logs)\.tsx$/.test(
              norm
            )
          ) {
            return 'pages-ext'
          }
          return undefined
        }
      }
    }
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test-setup.ts'
  }
})
