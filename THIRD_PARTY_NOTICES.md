# Third-Party Notices

Prismline integrates or bundles the following open-source components and assets:

1. **HarmonyOS Sans SC** (`public/fonts/HarmonyOS_Sans_SC_Regular.woff2`, `public/fonts/HarmonyOS_Sans_SC_Medium.woff2`)
   - License: HarmonyOS Sans Fonts License Agreement (free for commercial and personal redistribution; see `public/fonts/HarmonyOS_Sans_LICENSE.txt`).
   - Source: `https://github.com/uzxz/HarmonyOS-Sans` / Huawei HarmonyOS Design.

2. **Shiran Theme Toggle v5.0** (`src/vendor/shiran-theme-v5.js`)
   - License: MIT License
   - Source: `https://github.com/shiranzby/Day-night-toggle-button`.

3. **Mihomo (Clash.Meta)** (user-configured or downloaded runtime binary, optional at runtime)
   - License: GPL-3.0-only
   - Source: `https://github.com/MetaCubeX/mihomo`
   - Note: Distributed separately as an external core binary (`mihomo.exe`) managed by the user or fetched into `%LOCALAPPDATA%\Prismline\bin\`.

4. **EasyTier** (optional user-configured or downloaded runtime binary; **not bundled**)
   - License: Apache-2.0
   - Source: `https://github.com/EasyTier/EasyTier`
   - Note: Distributed separately as external binaries (`easytier-core.exe` / `easytier-cli.exe`) fetched into user data storage or supplied locally by the user.

5. **Tailscale** (optional external system client; **not bundled**)
   - License: BSD-3-Clause
   - Source: `https://github.com/tailscale/tailscale`
   - Note: Discovered non-destructively when already installed on the host to synthesize coexistence rules without modifying or redistributing Tailscale binaries.

6. **Wintun** (optional on-demand virtual network adapter driver; **not bundled in base installer**)
   - License: GPL-2.0 / Prebuilt binary redistribution terms (see upstream)
   - Source: `https://www.wintun.net/`
   - Note: Required only when enabling `OnDemandTun` virtual adapter mode.

7. **Core Application Frameworks** (bundled via standard Cargo / npm lockfiles)
   - Includes Tauri v2 (Apache-2.0 / MIT), React 19 (MIT), `lucide-react` (ISC), and `react-virtuoso` (MIT).

8. **WinDivert 2.2** (legacy optional reference; **not bundled and disabled in active builds** — Prismline uses permission-free `RuleInject` and optional `OnDemandTun`)
   - License: Dual-licensed LGPL-3.0 / GPL-2.0
   - Source: `https://github.com/basil00/Divert`
