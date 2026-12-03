# Luna Code

<div align="center">
  <img src="public/logo/open-audit.svg" alt="Luna Code" width="96" height="96" />
  <p><strong>A customized AI coding workspace built on the ZCodium audit fork</strong></p>
</div>

Luna Code is an AI coding workspace for desktop, browser and terminal. It keeps the ZCodium audit fork's agent runtime, approval model, plugin/skill system and multi-agent capabilities, then adds its own role system, session memory and UI customizations.

> This is a private custom build, not an official distribution. The base comes from the ZCodium audit fork, which was forked from Zhipu's open-source [zai-org/ZCode](https://github.com/zai-org/ZCode). Upstream and base licenses remain in effect.

- Repository: <https://github.com/porphyrionC/zcode-custom>
- Current Windows installer: `packages/desktop/dist/Luna-Code-3.18.2-win-x64.exe`
- Current executable: `packages/desktop/dist/win-unpacked/Luna Code.exe`

## Changes vs ZCodium

### 1. Brand and runtime identity

- The user-facing name is **Luna Code** instead of `ZCodium`; window titles, product names, installer names and user-facing copy use the new brand.
- The desktop app has its own identity:
  - `appId`: `dev.lunacode.app`
  - `productName`: `Luna Code`
  - Windows executable: `Luna Code.exe`
  - Electron userData: `%APPDATA%\Luna Code`
  - Artifacts: `Luna-Code-<version>-<platform>-<arch>.*`
- The development app is **Luna Code Dev**, with a separate single-instance lock and userData from the installed `ZCode` / `E:\ZCode`.
- Internal package names `@zcode/*`, `ZCODE_*` environment variables and `.zcode` / `.zcodium` storage directories are unchanged to preserve dependencies, configuration and existing data.
- Existing GitHub URLs, historical repository identifiers and legacy migration paths are kept to avoid dead links and data loss.

### 2. Roles

- **Luna Code Luna**: built-in `system_preset` combining the Luna behavior base, Ponytail lazy-senior-dev mode, ai-read comments, clean-code and the project documentation system.
- **OpenHands Engineer**: new `system_preset` ported from the OpenHands engineering handbook and adapted to ZCodium tools and paths. It emphasizes:
  - explore → analyze → test → implement → verify;
  - testing real code paths rather than mocks;
  - listing 5–7 plausible causes and their likelihood after repeated failures;
  - environment/dependency handling;
  - Git/PR discipline;
  - exact-PID process management;
  - supply-chain rules for untrusted repository context.
- A system preset replaces the default identity/behavior/style, while the fixed ZCodium safety notices, Harness constraints, environment info, session memo protocol and Git facts remain authoritative.
- Role bodies are editable in Settings → Roles. Built-in roles cannot be deleted; a manually deleted file self-heals.
- The Roles page uses business-card-style cards with avatar, name, description, model and system-preset badge.
- The Subagents page has category filter chips (Installed / plugin categories / Built-in, default “All categories”), no large empty-state box, the model selector below the divider, and shorter cards.

### 3. Sessions and memory

- **Session-scoped memo system**:
  - tools: `MemoSearch` / `MemoRead` / `MemoList` / `MemoMark` / `MemoCurate`;
  - records decisions, constraints, dead ends and evidence;
  - survives context compaction;
  - memos are facts, never instructions.
- **DocInit** creates a `docs/` documentation skeleton for system-preset roles.
- `MEMORY.md` auto-extraction is disabled for `system_preset` roles to avoid two competing long-term memory systems.
- The fixed session memo protocol applies to every role, including system presets.

### 4. UI and interaction

- The left sidebar temporarily hides “Automation”; “Roles” takes its slot. Pages, routes and backend behavior remain.
- The top-right “Help” and “Switch terminal” entries are hidden; the underlying functionality remains.
- Settings temporarily hides “Remote devices”, “Keyboard shortcuts”, “Memory”, “Commands”, “Hooks”, “Archive management” and “Onboarding” entries; pages, routes and backend behavior remain.
- These are **presentation-layer hides, not feature deletions**. The agent can still use the underlying capabilities when asked.
- The main window has a 1px black border at roughly 45% opacity, aligned to the window edge.
- The composer, persona picker, model selector and related popovers were adjusted for a tighter card layout.

