import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const sidecarDir = path.join(rootDir, 'src-tauri', 'resources', 'sidecar')

function parseArgs(argv) {
  let arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  let skipTailscale = false
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--arch' && argv[i + 1]) {
      arch = argv[i + 1].toLowerCase()
      i += 1
    } else if (arg.startsWith('--arch=')) {
      arch = arg.slice('--arch='.length).toLowerCase()
    } else if (arg === '--skip-tailscale') {
      skipTailscale = true
    }
  }
  if (arch === 'amd64' || arch === 'x86_64') arch = 'x64'
  if (arch === 'aarch64') arch = 'arm64'
  if (arch !== 'x64' && arch !== 'arm64') {
    throw new Error(`不支持的架构: ${arch}（仅支持 x64 / arm64）`)
  }
  return { arch, goArch: arch === 'arm64' ? 'arm64' : 'amd64', skipTailscale }
}

const SEMVER_TAG_RE = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

function headers(url) {
  const h = {
    'User-Agent': 'Prismline-Build-Packager/1.0'
  }
  const hostname = new URL(url).hostname.toLowerCase()
  if (hostname === 'api.github.com') {
    h.Accept = 'application/vnd.github+json'
    if (process.env.GITHUB_TOKEN) {
      h.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
    }
  }
  return h
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: headers(url) })
  if (!res.ok) {
    throw new Error(`请求失败 HTTP ${res.status}: ${url}`)
  }
  return res.json()
}

async function downloadFile(url, destPath) {
  console.log(`[prepare-cores] Downloading ${url}`)
  const res = await fetch(url, { headers: { 'User-Agent': 'Prismline-Build-Packager/1.0' } })
  if (!res.ok) {
    throw new Error(`下载失败 HTTP ${res.status}: ${url}`)
  }
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length < 1024) {
    throw new Error(`下载文件异常过小 (${buf.length} bytes): ${url}`)
  }
  writeFileSync(destPath, buf)
  return buf.length
}

function assertPeHeader(filePath) {
  const data = readFileSync(filePath)
  if (data.length < 1024 || data[0] !== 0x4d || data[1] !== 0x5a) {
    throw new Error(`PE 文件头校验失败（非有效 MZ 二进制）: ${filePath}`)
  }
}

function sha256File(filePath) {
  const h = createHash('sha256')
  h.update(readFileSync(filePath))
  return h.digest('hex').toUpperCase()
}

function runChecked(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { stdio: 'inherit', ...opts })
  if (res.error) throw res.error
  if (typeof res.status === 'number' && res.status !== 0) {
    throw new Error(`${cmd} exited with status ${res.status}`)
  }
}

