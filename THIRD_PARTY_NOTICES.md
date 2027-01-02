# Third-Party Notices

Prismline integrates or bundles the following open-source components and assets:

1. **HarmonyOS Sans SC** (`public/fonts/HarmonyOS_Sans_SC_Regular.woff2`, `public/fonts/HarmonyOS_Sans_SC_Medium.woff2`)
   - License: HarmonyOS Sans Fonts License Agreement (free for commercial and personal redistribution; see `public/fonts/HarmonyOS_Sans_LICENSE.txt`).
   - Source: `https://github.com/uzxz/HarmonyOS-Sans` / Huawei HarmonyOS Design.

2. **Shiran Theme Toggle v5.0** (`src/vendor/shiran-theme-v5.js`)
   - License: MIT License
   - Source: `https://github.com/shiranzby/Day-night-toggle-button`.

3. **Mihomo (Clash.Meta)** (bundled in Windows Setup installer and Portable ZIP under `resources/sidecar/`)
   - License: GPL-3.0-only
   - Source: `https://github.com/MetaCubeX/mihomo`
   - Note: Official open-source `mihomo.exe` is bundled by release packaging scripts into `resources/sidecar/` and synced to `%LOCALAPPDATA%\Prismline\bin\` (or `<portable>\data\bin\`) on launch. Users may also supply or update it separately.

4. **EasyTier** (bundled in Windows Setup installer and Portable ZIP under `resources/sidecar/`)
   - License: Apache-2.0
   - Source: `https://github.com/EasyTier/EasyTier`
   - Note: Official open-source `easytier-core.exe`, `easytier-cli.exe`, and accompanying runtime DLLs (`wintun.dll` / `Packet.dll`) are bundled under `resources/sidecar/` for zero-download out-of-the-box mesh networking.

5. **Tailscale Open-Source CLI & Daemon** (bundled in Windows Setup installer and Portable ZIP under `resources/sidecar/`)
   - License: BSD-3-Clause
   - Source: `https://github.com/tailscale/tailscale`
   - Note: Only the open-source `tailscale.exe` (`cmd/tailscale`) and `tailscaled.exe` (`cmd/tailscaled`) binaries built from upstream source are bundled. The proprietary `tailscale-ipn.exe` tray GUI is **not bundled**. If the official system Tailscale service is already installed and running, Prismline reuses it non-destructively.

6. **Wintun** (bundled alongside EasyTier under `resources/sidecar/` for `OnDemandTun` / mesh adapters)
   - License: GPL-2.0 / Prebuilt binary redistribution terms (see upstream)
   - Source: `https://www.wintun.net/`
   - Note: Required only when enabling virtual network adapter modes (`OnDemandTun` or mesh TUN).

7. **Core Application Frameworks** (bundled via standard Cargo / npm lockfiles)
   - Includes Tauri v2 (Apache-2.0 / MIT), React 19 (MIT), `lucide-react` (ISC), and `react-virtuoso` (MIT).

8. **WinDivert 2.2** (legacy optional reference; **not bundled and disabled in active builds** — Prismline uses permission-free `RuleInject` and optional `OnDemandTun`)
   - License: Dual-licensed LGPL-3.0 / GPL-2.0
   - Source: `https://github.com/basil00/Divert`
