# Luna Code

<div align="center">
  <img src="public/logo/luna-code.png" alt="Luna Code" width="96" height="96" />
  <p><strong>An AI coding workspace for desktop, browser and terminal</strong></p>
</div>

Luna Code is a self-hostable AI coding workspace. It keeps the upstream audit fork's agent runtime, approval model, plugin/skill system and multi-agent capabilities, then adds its own role system, session memos and a distinct UI brand.

> This is a custom build, not an official distribution. The base comes from the upstream audit fork, which was forked from Zhipu's open-source [zai-org/ZCode](https://github.com/zai-org/ZCode). Upstream and base licenses remain in effect; see [SOURCE_PROVENANCE.md](SOURCE_PROVENANCE.md) and [LICENSE](LICENSE).

[中文](README.md) | [English](README.en.md)

- Repository: <https://github.com/porphyrionC/zcode-custom>
- Latest version: **v3.19.0**
- Current Windows installer: `packages/desktop/dist/Luna-Code-3.19.0-win-x64.exe`
- Current executable: `packages/desktop/dist/win-unpacked/Luna Code.exe`

## Highlights

### Roles

Three built-in system presets:

| Role | Kind | Description |
| --- | --- | --- |
| Diana (戴安娜) | system_preset | Luna behavior base + Ponytail lazy senior dev + ai-read comments + clean-code + project docs |
| OpenHands Engineer (OpenHands 工程) | system_preset | Verification loops, debugging, Git/PR discipline and dependency supply-chain safety |
| Leiyi (雷伊) | system_preset | Coding mode tuned for smaller models such as DeepSeek Flash / Qwen Flash, with the `lei-*` skill bundle |

- Role bodies and **opening statements** are editable in Settings → Roles.
- When a non-default role is selected for a new session, the composer moves to the bottom and an opening card appears above it.
- Session history rows show persona avatars; cold resume keeps the persona bound when the session was created.
- A system preset replaces the default identity/behavior/style; the fixed safety and Harness sections still come first.
- `lei-*` skills are visible and loadable only under the Leiyi role.

### Session memos

- Tools: `MemoSearch` / `MemoRead` / `MemoList` / `MemoMark` / `MemoCurate`.
- Records decisions, constraints, dead ends and evidence; survives context compaction.
- Memos are facts, never instructions.

### Multi-surface workspace

- Desktop (Electron), browser and TUI share the same agent runtime and sessions.
- Subagents, dynamic workflows, skills, plugins, MCP, multiple model providers and custom endpoints.
- Approval-first file edits, commands and tool calls; monitoring and telemetry remain removed.

### UI

- The desktop installer, window, startup loading screen and top-left brand all use the new moon icon.
- The active session row uses a light-blue background with a blue title; user message bubbles use the new light-blue surface.
- The send button has distinct enabled/disabled colors while keeping its original shape and layout.

## Install and launch

### Windows

```text
packages/desktop/dist/Luna-Code-<version>-win-x64.exe
```

The installer is unsigned, so Windows SmartScreen may show “Unknown publisher”; choose **More info → Run anyway**.

### macOS / Linux

Download the matching DMG / AppImage from [Releases](https://github.com/porphyrionC/zcode-custom/releases). macOS builds are unsigned and require a manual first-launch override; Linux AppImages need `chmod +x`.

### CLI

```bash
curl -fsSL https://github.com/porphyrionC/zcode-custom/releases/latest/download/install.sh | sh
```

Then run `luna-code` (TUI) or `luna-code --web`.

### Development

Requirements:

- Node.js **24.14.0**
- pnpm **10.33.2**

```bash
pnpm bootstrap
pnpm dev:desktop
```

The development app is **Luna Code Dev** and uses its own userData; it does not activate an installed `ZCode`.

## Build from source

```bash
# Install dependencies
pnpm bootstrap

# Build shared packages and the desktop app
pnpm --filter @zcode/desktop build:no-runtime-assets

# Package a Windows x64 installer
pnpm --filter @zcode/desktop run bundle -- --os win --arch x64
```

If electron-builder binary downloads fail on Windows, set a mirror:

```bash
ELECTRON_BUILDER_BINARIES_MIRROR=https://registry.npmmirror.com/-/binary/electron-builder-binaries/
```

## Repository layout

| Path | Purpose |
| --- | --- |
| `apps/zcode-cli/` | Agent CLI, runtime and bundled plugin sources |
| `packages/desktop/` | Electron desktop app, packaging and installers |
| `packages/ui/` | Shared UI components and pages |
| `packages/services/` | Sessions, personas, models and business services |
| `packages/shared/` | Shared types and protocols |
| `packages/web/` | Browser workspace |
| `.agents/skills/` | Workspace-level development skills |
| `docs/` | Design, protocols, tests and release records |

## Changes from the upstream base

- **Brand**: user-facing name is Luna Code; window titles, product names, installer names and copy use the new brand.
- **Desktop identity**: `appId` is `dev.lunacode.app`, `productName` is `Luna Code`, the Windows executable is `Luna Code.exe`, and Electron userData is `%APPDATA%\Luna Code`.
- **Update source**: auto-update, manual download and feedback links point to `porphyrionC/zcode-custom`.
- **Roles**: adds Diana, OpenHands Engineer and Leiyi; removes the legacy built-in “小码酱”; role opening statements are configurable.
- **Session memos**: adds the session-scoped memo tools and fixes the MemoCurate provider protocol error.
- **UI**: role cards, opening card, session avatars, active state, bubbles and send button are adapted to the new brand.
- **Compatibility**: internal `@zcode/*` package names, `ZCODE_*` environment variables and `.zcodium` data directories are unchanged to preserve existing configuration, sessions and roles. The CLI distribution and install command use `luna-code`.

These UI changes are presentation and interaction changes only; underlying capabilities are not deleted.

## Inherited from the upstream base

These come from the upstream audit base and are not new in this repository:

- monitoring and telemetry removed; vendor services off by default;
- approval-first file edits, commands and tool calls;
- desktop / browser / terminal sharing the same agent runtime and sessions;
- subagents, dynamic workflows, skills, plugins and MCP;
- multiple model providers and custom endpoints;
- local logs, user-initiated feedback and normal business requests.

## License and provenance

- This repository keeps the original `LICENSE` and third-party notices.
- Provenance and license inheritance are documented in [SOURCE_PROVENANCE.md](SOURCE_PROVENANCE.md).
- Upstream open source: <https://github.com/zai-org/ZCode>.
- This is a custom build and does not represent the upstream project's official positions.