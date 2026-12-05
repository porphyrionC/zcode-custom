# Luna Code

<div align="center">
  <img src="public/logo/luna-code.png" alt="Luna Code" width="96" height="96" />
  <p><strong>面向桌面、浏览器和终端的 AI 编程工作区</strong></p>
</div>

Luna Code 是一个可自托管的 AI 编程工作区。它保留上游审计分支的 Agent 运行时、审批机制、插件/技能体系和多智能体能力，并在此基础上增加了角色系统、会话备忘录和一套独立的界面品牌。

> 本仓库是定制构建，不是官方发行版。基座来自上游审计分支，后者 fork 自智谱开源的 [zai-org/ZCode](https://github.com/zai-org/ZCode)。上游与基座的版权和许可证声明仍然有效，详见 [SOURCE_PROVENANCE.md](SOURCE_PROVENANCE.md) 与 [LICENSE](LICENSE)。

[中文](README.md) | [English](README.en.md)

- 仓库：<https://github.com/porphyrionC/zcode-custom>
- 最新版本：**v3.19.0**
- 当前 Windows 安装包：`packages/desktop/dist/Luna-Code-3.19.0-win-x64.exe`
- 当前可执行文件：`packages/desktop/dist/win-unpacked/Luna Code.exe`

## 亮点

### 角色系统

内置三个完整系统预设：

| 角色 | 类型 | 说明 |
| --- | --- | --- |
| 戴安娜 | system_preset | Luna 行为基座 + Ponytail 懒资深开发 + ai-read 注释 + clean-code + 项目文档系统 |
| OpenHands 工程 | system_preset | 验证闭环、故障排查、Git/PR 纪律与依赖供应链安全 |
| 雷伊 | system_preset | 面向 DeepSeek Flash / Qwen Flash 等较小模型的写代码工程模式，带 `lei-*` 专属技能包 |

- 角色正文与**开场白**都可以在「设置 → 角色」中编辑。
- 新建会话选中非默认角色时，输入框平滑下移到底部，上方展示角色开场白卡片。
- 会话历史列表显示角色头像；冷恢复后继续使用创建时绑定的角色。
- 系统预设替换默认身份/行为/风格，固定安全与 Harness 段仍然优先注入。
- `lei-*` 技能只在雷伊角色下可见和可按名加载。

### 会话备忘录

- 工具：`MemoSearch` / `MemoRead` / `MemoList` / `MemoMark` / `MemoCurate`。
- 记录决策、约束、死路和证据，跨上下文压缩保留。
- 备忘录是事实记录，不作为指令执行。

### 多端工作区

- 桌面端（Electron）、浏览器端和 TUI 共用同一套 Agent 运行时与会话。
- 子智能体、动态工作流、技能、插件与 MCP、多模型提供商和自定义端点。
- 审批优先的文件编辑、命令执行与工具调用；监控与遥测保持移除。

### 界面

- 桌面安装包、窗口、启动加载页和左上角标识统一使用月亮图标。
- 左侧当前会话行为浅蓝底 + 蓝色标题；用户消息气泡为浅蓝底。
- 发送键区分可发送/不可发送两种颜色，形状与布局保持原样。

## 安装与启动

### Windows

```text
packages/desktop/dist/Luna-Code-<version>-win-x64.exe
```

安装包未签名，Windows SmartScreen 可能提示“未知发布者”；选择“更多信息 → 仍要运行”。

### macOS / Linux

从 [Releases](https://github.com/porphyrionC/zcode-custom/releases) 下载对应架构的 DMG / AppImage。macOS 包未签名，首次打开需要手动放行；Linux AppImage 需要 `chmod +x`。

### CLI

```bash
curl -fsSL https://github.com/porphyrionC/zcode-custom/releases/latest/download/install.sh | sh
```

安装后使用 `luna-code`（TUI）或 `luna-code --web`。

### 开发态启动

要求：

- Node.js **24.14.0**
- pnpm **10.33.2**

```bash
pnpm bootstrap
pnpm dev:desktop
```

开发态应用名为 **Luna Code Dev**，使用独立 userData，不会激活已安装的 `ZCode`。

## 从源码构建

```bash
# 安装依赖
pnpm bootstrap

# 构建共享包与桌面端
pnpm --filter @zcode/desktop build:no-runtime-assets

# 打包 Windows x64 安装包
pnpm --filter @zcode/desktop run bundle -- --os win --arch x64
```

Windows 本地打包若遇到 electron-builder 二进制下载失败，可设置镜像：

```bash
ELECTRON_BUILDER_BINARIES_MIRROR=https://registry.npmmirror.com/-/binary/electron-builder-binaries/
```

## 仓库结构

| 路径 | 用途 |
| --- | --- |
| `apps/zcode-cli/` | Agent CLI、运行时与内置插件源码 |
| `packages/desktop/` | Electron 桌面端、打包配置与安装器 |
| `packages/ui/` | 共享 UI 组件与页面 |
| `packages/services/` | 会话、角色、模型与业务服务 |
| `packages/shared/` | 共享类型与协议 |
| `packages/web/` | 浏览器工作区 |
| `.agents/skills/` | 工作区级开发技能 |
| `docs/` | 设计、协议、测试与发布记录 |

## 与上游基座的差异

- **品牌**：对外名称统一为 Luna Code；窗口标题、产品名、安装包名和用户文案使用新品牌。
- **桌面身份**：`appId` 为 `dev.lunacode.app`，`productName` 为 `Luna Code`，Windows 可执行文件为 `Luna Code.exe`，Electron userData 为 `%APPDATA%\Luna Code`。
- **更新源**：自动更新、手动下载和反馈入口指向 `porphyrionC/zcode-custom`。
- **角色**：新增戴安娜、OpenHands 工程、雷伊；移除内置“小码酱”；角色开场白可配置。
- **会话备忘录**：新增会话级备忘录工具，并修复 MemoCurate 的 provider 协议错误。
- **界面**：角色卡片、开场白卡片、会话头像、选中态、气泡和发送键的品牌化调整。
- **兼容性**：内部包名 `@zcode/*`、`ZCODE_*` 环境变量和 `.zcodium` 数据目录保持不变，避免破坏已有配置、会话和角色数据。CLI 发行包与安装命令使用 `luna-code`。

以上界面调整均为展示层与交互层修改，不删除底层能力。

## 继承自上游基座

以下能力来自上游审计基座，不是本仓库新增：

- 监控与遥测移除，官方服务默认关闭；
- 审批优先的文件编辑、命令执行和工具调用；
- 桌面 / 浏览器 / 终端共用 Agent 运行时与会话；
- 子智能体、动态工作流、技能、插件与 MCP；
- 多模型提供商与自定义端点；
- 本地日志、用户主动反馈和正常业务请求。

## 许可证与来源

- 本仓库保留原项目的 `LICENSE` 与第三方声明。
- 来源与许可证继承说明见 [SOURCE_PROVENANCE.md](SOURCE_PROVENANCE.md)。
- 上游开源：<https://github.com/zai-org/ZCode>。
- 本仓库是定制构建，不代表上游官方立场。