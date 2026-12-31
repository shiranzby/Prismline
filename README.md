<p align="center">
  <img src="public/prismline-logo.png" width="84" alt="Prismline" />
</p>

<h1 align="center">Prismline</h1>

<p align="center">
  基于 <strong>Tauri v2 + Rust + React 19 + Mihomo</strong> 构建的现代 Windows 桌面代理控制台。
  <br />
  按应用分流、可视化链式代理、多端口代理池、多路径链路聚合、异地组网共存与内置网络诊断。
</p>

<p align="center">
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20ARM64-006FEE" />
  <img alt="License" src="https://img.shields.io/badge/license-GPL--3.0--or--later-17c964" />
  <a href="https://github.com/shiranzby/Prismline/releases"><img alt="Releases" src="https://img.shields.io/github/v/release/shiranzby/Prismline?include_prereleases&label=release" /></a>
</p>

<p align="center">
  <a href="https://shyblog.cc.cd/Prismline/"><strong>官方网站</strong></a>
  ·
  <a href="https://shyblog.cc.cd/Prismline/demo/"><strong>在线交互演示（免下载）</strong></a>
  ·
  <a href="https://github.com/shiranzby/Prismline/releases"><strong>下载发行版</strong></a>
</p>

<p align="center">
  <strong>简体中文</strong> · <a href="README_EN.md">English</a>
</p>

---

## 核心功能

- **概览与实时遥测**：Bento 仪表盘展示代理 / 物理网卡实时吞吐曲线、策略组与节点快捷切换、`规则` / `全局` / `直连` / `TUN` / `PAC` 控制，以及带交互地图的双轨出口 IP 与 AI 服务可用性探测。
- **按应用分流（`RuleInject` / `OnDemandTun`）**：扫描已安装应用、运行中进程与快捷方式并支持父进程图标解析，提供三种分流模式（`auto`、`whitelist`、`blacklist`）、单规则限速、QUIC / Tailscale / 局域网开关，以及失效目标健康检查。
- **代理组与可视化链式代理**：虚拟化节点网格搭配离线 SVG 国旗、可自定义节点卡片布局、并发延迟测速、带环路检测的两跳 `dialer-proxy` 链式构建器与第一跳归因展示。
- **多端口代理池**：为单个节点暴露独立本地监听端口（`20101+`），支持可选鉴权、批量风险探测、备注管理与 JSON 导出。
- **多路径链路聚合**：基于原生 Rust 的 SOCKS5 / HTTP 调度器，聚合多张物理网卡或多条代理链路，内置健康检查、大流粘性、防饿死加权与自动故障转移。
- **异地组网共存**：对 `EasyTier` 与 `Tailscale` 进行非破坏式发现与共存规则管理（支持外部虚拟网卡模式或受管的 `--no-tun --socks5` 模式，并提供网络配置文件防火墙指引）。
- **覆写引擎与内置代码编辑器**：YAML 深度合并覆写（支持 `+key`、`key+`、`-key` 及锚点 / 别名炸弹防护）、无网络 Blob Web Worker JS 沙箱（严格 CSP，禁用 `'unsafe-eval'`），以及内置语法高亮、页内搜索与实时 YAML 校验的轻量编辑器。
- **订阅、规则与外部资源**：订阅管理与流量配额追踪、二维码 / 深链分享（`prismline://`、`clash://`、`mihomo://`）、YAML / rule-set / proxy-provider / GeoData 管理、内置规则匹配模拟器与 Mihomo `/dns/query` 工作台。
- **诊断与实时监控**：融合 Mihomo 与 Win32 IPHelper 的实时连接监控（支持防公式注入的 CSV 导出）、按小时持久化流量统计、安全正则日志查看器、DNS / DoH / STUN / QUIC / PMTU 网络探测与 WPAD 检测 / 回滚。
- **桌面深度集成**：无边框自定义窗口、置顶悬浮流量 HUD、全局快捷键、**多级智能托盘**（直达全部策略组与延迟重测、多订阅切换、多网络 EasyTier 独立启停、链路聚合与代理池控制、打开目录与多壳环境变量、**轻量模式**释放 WebView2 内存、**保留内核退出**与原地重启）、便携模式（`portable.flag` 或 `<exe_dir>/data`）、用户级 `HKCU` URL Scheme 注册、工作区预设、`Ctrl+K` 命令面板、支持原子回滚的 HTTPS WebDAV 备份，以及经 SHA256 校验的 Mihomo / EasyTier 内核更新。

## 下载与安装

