# Changelog

All notable changes to **Prismline** are documented here. Pre-1.0 versions (`v0.1.0`–`v0.9.1`) are milestone snapshots organized from the initial `2026-12-22` public release baseline to document architectural progression clearly.

## [0.9.1] - 2027-01-02
- Scientific default typography ramp (aligned with Microsoft Fluent 2 and Apple macOS HIG): recalibrated defaults to `16 / 15 / 13 / 13 / 11` px (page title / card title / sidebar nav / list row / badge, base `14px`), added `-1px` optical compensation for monospace log rows (`12px` default), and introduced optical ceiling guards for `.sx-log-badge`, `.sx-status-card`, `.sx-status-card-title`, and `.sx-status-card-speed`.
- One-click typography presets & lossless migration: added 3 presets (`紧凑专业` / `均衡标准` / `舒适清晰`) in Settings with atomic single-save persistence (`patchFontAndAdvanced`) and full draft/CSS rollback on save failure; bumped `layout_schema_version` to `7` to migrate exact legacy defaults `(17, 16, 13, 14, 12)` without overwriting user-customized font sizes.
- Readability, contrast & packaging polish: aligned Logs source/level badges using `ch` widths and `items-baseline`, lifted the sidebar status summary title contrast to WCAG AA by removing `/80` transparency, cleaned up redundant preset button text color classes, refined Settings preview and layout metrics, and kept bundled open-source cores (**Mihomo**, **EasyTier**, **Tailscale**) packaged across both `x64` and `arm64` Setup and Portable builds.

## [0.9.0] - 2027-01-02
- Bundled open-source cores in both Setup installer and Portable archive (`x64` & `arm64`): automated packaging via `scripts/prepare-bundled-cores.mjs` with `manifest.json` SHA256 verification for **Mihomo**, **EasyTier** (`easytier-core.exe`, `easytier-cli.exe`, `wintun.dll`), and open-source **Tailscale** CLI/Daemon (`tailscale.exe`, `tailscaled.exe` built from official tagged source with `GOTOOLCHAIN=auto` and stamped version ldflags), plus `GITHUB_TOKEN` passthrough in `.github/workflows/release.yml`.
- Fully granular per-surface typography controls: added 5 independent font size sliders (`pageTitleFontSizePx` 14–24px default 17, `cardTitleFontSizePx` 13–22px default 16, `sidebarFontSizePx` 11–18px default 13, `rowFontSizePx` 11–18px default 14, `badgeFontSizePx` 10–15px default 12) alongside base font size, synchronized across Rust/TS normalization, allowlist preset export/import, live multi-surface preview, Logs density offsets, and one-click reset.
- Refined workspace appearance preset cards (`经典纯净` / `通透毛玻璃` / `液态蓝晶`): top-aligned flexbox layout, balanced concise descriptions free of orphan wrapping, and explicit normal font weight decoupled from global font weight overrides.
- Inherited UI polish from `1567092`: merged wallpaper & frosted glass controls (removed redundant `极简紧凑` preset), fixed titlebar drag region, unified `.sx-card-title` / `.sx-row-text` / `.sx-ctrl-pill-sm` alignment, and added cursor-following translucent traffic tooltip.

## [0.8.0] - 2026-12-22
- Unified single-binary architecture: integrated the optional privileged helper directly into `prismline.exe` (`--service` / `--install-service` / `--uninstall-service` / `--standalone-pipe`), copying itself to `%ProgramData%\PrismlineService\PrismlineService.exe` on install and removing the separate `service.exe` binary.
- Windows `x64` & `arm64` releases: architecture-aware Mihomo core updater (`amd64-compatible` on `x86_64`, `arm64` on `aarch64`) and CI release matrix publishing `Prismline_<ver>_<arch>-setup.exe`, `Prismline_<ver>_<arch>-portable.zip`, and `SHA256SUMS.txt`.
- Routing fix: scoped the self-process `DIRECT` guard strictly to `AND,((IN-TYPE,TUN),(PROCESS-NAME,prismline.exe)),DIRECT` (plus explicit non-TUN whitelist rule before `MATCH,DIRECT`) so explicit proxy probes obey `rule` mode.
- Brand & visual polish: frosted blue prism icon suite (7-layer RGBA `icon.ico`), `object-contain` logo framing, `'棱镜蓝'` accent preset, static code-split bundles (`< 500 kB`), WCAG AA contrast tokens, and hardened IPC/ACL/SSRF/ReDoS guards.

## [0.7.0] - 2026-12-22
- Workspace/appearance presets with strict allowlist JSON export/import (`<= 64 KiB`) and global `Ctrl+K` command palette.
- Rust rule-match simulator (zero-ReDoS wildcard, IPv4/IPv6 CIDR, process, port, `MATCH`) and Mihomo `/dns/query` workbench.
- Connections CSV export with formula-injection neutralization, pause badge, Logs safe regex filter & autoscroll lock, Proxies regex node tags.
- Portable mode (`portable.flag` / `<exe_dir>/data`) and user-level `HKCU` URL scheme registration (`prismline://`, `clash://`, `mihomo://`).

## [0.6.0] - 2026-12-22
- YAML deep-merge overrides (`+key`, `key+`, `-key`, anti-anchor/alias bomb protection) and CSP-safe zero-network Blob Web Worker JS sandbox (`worker-src blob:;`, no `'unsafe-eval'`).
- Zero-dependency `CodeEditor` (sync-scroll line numbers, pure React syntax highlighting, debounced `js-yaml` error line pin, modal-safe `Ctrl+F`, `Tab`/`Shift+Tab` indent).
- 4 one-click YAML presets and safe WebDAV/local backup round-trip for overrides (never exports rendered cache; disables imported JS overrides on external restore).

## [0.5.0] - 2026-12-22
- Hardened optional Windows Named Pipe service (`ADMIN_ONLY_SDDL`, explicit pipe SDDL, `GetNamedPipeServerProcessId` check before token send, direct Win32 SCM APIs) with Settings diagnostics card and gated Toolbox status line.

## [0.4.0] - 2026-12-22
- Win32 global hotkeys manager (`RegisterHotKey`, Settings `e.code` recorder card, isolation NO-OP) and transparent always-on-top floating traffic HUD (`220×64`, DPI-aware bounds).
- Converged legacy WinDivert placeholder to `RuleInject` and `OnDemandTun`.

## [0.3.0] - 2026-12-22
- Built-in local PAC HTTP server (`/proxy.pac`) and leased `AutoConfigURL` system proxy mode with cross-mode external takeover detection.
- Windows `INetworkListManager` COM network-profile detection and cross-shell IPv4/IPv6 firewall guard for Overlay Mesh Mode A.

## [0.2.0] - 2026-12-22
- Pure-Rust RFC 1928 SOCKS5 `UDP ASSOCIATE` relay for both `rate_limiter` and `multipath_mux`, with unified loopback/unspecified IPv4/IPv6 SSRF guards.

## [0.1.0] - 2026-12-22
- Initial release under `GPL-3.0-or-later` (`NOTICE` §7(b) attribution to `shiranzby`): Tauri v2 + React 19 + Mihomo desktop proxy console covering per-app split routing, chained proxies, dual-track exit IP & AI probes, multi-port proxy pool, multipath mux, overlay mesh coexistence, traffic stats, WebDAV backups, and isolated coexistence.
