<p align="center">
  <img src="public/prismline-logo.png" width="84" alt="Prismline" />
</p>

<h1 align="center">Prismline</h1>

<p align="center">
  Modern Windows desktop proxy console powered by <strong>Tauri v2 + Rust + React 19 + Mihomo</strong>.
  <br />
  Per-app split routing, visual proxy chaining, multi-port proxy pool, multipath aggregation, overlay coexistence, and built-in diagnostics.
</p>

<p align="center">
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20ARM64-006FEE" />
  <img alt="License" src="https://img.shields.io/badge/license-GPL--3.0--or--later-17c964" />
  <a href="https://github.com/shiranzby/Prismline/releases"><img alt="Releases" src="https://img.shields.io/github/v/release/shiranzby/Prismline?include_prereleases&label=release" /></a>
</p>

<p align="center">
  <a href="https://shyblog.cc.cd/Prismline/"><strong>Official Website</strong></a>
  ·
  <a href="https://shyblog.cc.cd/Prismline/demo/"><strong>Live Interactive Demo</strong></a>
  ·
  <a href="https://github.com/shiranzby/Prismline/releases"><strong>Releases</strong></a>
</p>

<p align="center">
  <a href="README.md">简体中文</a> · <strong>English</strong>
</p>

---

## Core Features

- **Overview & Telemetry**: Bento dashboard with real-time proxy/physical-NIC throughput charts, quick group/node switching, `Rule` / `Global` / `Direct` / `TUN` / `PAC` controls, and dual-track exit IP & AI-service availability probes with an interactive map.
- **Per-App Split Routing (`RuleInject` / `OnDemandTun`)**: Scan installed apps, running processes, and shortcuts with parent-process icon resolution, three routing modes (`auto`, `whitelist`, `blacklist`), per-rule rate limiting, QUIC/Tailscale/LAN toggles, and stale-target health checks.
- **Proxy Groups & Visual Chaining**: Virtualized node grid with offline SVG flags, customizable node card layout, concurrent latency testing, two-hop `dialer-proxy` chain builder with cycle detection, and first-hop attribution.
- **Multi-Port Proxy Pool**: Expose dedicated local ports (`20101+`) mapped to individual nodes with optional authentication, batch risk probing, remarks, and JSON export.
- **Multipath Link Aggregation**: Native Rust SOCKS5/HTTP dispatcher combining multiple physical NICs or proxy legs with health checks, elephant-flow stickiness, anti-starvation weighting, and automatic failover.
- **Overlay Mesh Coexistence**: Non-destructive discovery and coexistence rules for `EasyTier` and `Tailscale` (external virtual NIC mode or managed `--no-tun --socks5` mode with network-profile firewall guidance).
- **Overrides & Built-In Code Editor**: YAML deep-merge overrides (`+key`, `key+`, `-key`, anchor/alias bomb protection), zero-network Blob Web Worker JS sandbox (strict CSP, no `'unsafe-eval'`), and a lightweight syntax-highlighted editor with inline search and live YAML linting.
- **Profiles, Rules & External Resources**: Subscription management with quota tracking, QR/deep-link sharing (`prismline://`, `clash://`, `mihomo://`), YAML/rule-set/proxy-provider/GeoData management, built-in rule-match simulator, and Mihomo `/dns/query` workbench.
- **Diagnostics & Live Monitoring**: Mihomo + Win32 IPHelper socket monitor with CSV export (formula-injection safe), hourly persistent traffic stats, safe-regex log viewer, DNS/DoH/STUN/QUIC/PMTU network probes, and WPAD detection/rollback.
- **Desktop Integration**: Frameless custom window, floating always-on-top traffic HUD, global hotkeys, **multi-level smart tray** (inline/nested proxy groups with delay retest, multi-profile switch, per-network EasyTier start/stop toggles, link aggregation & proxy pool controls, open-dir & multi-shell env copy, **lightweight mode** destroying WebView2 RAM, **keep-core exit** & relaunch), portable mode (`portable.flag` or `<exe_dir>/data`), user-level `HKCU` URL scheme registration, workspace presets, `Ctrl+K` command palette, HTTPS WebDAV backups with atomic rollback, and SHA256-verified Mihomo / EasyTier kernel updates.