预编译发行包发布于 [GitHub Releases](https://github.com/shiranzby/Prismline/releases)：

| 架构 | 安装包 | 便携版 |
| --- | --- | --- |
| Windows x64 | `Prismline_<ver>_x64-setup.exe` | `Prismline_<ver>_x64-portable.zip` |
| Windows ARM64 | `Prismline_<ver>_arm64-setup.exe` | `Prismline_<ver>_arm64-portable.zip` |

请对照各版本附带的 `SHA256SUMS.txt` 校验文件完整性。

- **单二进制架构**：可选的提权辅助服务（`PrismlineService`）已直接内置于 `Prismline.exe`（`--service`）。默认的 `RuleInject` 模式以普通用户权限运行，无需后台服务。
- **便携模式**：将便携版 ZIP 解压至任意目录即可使用；内置的 `portable.flag` 会将所有数据保存在 `<app_dir>/data` 中。
- **外置内核更新器**：可在 **设置** 中选择现有 `mihomo.exe` / `easytier-core.exe`、手动放入 `<data_dir>/bin/`，或使用内置经 SHA256 校验的 Mihomo / EasyTier 更新器获取。

## 安全与隔离

- **端口隔离**：默认使用 `:17890`（Mixed）与 `:17897`（Controller），避免干扰现有代理客户端。
- **租约式系统代理与 PAC**：仅在显式启用时写入 `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings`，通过租约文件感知外部接管，并在退出或关闭时干净恢复原状。
- **最小权限与加固服务**：默认以普通用户权限（`Medium Mandatory Level`）运行；可选 Windows 服务会部署至 `%ProgramData%\PrismlineService\PrismlineService.exe`，并配置 `SYSTEM` + `Administrators` DACL、显式命名管道 SDDL，以及在发送鉴权令牌前校验服务端 PID。
- **严格 CSP 与沙箱**：启用 `script-src 'self'; worker-src blob:;`，完全禁用 `'unsafe-eval'`；JS 覆写在无网络的 Blob Web Worker 中运行，并强制 1.5s 超时终止。
- **供应链校验与镜像策略**：内核更新校验官方 GitHub 源站 HTTPS 白名单、128 MiB 流式上限、SHA256 校验、ZIP 中央目录 ZipSlip / 压缩炸弹检查与 PE 头校验（Mihomo 另做带自动回滚的 `-v` / `-t` 冒烟测试）。传输层默认 `auto` 模式在本地代理不可用时按需经内置第三方 HTTPS 镜像（`ghfast.top`、`gh-proxy.com`、`mirror.ghproxy.com`、`ghproxy.net`）加速下载，可在 **设置** 切换为 `direct`（直连）或 `proxy_only`（仅代理）。
- **环境变量隔离**：设置 `PRISMLINE_DATA_DIR` 后可完全隔离全部状态，禁用宿主机代理 / 开机自启 / URL Scheme / 服务变更，并跳过首次启动自动迁移。

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl/Cmd + K` | 打开命令面板 |
| `Ctrl/Cmd + F` | 聚焦页面搜索或编辑器查找 |
| `Ctrl/Cmd + ,` | 打开设置 |
| `Ctrl/Cmd + B` | 折叠 / 展开侧边栏 |
| `Ctrl/Cmd + S` | 保存并重载规则 / 配置 YAML |

## 从源码构建

前置环境：Windows 10/11（x64 或 ARM64）、Node.js 22+、pnpm 10+、Rust stable 工具链（MSVC）、WebView2 Runtime。

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build

cargo check --manifest-path src-tauri/Cargo.toml --all-targets
cargo test --manifest-path src-tauri/Cargo.toml --lib

# 构建桌面二进制（--no-bundle）并同步本地快捷方式
pnpm build:desktop
```

## 参与贡献与安全披露

- 版本变更记录：[`CHANGELOG.md`](CHANGELOG.md)
- 贡献指南：[`CONTRIBUTING.md`](CONTRIBUTING.md)
- 安全漏洞披露：[`SECURITY.md`](SECURITY.md)

## 开源协议与署名

本项目基于 **GNU 通用公共许可证 v3.0 或更高版本（`GPL-3.0-or-later`）** 授权，并依据 GPL-3.0 第 7(b) 条附带额外署名要求（详见 [`LICENSE`](LICENSE) 与 [`NOTICE`](NOTICE)）。

- **作者**：`shiranzby`
- **仓库地址**：<https://github.com/shiranzby/Prismline>
- 第三方组件及外部运行时二进制（如 Mihomo，`GPL-3.0-only`）详见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。