function extractZip(zipPath, outDir) {
  mkdirSync(outDir, { recursive: true })
  if (process.platform === 'win32') {
    const tarRes = spawnSync('tar.exe', ['-xf', zipPath, '-C', outDir], { stdio: 'inherit' })
    if (!tarRes.error && tarRes.status === 0) {
      return
    }
    console.warn(
      `[prepare-cores] tar.exe failed (${tarRes.error?.message ?? `exit ${tarRes.status}`}), falling back to pwsh Expand-Archive`
    )
    runChecked('pwsh', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${outDir.replace(/'/g, "''")}' -Force`
    ])
  } else {
    runChecked('unzip', ['-q', '-o', zipPath, '-d', outDir])
  }
}

function findFilesRecursive(dir) {
  const results = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...findFilesRecursive(full))
    } else if (entry.isFile()) {
      results.push(full)
    }
  }
  return results
}

function pickMihomoAsset(assets, arch) {
  const byName = (pred) => assets.find((a) => pred(String(a.name || '')))
  if (arch === 'arm64') {
    return (
      byName(
        (n) =>
          n.startsWith('mihomo-windows-arm64-') &&
          n.endsWith('.zip') &&
          !n.includes('-go120') &&
          !n.includes('-go121')
      ) || byName((n) => n.startsWith('mihomo-windows-arm64-') && n.endsWith('.zip'))
    )
  }
  return (
    byName((n) => n.startsWith('mihomo-windows-amd64-compatible-') && n.endsWith('.zip')) ||
    byName(
      (n) =>
        n.startsWith('mihomo-windows-amd64-') &&
        n.endsWith('.zip') &&
        !n.includes('-v1-') &&
        !n.includes('-v2-') &&
        !n.includes('-v3-') &&
        !n.includes('-go120') &&
        !n.includes('-go121')
    ) ||
    byName((n) => n.startsWith('mihomo-windows-amd64-') && n.endsWith('.zip'))
  )
}

function pickEasyTierAsset(assets, arch) {
  const prefix = arch === 'arm64' ? 'easytier-windows-arm64-' : 'easytier-windows-x86_64-'
  return assets.find((a) => {
    const n = String(a.name || '')
    return n.startsWith(prefix) && n.endsWith('.zip') && !n.toLowerCase().includes('gui')
  })
}

async function prepareMihomo(workDir, arch, manifestEntries) {
  const release = await fetchJson('https://api.github.com/repos/MetaCubeX/mihomo/releases/latest')
  const tag = String(release.tag_name || 'unknown')
  const asset = pickMihomoAsset(release.assets || [], arch)
  if (!asset || !asset.browser_download_url) {
    throw new Error(`未找到适用于 Windows ${arch} 的 Mihomo 官方发布包 (${tag})`)
  }
  const zipPath = path.join(workDir, asset.name)
  const extractDir = path.join(workDir, 'mihomo-ext')
  await downloadFile(asset.browser_download_url, zipPath)
  extractZip(zipPath, extractDir)

  const exes = findFilesRecursive(extractDir).filter((p) => p.toLowerCase().endsWith('.exe'))
  if (exes.length === 0) {
    throw new Error(`Mihomo 压缩包内未找到 .exe 文件: ${asset.name}`)
  }
  const dst = path.join(sidecarDir, 'mihomo.exe')
  copyFileSync(exes[0], dst)
  assertPeHeader(dst)
  manifestEntries.push({
    component: 'mihomo',
    version: tag,
    license: 'GPL-3.0-only',
    source: 'https://github.com/MetaCubeX/mihomo',
    file: 'mihomo.exe',
    bytes: statSync(dst).size,
    sha256: sha256File(dst)
  })
  console.log(`[prepare-cores] Ready: mihomo.exe (${tag})`)
}

async function prepareEasyTier(workDir, arch, manifestEntries) {
  const release = await fetchJson('https://api.github.com/repos/EasyTier/EasyTier/releases/latest')
  const tag = String(release.tag_name || 'unknown')
  const asset = pickEasyTierAsset(release.assets || [], arch)
  if (!asset || !asset.browser_download_url) {
    throw new Error(`未找到适用于 Windows ${arch} 的 EasyTier 官方发布包 (${tag})`)
  }
  const zipPath = path.join(workDir, asset.name)
  const extractDir = path.join(workDir, 'easytier-ext')
  await downloadFile(asset.browser_download_url, zipPath)
  extractZip(zipPath, extractDir)

  const files = findFilesRecursive(extractDir)
  const wanted = [
    { match: 'easytier-core.exe', out: 'easytier-core.exe', license: 'Apache-2.0', required: true },
    { match: 'easytier-cli.exe', out: 'easytier-cli.exe', license: 'Apache-2.0', required: true },
    { match: 'wintun.dll', out: 'wintun.dll', license: 'GPL-2.0 / Prebuilt Wintun', required: true },
    { match: 'packet.dll', out: 'Packet.dll', license: 'Npcap / WinPcap runtime', required: false }
  ]

  for (const item of wanted) {
    const found = files.find((p) => path.basename(p).toLowerCase() === item.match)
    if (!found) {
      if (item.required) {
        throw new Error(`EasyTier 压缩包内缺少必需文件 ${item.out}: ${asset.name}`)
      }
      continue
    }
    const dst = path.join(sidecarDir, item.out)
    copyFileSync(found, dst)
    assertPeHeader(dst)
    manifestEntries.push({
      component: item.out === 'wintun.dll' ? 'wintun' : 'easytier',
      version: tag,
      license: item.license,
      source: 'https://github.com/EasyTier/EasyTier',
      file: item.out,
      bytes: statSync(dst).size,
      sha256: sha256File(dst)
    })
    console.log(`[prepare-cores] Ready: ${item.out} (${tag})`)
  }
}

async function resolveTailscaleTag() {
  try {
    const stable = await fetchJson('https://pkgs.tailscale.com/stable/?mode=json')
    const ver = String(stable.Version || '').trim()
    if (SEMVER_TAG_RE.test(ver)) {
      return ver.startsWith('v') ? ver : `v${ver}`
    }
  } catch (err) {
    console.warn(`[prepare-cores] pkgs.tailscale.com lookup failed, falling back to GitHub API: ${err.message}`)
  }
  const latest = await fetchJson('https://api.github.com/repos/tailscale/tailscale/releases/latest')
  const tag = String(latest.tag_name || '').trim()
  if (!tag || !SEMVER_TAG_RE.test(tag)) {
    throw new Error(`无法解析有效的 Tailscale 最新稳定版本 tag: ${tag}`)
  }
  return tag
}

async function prepareTailscale(workDir, goArch, manifestEntries) {
  let tag = await resolveTailscaleTag()
  const repoDir = path.join(workDir, 'tailscale-src')
  console.log(`[prepare-cores] Cloning tailscale/tailscale @ ${tag}`)
  let cloned = spawnSync(
    'git',
    ['clone', '--depth', '1', '--branch', tag, 'https://github.com/tailscale/tailscale.git', repoDir],
    { stdio: 'inherit' }
  )
  if (cloned.status !== 0) {
    rmSync(repoDir, { recursive: true, force: true })
    const latest = await fetchJson('https://api.github.com/repos/tailscale/tailscale/releases/latest')
    tag = String(latest.tag_name || '').trim()
    if (!tag || !SEMVER_TAG_RE.test(tag)) {
      throw new Error(`无法克隆 Tailscale 源码仓库（无效 tag: ${tag}）`)
    }
    console.log(`[prepare-cores] Retrying clone tailscale/tailscale @ ${tag}`)
    runChecked('git', [
      'clone',
      '--depth',
      '1',
      '--branch',
      tag,
      'https://github.com/tailscale/tailscale.git',
      repoDir
    ])
  }

  if (!SEMVER_TAG_RE.test(tag)) {
    throw new Error(`Tailscale tag 格式非法: ${tag}`)
  }
  const ver = tag.replace(/^v/, '')
  const goEnv = {
    ...process.env,
    GOOS: 'windows',
    GOARCH: goArch,
    CGO_ENABLED: '0',
    GOTOOLCHAIN: 'auto'
  }
  const ldflags = `-s -w -X tailscale.com/version.shortStamp=${ver} -X tailscale.com/version.longStamp=${ver}`
  const targets = [
    { pkg: './cmd/tailscale', out: 'tailscale.exe' },
    { pkg: './cmd/tailscaled', out: 'tailscaled.exe' }
  ]
  for (const t of targets) {
    const dst = path.join(sidecarDir, t.out)
    console.log(`[prepare-cores] Building ${t.out} (${goArch}) from tailscale ${tag}`)
    runChecked('go', ['build', '-trimpath', `-ldflags=${ldflags}`, '-o', dst, t.pkg], {
      cwd: repoDir,
      env: goEnv
    })
    assertPeHeader(dst)
    manifestEntries.push({
      component: 'tailscale',
      version: tag,
      license: 'BSD-3-Clause',
      source: 'https://github.com/tailscale/tailscale',
      file: t.out,
      bytes: statSync(dst).size,
      sha256: sha256File(dst)
    })
    console.log(`[prepare-cores] Ready: ${t.out} (${tag})`)
  }
}

async function main() {
  const { arch, goArch, skipTailscale } = parseArgs(process.argv.slice(2))
  mkdirSync(sidecarDir, { recursive: true })
  const workDir = path.join(os.tmpdir(), `prismline-cores-${arch}-${Date.now()}`)
  mkdirSync(workDir, { recursive: true })

  const manifestEntries = []
  try {
    await prepareMihomo(workDir, arch, manifestEntries)
    await prepareEasyTier(workDir, arch, manifestEntries)
    if (!skipTailscale) {
      await prepareTailscale(workDir, goArch, manifestEntries)
    } else {
      console.log('[prepare-cores] Skipped Tailscale (--skip-tailscale)')
    }

    const manifestPath = path.join(sidecarDir, 'manifest.json')
    writeFileSync(
      manifestPath,
      JSON.stringify(
        {
          schema: 'prismline-bundled-cores',
          version: 1,
          arch,
          generatedAt: new Date().toISOString(),
          files: manifestEntries
        },
        null,
        2
      ) + '\n',
      'utf8'
    )
    console.log(`[prepare-cores] Manifest written: ${manifestPath}`)
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error('[prepare-cores] FAILED:', err)
  process.exit(1)
})