## Download & Install

Pre-built binaries are published on [GitHub Releases](https://github.com/shiranzby/Prismline/releases):

| Architecture | Installer | Portable |
| --- | --- | --- |
| Windows x64 | `Prismline_<ver>_x64-setup.exe` | `Prismline_<ver>_x64-portable.zip` |
| Windows ARM64 | `Prismline_<ver>_arm64-setup.exe` | `Prismline_<ver>_arm64-portable.zip` |

Verify checksums against `SHA256SUMS.txt` attached to each release.

- **Single binary**: The optional privileged helper (`PrismlineService`) is built directly into `Prismline.exe` (`--service`). Default `RuleInject` mode runs as a standard user with no background service required.
- **Portable mode**: Extract the portable ZIP anywhere; the bundled `portable.flag` keeps all data inside `<app_dir>/data`.
- **External core updaters**: Select an existing `mihomo.exe` / `easytier-core.exe` in **Settings**, place binaries under `<data_dir>/bin/`, or use the built-in SHA256-verified Mihomo / EasyTier updaters.

## Security & Isolation

- **Isolated Ports**: Defaults to `:17890` (Mixed) and `:17897` (Controller) so existing proxy clients are not disrupted.
- **Leased System Proxy & PAC**: Only writes `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings` while explicitly enabled, tracks external takeover via a lease file, and restores cleanly on exit or disable.
- **Least Privilege & Hardened Service**: Runs at standard user (`Medium Mandatory Level`) by default; the optional Windows service stages itself into `%ProgramData%\PrismlineService\PrismlineService.exe` with a `SYSTEM` + `Administrators` DACL, explicit Named Pipe SDDL, and server-PID verification before sending the auth token.
- **Strict CSP & Sandboxing**: `script-src 'self'; worker-src blob:;` with zero `'unsafe-eval'`; JS overrides execute in a zero-network Blob Web Worker with a 1.5s hard timeout.
- **Supply-Chain Verification & Mirror Policy**: Core updates validate origin URLs against an HTTPS GitHub allowlist, enforce a 128 MiB streaming cap, mandatory SHA256 verification, ZIP central-directory ZipSlip/zip-bomb checks, and PE header validation (Mihomo additionally runs `-v`/`-t` smoke testing with automatic rollback). Transport defaults to `auto`, which may fall back to built-in third-party HTTPS mirrors (`ghfast.top`, `gh-proxy.com`, `mirror.ghproxy.com`, `ghproxy.net`) when a local proxy is unavailable; users can switch to `direct` or `proxy_only` in **Settings**.
- **Environment Isolation**: Setting `PRISMLINE_DATA_DIR` isolates all state, disables host proxy/run-key/URL-scheme/service mutations, and disables automatic first-run migrations.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl/Cmd + K` | Open command palette |
| `Ctrl/Cmd + F` | Focus page search or editor find |
| `Ctrl/Cmd + ,` | Open Settings |
| `Ctrl/Cmd + B` | Toggle sidebar |
| `Ctrl/Cmd + S` | Save & reload rules / profile YAML |

## Build from Source

Prerequisites: Windows 10/11 (x64 or ARM64), Node.js 22+, pnpm 10+, Rust stable toolchain (MSVC), WebView2 Runtime.

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build

cargo check --manifest-path src-tauri/Cargo.toml --all-targets
cargo test --manifest-path src-tauri/Cargo.toml --lib

# Build desktop binary (--no-bundle) and sync local shortcut
pnpm build:desktop
```

## Contributing & Security

- Release history: [`CHANGELOG.md`](CHANGELOG.md)
- Contributing guidelines: [`CONTRIBUTING.md`](CONTRIBUTING.md)
- Security disclosures: [`SECURITY.md`](SECURITY.md)

## License & Attribution

Licensed under **GNU General Public License v3.0 or later (`GPL-3.0-or-later`)** with additional attribution terms under GPL-3.0 Section 7(b) (see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE)).

- **Author**: `shiranzby`
- **Repository**: <https://github.com/shiranzby/Prismline>
- Third-party components and external runtime binaries (such as Mihomo, `GPL-3.0-only`) are documented in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
