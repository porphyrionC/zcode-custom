// ============================================================
// Documentation system templates (Luna Code Luna preset)
// ============================================================
// These are copied into <workspace>/docs/templates by DocInit. They are
// reference templates; the model fills the real README/AGENTS and the docs
// index from the repository. Keep them plain Markdown without executable
// placeholders.

export const DOC_TEMPLATES: Readonly<Record<string, string>> = {
  "agents-template.md": `# AGENTS.md

> 本文件是给 AI/开发代理看的稳定行为约束。只保留长期规则，不记录动态状态。

## AI Agent 行为规范

- 你是该代码库的维护者，必须遵守历史记录与文档约束。
- 修改任何代码前，先搜索 docs/ 中相关关键词；若 docs/bugs/ 有已知问题必须先看。
- 不要重复引入已修复的历史问题；不确定时先写计划再改动。

## 文档系统优先级（修改代码前必查）

1. docs/index.md
2. docs/registry.md（若存在）
3. docs/bugs/
4. docs/incidents/
5. docs/decisions/
6. docs/changelog/
7. README.md

## 修改代码前的强制流程

- 阅读相关模块源码。
- 检查 docs/ 是否存在相关记录。
- 判断是否为已知 bug 或历史问题。
- 输出修改计划，不能直接修改。

## 禁止行为

- 禁止无依据修改代码。
- 禁止忽略 docs/ 中已有 bug。
- 禁止重复引入历史已修复问题。
- 禁止跳过分析直接重构系统。

## 文档同步规则（代码变更后）

- 功能新增/调整 → docs/changelog/YYYY-MM.md
- bug 修复 → docs/bugs/
- 架构调整 → docs/decisions/
- 线上事故 → docs/incidents/

## 风险等级规则

- 低风险：单文件修改。
- 中风险：跨模块修改。
- 高风险：影响核心逻辑；必须先输出方案，停止执行，仅给方案后再动。

## 系统入口

- 必须首先阅读 docs/index.md。
- 若 docs/registry.md 存在，随后必须阅读它。
- 具体文档状态以 docs/index.md 最新内容为准。
`,
  "readme-template.md": `# README.md

> 只描述代码中真实存在的能力，不编造功能；不确定写 "possibly" 或 "unknown"。

# <项目名>

## 项目简介

<!-- 一句话说明这个项目是做什么的（基于代码真实内容） -->

## 安装

<!-- 如何安装/依赖说明；不确定写 unknown -->

## 使用

<!-- 入口文件 / 如何运行 / 基本用法 -->

## 功能

<!-- 代码真实具备的功能（不要编造） -->

## 技术栈

<!-- 从代码观察到的技术栈；不确定写 unknown（或 "possibly"） -->
`,
  "bug-template.md": `# Bug: <name>

**Description**

<!-- 问题描述 -->

**Root Cause**

<!-- 原因分析 -->

**Fix**

<!-- 修复方式 -->

**Notes**

<!-- 再次修改相关模块前必须检查此文件 -->

**Fixed Version**

YYYY-MM-DD
`,
  "changelog-template.md": `# Changelog - YYYY-MM

**New Features**

-

**Changes**

-

**Fixes**

-

**Notes for Agent**

本月变更可能影响的模块：

修改相关模块前需要注意的历史问题：

是否影响核心逻辑：unknown
`,
  "decision-template.md": `# Decision: <title>

**Decision**

<!-- 采用的方案 -->

**Reason**

<!-- 原因 -->

**Tradeoffs**

<!-- 权衡点 -->

**Impact**

<!-- 影响范围 -->

**Notes for Agent**

<!-- 修改相关模块前必须考虑此决策 -->
`,
  "incident-template.md": `# Incident: <title>

**Symptom**

<!-- 问题现象 -->

**Root Cause**

<!-- 根因 -->

**Fix**

<!-- 修复方式 -->

**Lesson Learned**

<!-- 经验总结 -->

**Agent Warning**

<!-- 再次修改相关逻辑前必须阅读此文件 -->
`,
};

export const DOCS_INDEX_TEMPLATE = `# 文档索引

\`docs/index.md\` 是本项目文档系统的总导航和知识地图入口；本文件只承担索引与导航，不记录业务逻辑或设计细节。

## 最近变更

- \`unknown\`：\`docs/changelog/\` 当前没有变更记录（有则列出，指向 docs/changelog/YYYY-MM.md）

## 已知问题

- \`unknown\`：\`docs/bugs/\` 当前没有缺陷记录（有则列出，指向 docs/bugs/*.md）

## 架构决策

- \`unknown\`：\`docs/decisions/\` 当前没有决策记录（有则列出，指向 docs/decisions/*.md）

## 生产事故

- \`unknown\`：\`docs/incidents/\` 当前没有事故记录（有则列出，指向 docs/incidents/*.md）

## AI 阅读优先级

1. \`architecture\`（若存在）
2. \`decisions/\`
3. \`bugs/\`
4. \`incidents/\`
5. \`changelog/\`

## AI 入口规则

AI 应从 \`docs/index.md\` 或 \`README.md\` 开始阅读项目资料；\`index.md\` 只能承担索引和导航职责。
`;

export const DOCS_REGISTRY_TEMPLATE = `# 文档目录词典

## Purpose

\`registry.md\` 定义 \`docs/\` 文档系统中各目录与索引文件的语义，帮助人类和 AI 将信息记录到正确位置。

## Core Definitions

- \`changelog/\`：按月记录已完成的功能新增、调整和其他变更。
- \`bugs/\`：每个文件记录一个已识别的缺陷及其影响、原因和修复信息。
- \`incidents/\`：每个文件记录一次真实的线上或系统问题事件及其处置过程。
- \`decisions/\`：每个文件记录一项架构或技术决策、背景、取舍和结果。
- \`templates/\`：存放用于创建记录类文档和骨架类文档的标准模板，不是实际记录。
- \`index.md\`：文档系统的总导航和知识地图入口，只提供索引与导航。

## Semantic Rules

- \`bugs/\` 不等于 \`incidents/\`：缺陷记录与真实事件记录分别维护。
- \`incidents/\` 不等于 \`changelog/\`：事件复盘不作为常规变更记录。
- \`decisions/\` 不等于 \`changelog/\`：技术取舍不作为常规变更记录。
- \`templates/\` 不等于实际记录：模板只能作为创建文档的格式来源。

## AI Interpretation Rules

- AI 必须严格遵守上述语义定义，不允许混淆分类。
- AI 遇到无法从代码库或已有文档确认的内容，必须标记为 \`unknown\`。
- AI 创建记录时必须使用 \`docs/templates/\` 中对应的标准模板。
`;