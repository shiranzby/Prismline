# Security Policy

## Reporting a Vulnerability

Please report security issues privately through GitHub Security Advisories on [`shiranzby/Prismline`](https://github.com/shiranzby/Prismline/security/advisories) rather than opening a public issue. Include:

- Affected Prismline version (`Settings -> 关于 Prismline`) and Windows version / architecture (`x64` or `arm64`).
- Minimal reproduction steps and whether the optional `PrismlineService` mode (`PrismlineService.exe --service`) was installed.
- Any relevant sanitized log snippet (redact subscription URLs, secrets, and public IPs).

## Security Design Highlights

- **Least Privilege by Default**: Normal operation runs at standard user integrity (`RuleInject`) with no background service required.
- **Hardened Named Pipe Service (Single-Binary `prismline.exe`)**: On optional service installation, `prismline.exe --install-service` copies itself to fixed `%ProgramData%\PrismlineService\PrismlineService.exe` and registers `--service` with `ADMIN_ONLY_SDDL`, explicit pipe SDDL, `GetNamedPipeServerProcessId` verification before token send, and direct Win32 SCM APIs (no PowerShell/`sc.exe`).
- **CSP-Safe JS Override Sandbox**: Executes inside a zero-network Blob Web Worker with full prototype-chain lockdown (`fetch`, `XMLHttpRequest`, `WebSocket`, `WebTransport`, `importScripts`, `Worker`, `postMessage`, `addEventListener`, `onmessage`), no `'unsafe-eval'`, and a 1.5s hard termination timeout.
- **Supply-Chain & Archive Safety**:
  - **Mihomo updater** (`src-tauri/src/mihomo.rs`): validates origin URLs against an HTTPS GitHub allowlist, enforces a 128 MiB streaming cap, mandatory SHA256 verification, pure-Rust ZIP Central Directory pre-validation (ZipSlip / wildcard / zip-bomb / symlink / hardlink guards), system `tar.exe` extraction into a guarded staging directory, PE `MZ` check, and `-v`/`-t` smoke tests with automatic rollback.
  - **EasyTier updater** (`src-tauri/src/easytier.rs`): validates origin URLs against an HTTPS GitHub allowlist, enforces 128 MiB download / 192 MiB extraction caps, mandatory SHA256 verification, pure-Rust ZIP Central Directory pre-validation (rejecting multi-disk archives, ZIP64 edge anomalies, wildcards, reparse points, and hardlinks), system `tar.exe` extraction, and PE `MZ` verification (without `-v`/`-t` smoke-test rollback).
  - **Transport & Mirror Policy** (`src-tauri/src/github_mirror.rs`): defaults to `github_mirror_mode: "auto"`, which may fetch GitHub release assets via built-in third-party HTTPS mirrors (`ghfast.top`, `gh-proxy.com`, `mirror.ghproxy.com`, `ghproxy.net`) when a local proxy is unavailable or fails. Users can switch to `"direct"` or `"proxy_only"` in **Settings** at any time; SHA256 verification applies across all transport modes.
- **Host Isolation**: Automated tests and isolated runs under `PRISMLINE_DATA_DIR` refuse to mutate `HKCU\Internet Settings`, `HKCU\Run`, `HKCU\Software\Classes`, or Windows services.