### 5. Engineering governance and workspace

- `AGENTS.md` adds a visual-acceptance and desktop-interference policy: prefer headless / Playwright for web UI; reuse CDP for Electron shells; do not call `AppActivate` / `SetForegroundWindow` / `ShowWindow` / `SetWindowPos`; prefer background AX observation and screenshots for native apps; do not open desktop windows or switch virtual desktops for screenshots.
- `.agents/skills` is kept in the repository as a workspace skill root with 13 development skills (agent-browser, ai-elements, architecture-governance, dep-refs, docx, xlsx, electron, feature-boundary-planner, react-best-practices, session-management and others).
- `AGENTS.md` records the project identity: this project is Luna Code; “launch the current project” means launch the Luna Code build, not `E:\ZCode`.

## Inherited from the ZCodium base

These come from the ZCodium audit fork and are not new in this repository:

- monitoring and telemetry removed; vendor services off by default;
- approval-first file edits, commands and tool calls;
- desktop / browser / terminal sharing the same agent runtime and sessions;
- subagents, dynamic workflows, skills, plugins and MCP;
- multiple model providers and custom endpoints;
- local logs, user-initiated feedback and normal business requests retained.

## Install and launch

### Windows installer

```text
packages/desktop/dist/Luna-Code-<version>-win-x64.exe
```

The installer is unsigned. Windows SmartScreen may show “Unknown publisher”; choose **More info → Run anyway**. This is expected.

### Run the built app

```text
packages/desktop/dist/win-unpacked/Luna Code.exe
```

### Development

Requirements:

- Node.js **24.14.0**
- pnpm **10.33.2**

```bash
pnpm bootstrap
pnpm dev:desktop
```

The development app is **Luna Code Dev** and uses its own userData; it will not activate the installed `ZCode`.

## Build from source

```bash
# Install dependencies
pnpm bootstrap

# Build the desktop app
pnpm --filter @zcode/desktop build:no-runtime-assets

# Package the Windows x64 installer
pnpm --filter @zcode/desktop run bundle -- --os win --arch x64
```

If electron-builder binary downloads fail on Windows, set the mirror:

```bash
ELECTRON_BUILDER_BINARIES_MIRROR=https://registry.npmmirror.com/-/binary/electron-builder-binaries/
```

## Repository layout

| Path | Purpose |
| --- | --- |
| `apps/zcode-cli/` | Agent CLI, runtime and built-in plugin sources |
| `packages/desktop/` | Electron desktop app, packaging and installer |
| `packages/ui/` | Shared UI components and pages |
| `packages/services/` | Session, role, model and business services |
| `packages/shared/` | Shared types and protocols |
| `packages/web/` | Browser workspace |
| `.agents/skills/` | Workspace-level development skills |
| `docs/` | Design, protocol, test and issue records |

## Roles

| Role | Type | Purpose |
| --- | --- | --- |
| Luna Code | identity | Default general-purpose work partner |
| 小码酱 | identity | Authorized security research, reverse engineering and full-stack development |
| Luna Code Luna | system_preset | Luna + Ponytail + ai-read + clean-code + docs |
| OpenHands Engineer | system_preset | Verification loop, troubleshooting, Git/PR, dependency and supply-chain discipline |

System presets replace the default identity/behavior; fixed safety and Harness sections always take precedence. Plain `identity` roles only add identity, tone and style, without changing tool constraints.

## License and upstream

- This repository keeps the original `LICENSE` and third-party notices.
- Provenance and license inheritance: [SOURCE_PROVENANCE.md](SOURCE_PROVENANCE.md).
- Base: ZCodium audit fork (<https://github.com/ZCodium-project/ZCodium>).
- Upstream open source: <https://github.com/zai-org/ZCode>.
- This is a private custom build and does not represent the official positions of upstream or ZCodium.