import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const repoRoot = path.resolve(__dirname, '..')
const distPages = path.join(repoRoot, 'dist-pages')
const websiteDir = path.join(repoRoot, 'website')
const demoOutDir = path.join(distPages, 'demo')

const basePath = process.env.PAGES_BASE_PATH || '/Prismline/demo/'
const normalizedBase = basePath.endsWith('/') ? basePath : `${basePath}/`

console.log(`[build-pages] cleaning ${distPages}`)
rmSync(distPages, { recursive: true, force: true })
mkdirSync(distPages, { recursive: true })

// 1. Copy official landing site assets
cpSync(websiteDir, distPages, { recursive: true })
mkdirSync(path.join(distPages, 'vendor'), { recursive: true })
cpSync(
  path.join(repoRoot, 'src', 'vendor', 'shiran-theme-v5.js'),
  path.join(distPages, 'vendor', 'shiran-theme-v5.js')
)
for (const file of ['prismline-logo.png', 'favicon.png']) {
  cpSync(path.join(repoRoot, 'public', file), path.join(distPages, file))
}
const fontsSrc = path.join(repoRoot, 'public', 'fonts')
if (existsSync(fontsSrc)) {
  cpSync(fontsSrc, path.join(distPages, 'fonts'), { recursive: true })
}
writeFileSync(path.join(distPages, '.nojekyll'), '', 'utf8')

// 2. Check website JS syntax
execFileSync(process.execPath, ['--check', path.join(websiteDir, 'main.js')], {
  stdio: 'inherit'
})

// 3. Build interactive demo from the real Prismline app
console.log(`[build-pages] building interactive demo at base=${normalizedBase}`)
const viteBin = path.join(repoRoot, 'node_modules', 'vite', 'bin', 'vite.js')
if (!existsSync(viteBin)) {
  throw new Error(`vite binary not found at ${viteBin}`)
}
const viteRes = spawnSync(
  process.execPath,
  [viteBin, 'build', '--outDir', demoOutDir, '--emptyOutDir'],
  {
    cwd: repoRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_BASE_PATH: normalizedBase,
      VITE_DEMO_MODE: '1'
    }
  }
)
if (viteRes.status !== 0) {
  throw new Error(`vite demo build failed with status ${viteRes.status}`)
}

// 4. Post-build integrity checks
const requiredPaths = [
  path.join(distPages, 'index.html'),
  path.join(distPages, 'styles.css'),
  path.join(distPages, 'main.js'),
  path.join(distPages, 'vendor', 'shiran-theme-v5.js'),
  path.join(distPages, 'prismline-logo.png'),
  path.join(distPages, 'favicon.png'),
  path.join(distPages, '.nojekyll'),
  path.join(demoOutDir, 'index.html'),
  ...Array.from({ length: 10 }, (_, idx) =>
    path.join(distPages, 'assets', 'icons', `cap-${String(idx + 1).padStart(2, '0')}.png`)
  )
]
for (const p of requiredPaths) {
  if (!existsSync(p)) {
    throw new Error(`[build-pages] missing required output: ${p}`)
  }
}

const demoAssetsDir = path.join(demoOutDir, 'assets')
const cssFiles = readdirSync(demoAssetsDir).filter((f) => f.endsWith('.css'))
for (const f of cssFiles) {
  const css = readFileSync(path.join(demoAssetsDir, f), 'utf8')
  if (/url\(\s*['"]?\/fonts\//.test(css)) {
    throw new Error(`[build-pages] root-relative /fonts/ URL leaked into ${f}`)
  }
}

const demoHtml = readFileSync(path.join(demoOutDir, 'index.html'), 'utf8')
if (!demoHtml.includes(normalizedBase)) {
  throw new Error(`[build-pages] demo index.html does not reference base path ${normalizedBase}`)
}

console.log(`[build-pages] OK -> ${distPages}`)
