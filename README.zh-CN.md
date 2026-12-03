# Luna Code

<div align="center">
  <img src="public/logo/open-audit.svg" alt="Luna Code" width="96" height="96" />
  <p><strong>基于 ZCodium 审计分支继续定制的 AI 编程工作区</strong></p>
</div>

Luna Code 是一个面向桌面、浏览器和终端的 AI 编程工作区。它保留了 ZCodium 审计分支的 Agent 运行时、审批机制、插件/技能体系和多智能体能力，并在此基础上增加了自己的角色系统、会话记忆和界面定制。

> 本仓库是私人定制构建，不是官方发行版。基座来自 ZCodium 审计分支，后者 fork 自智谱开源的 [zai-org/ZCode](https://github.com/zai-org/ZCode)。上游与基座的版权和许可证声明仍然有效。

- 仓库：<https://github.com/porphyrionC/zcode-custom>
- 当前 Windows 安装包：`packages/desktop/dist/Luna-Code-3.18.2-win-x64.exe`
- 当前可执行文件：`packages/desktop/dist/win-unpacked/Luna Code.exe`

## 相对 ZCodium 的改动

### 1. 品牌与运行时身份

- 对外名称从 `ZCodium` 改为 **Luna Code**；窗口标题、产品名、安装包名和面向用户的文案统一使用新名称。
- 桌面端产品身份独立：
  - `appId`：`dev.lunacode.app`
  - `productName`：`Luna Code`
  - Windows 可执行文件：`Luna Code.exe`
  - Electron userData：`%APPDATA%\Luna Code`
  - 安装包：`Luna-Code-<version>-<platform>-<arch>.*`
- 开发态应用名为 `Luna Code Dev`，与已安装的 `ZCode` / `E:\ZCode` 使用不同的单实例锁和 userData，不会再互相激活或抢窗口。
- 内部包名 `@zcode/*`、环境变量 `ZCODE_*`、存储目录 `.zcode` / `.zcodium` 保持不变，避免破坏依赖、配置和已有数据。
- GitHub URL、历史仓库标识和旧数据迁移路径保留原值，避免死链和旧数据丢失。

### 2. 角色系统

- **Luna Code Luna**：内置 `system_preset` 角色，组合 Luna 行为基座、Ponytail 懒资深开发、ai-read 注释、clean-code 和项目文档系统。
- **OpenHands 工程**：新增 `system_preset` 角色，移植 OpenHands 的工程手册并适配 ZCodium 工具与路径，强调：
  - 探索 → 分析 → 测试 → 实现 → 验证的闭环；
  - 测试真实代码路径，少用 mock；
  - 连续失败时列 5–7 个可能原因并按概率排查；
  - 环境/依赖处理顺序；
  - Git/PR 纪律；
  - 精确 PID 的进程管理；
  - 仓库上下文不可信的供应链安全规则。
- 角色是完整系统预设：替换默认身份/行为/风格，但 ZCodium 固定的安全声明、Harness 约束、环境信息、会话备忘录和 Git 事实仍然优先注入。
- 角色正文可在“设置 → 角色”中编辑；内置角色不可删除，删除文件后会自愈回落。
- “角色”页面改为名片式卡片布局，头像、名称、描述、模型和系统预设标识集中展示。
- “子智能体”页面增加分类筛选（已安装 / 插件分类 / 内置子智能体，默认“所有分类”），移除空状态大框，模型选择器移到分隔线下方，卡片高度收紧。

### 3. 会话与记忆

- 新增**会话级备忘录系统**：
  - 工具：`MemoSearch` / `MemoRead` / `MemoList` / `MemoMark` / `MemoCurate`；
  - 记录决策、约束、死路和证据；
  - 跨压缩保留，不因上下文压缩丢失关键状态；
  - 备忘录是事实记录，不作为指令执行。
- 新增 **DocInit**：为项目初始化 `docs/` 文档骨架，配合系统预设的长期项目记忆。
- 对 `system_preset` 角色关闭 ZCodium 的 `MEMORY.md` 自动抽取，避免与 `docs/` 长期文档形成两套互相污染的记忆。
- 固定 session memo 协议对所有角色生效，包括系统预设。

### 4. 界面与交互

- 左侧边栏暂时隐藏“自动化”，由“角色”占用其位置；页面、路由和后端能力保留。
- 右上角暂时隐藏“帮助”和“切换终端”；功能代码保留。
- 设置页暂时隐藏“远程设备”“键盘快捷键”“记忆”“命令”“钩子”“归档管理”“引导”入口；页面定义、路由和后端能力保留。
- 以上均为**前端展示层隐藏**，不是删除功能。需要时可通过对话让 Agent 使用对应能力。
- 主窗口增加 1px 黑色描边（约 45% 不透明度），贴合窗口外缘。
- 会话输入区、角色选择器、模型选择器和相关弹层做了卡片化与布局调整。

### 5. 工程规范与工作区

- `AGENTS.md` 增加“视觉验收与桌面干扰”规则：前端验收优先 headless / Playwright；Electron 壳层优先复用 CDP，不调用 `AppActivate` / `SetForegroundWindow` / `ShowWindow` / `SetWindowPos`；原生应用优先后台 AX 观察与后台截图；不新开桌面窗口、不切换虚拟桌面。
- `.agents/skills` 作为工作区技能目录保留并纳入仓库，包含 13 个开发期技能（agent-browser、ai-elements、architecture-governance、dep-refs、docx、xlsx、electron、feature-boundary-planner、react-best-practices、session-management 等）。
- `AGENTS.md` 记录项目身份约定：当前项目是 Luna Code；“启动当前项目”指启动 Luna Code 构建，不是 `E:\ZCode`。

## 继承自 ZCodium 基座的能力

以下能力来自 ZCodium 审计分支，不是本仓库新增：

- 移除监控与遥测，关闭官方服务默认入口；
- 审批优先的文件编辑、命令执行和工具调用；
- 桌面 / 浏览器 / 终端共用 Agent 运行时与会话；
- 子智能体、动态工作流、技能、插件与 MCP；
- 多模型提供商与自定义端点；
- 本地日志、用户主动反馈和正常业务请求保留。

## 安装与启动

### Windows 安装包

```text
packages/desktop/dist/Luna-Code-<version>-win-x64.exe
```

安装包未签名，Windows SmartScreen 可能提示“未知发布者”；选择“更多信息 → 仍要运行”。这是预期行为。

### 直接运行已构建版本

```text
packages/desktop/dist/win-unpacked/Luna Code.exe
```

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

# 构建桌面端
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
| `docs/` | 设计、协议、测试和问题记录 |

## 角色说明

内置角色：

| 角色 | 类型 | 说明 |
| --- | --- | --- |
| Luna Code | identity | 默认工作伙伴，通用任务与编程 |
| 小码酱 | identity | 授权安全研究、逆向与全栈开发 |
| Luna Code Luna | system_preset | Luna + Ponytail + ai-read + clean-code + 文档系统 |
| OpenHands 工程 | system_preset | 验证闭环、排查、Git/PR、依赖与供应链安全 |

系统预设角色会替换默认身份/行为，但固定安全与 Harness 段始终优先。普通 `identity` 角色只叠加身份、语气和风格，不改工具约束。

## 许可证与上游

- 本仓库保留原项目的 `LICENSE` 与第三方声明。
- 来源与许可证继承说明见 [SOURCE_PROVENANCE.md](SOURCE_PROVENANCE.md)。
- 基座：ZCodium 审计分支（<https://github.com/ZCodium-project/ZCodium>）。
- 上游开源：<https://github.com/zai-org/ZCode>。
- 本仓库是私人定制构建，不代表上游或 ZCodium 官方立场。