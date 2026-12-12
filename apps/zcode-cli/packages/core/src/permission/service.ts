// ============================================================
// Permission Service - Permission checking and decision making
// ============================================================

import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  AMEND_WORKFLOW_TOOL_NAME,
  FILL_WORKFLOW_HOLE_TOOL_NAME,
  isAmendWorkflowOwnedPredecessor,
  isFillWorkflowHoleOwnedRun,
  PermissionCapabilityGroup,
  type PermissionCapabilityGroup as PermissionCapabilityGroupType,
  type PermissionOptionsPolicy,
  type PermissionRuleValue,
  type PermissionRuleset,
  type PermissionUpdate,
  type CollaborationMode,
  type ModelToolSideEffectScope,
  type RiskLevel,
  type ToolPermissionSpec,
} from "@zcode/contracts";
import { OFFICIAL_CUA_PERMISSION_RULE_TOOL_NAME } from "@zcode/shared";
import { resolvePlanModeTransitionPermission } from "./plan-mode-policy.js";
import { webFetchRuleSubjects, wildcardToRegExp } from "./rule-matching.js";
import { isPreapprovedWorkflowDraftWrite } from "./workflow-draft-path.js";
import { applyPermissionUpdates } from "../tool/executor/permission-rules.js";
import { isWebFetchPreapprovedUrl } from "../tool/webfetch-preapproved.js";
import type { ToolPermissionRulePolicy } from "../tool/types.js";

// -----------------------------------------------
// Types
// -----------------------------------------------

/** 草稿免确认的规则号。 */
const WORKFLOW_DRAFT_PREAPPROVED_RULE_ID = "tool.workflowDraft.preapproved";

export interface PermissionContext {
  toolName: string;
  input: unknown;
  riskLevel: RiskLevel;
  mode: CollaborationMode;
  planEnabled?: boolean;
  prePlanMode?: Exclude<CollaborationMode, "plan">;
  /**
   * 会话工作目录。判定相对路径的落点用（目前只有 workflow 草稿免确认这一条），
   * 可选：拿不到工作目录的调用方照常按其余规则判定，不会因此少一层确认。
   */
  workingDirectory?: string;
  /**
   * 会话工作区根。托管模式用它判定写目标是否越界；缺失时托管模式 fail closed
   * （写文件退化为询问），不会因为拿不到根目录而少一层边界。
   */
  workspaceRoot?: string;
}

export interface PermissionToolCapability {
  userApprovalRule?: string;
  /** 托管模式：命令策略判定为安全开发命令，允许自动执行。 */
  autoApproved?: boolean;
  /** 托管模式：确定性硬拒绝（系统级不可逆破坏），先于任何 allow 规则。 */
  managedDeny?: { ruleId: string; reason: string };
  allowedInPlanMode?: boolean;
  alwaysAsk?: boolean;
  readOnly?: boolean;
  destructive?: boolean;
  requiresUserInteraction?: boolean;
  sideEffectScope?: ModelToolSideEffectScope;
  riskLevel?: RiskLevel;
  needsApproval?: boolean;
  permissionCapabilityGroup?: PermissionCapabilityGroupType;
  permission?: ToolPermissionSpec;
}

export type PermissionBehavior = "allow" | "ask" | "deny";

export interface PermissionDecisionResult {
  approvalMode?: "user-once";
  /** 判定自带的询问选项策略，覆盖工具声明的策略（Plan 下的 MCP 询问不提供始终允许）。 */
  optionsPolicy?: PermissionOptionsPolicy;
  decision: PermissionBehavior;
  allowed: boolean;
  reason?: string;
  modifiedInput?: unknown;
  escalated: boolean;
  mode: CollaborationMode;
  ruleId: string;
  riskLevel: RiskLevel;
  sideEffectScope?: ModelToolSideEffectScope;
  /**
   * 该 ask 来自工具的 alwaysAsk 声明，不是模式或规则推导出来的。下游（PreToolUse hook 的
   * allow 覆盖）靠这个结构化标记识别"不可抹掉的确认"，而不是去匹配 ruleId 字符串。
   */
  alwaysAsk?: boolean;
}

// -----------------------------------------------
// Permission Service
// -----------------------------------------------

export class PermissionService {
  /**
   * 会话级 allow 规则（「Always allow in this session」）。
   * 一个实例 = 一个 app = 一个会话，所以"随会话消亡"不需要任何额外机制：重启 / 冷恢复 / `/new`
   * 都会造一个空的新实例。只服务 alwaysAsk gate（见 checkAlwaysAsk），普通工具的模式语义不认它。
   */
  private sessionRules: PermissionRuleset = { version: 1 };

  constructor(private config: PermissionConfig = defaultPermissionConfig) {}

  grantSessionPermission(updates: PermissionUpdate[]): void {
    this.sessionRules = applyPermissionUpdates(this.sessionRules, updates);
  }

  checkPermission(
    context: PermissionContext,
    toolCapability?: PermissionToolCapability,
    projectRules?: PermissionRuleset | null,
    rulePolicy?: ToolPermissionRulePolicy,
  ): PermissionDecisionResult {
    const capability = this.resolveCapability(context, toolCapability);
    const planModeTransition = resolvePlanModeTransitionPermission(context);

    if (planModeTransition) {
      return planModeTransition.behavior === "allow"
        ? this.allow(context, capability, planModeTransition.ruleId, planModeTransition.reason)
        : this.deny(context, capability, planModeTransition.ruleId, planModeTransition.reason);
    }

    // 托管模式的确定性硬边界先于任何 allow 规则：系统级不可逆破坏不能被
    // 「始终允许」或项目 allow 规则重新放开。
    if (context.mode === "managed") {
      const hardBoundary = this.checkManagedHardBoundary(context, capability);
      if (hardBoundary) return hardBoundary;
    }

    if (capability.requiresUserInteraction) {
      if (this.config.disallowedTools.has(context.toolName)) {
        return this.deny(
          context,
          capability,
          "rule.disallowedTools",
          `Tool ${context.toolName} is explicitly disallowed`,
        );
      }

      return this.ask(
        context,
        capability,
        "tool.userInteraction",
        `Tool ${context.toolName} requires user interaction`,
      );
    }

    // 独立 Plan 优先于 Guarded / Managed 的基础策略，审批不能解除 Plan 的执行限制。
    const planEnabled = context.planEnabled ?? context.mode === "plan";
    if (
      !planEnabled &&
      (context.mode === "guarded" || context.mode === "managed") &&
      toolCapability?.userApprovalRule
    ) {
      return this.guardedSingleUseAsk(context, capability, toolCapability.userApprovalRule);
    }

    // 保留 staging 的工具级确认，不被 Guarded 普通调用的 YOLO 基础策略跳过。
    if (capability.alwaysAsk) {
      return this.checkAlwaysAsk(context, capability, projectRules, rulePolicy);
    }

    if ((context.mode === "yolo" || context.mode === "guarded") && !planEnabled) {
      return this.allow(context, capability, "mode.yolo", "Yolo mode bypasses permission prompts");
    }

    if (context.mode === "auto") {
      return this.deny(
        context,
        capability,
        "mode.auto.unimplemented",
        "Auto mode is reserved but not implemented yet",
      );
    }

    if (this.config.disallowedTools.has(context.toolName)) {
      return this.deny(
        context,
        capability,
        "rule.disallowedTools",
        `Tool ${context.toolName} is explicitly disallowed`,
      );
    }

    if (this.matchesProjectRules(projectRules, "deny", context, capability, rulePolicy)) {
      return this.deny(
        context,
        capability,
        "rule.project.deny",
        `Tool ${context.toolName} is denied by project permission rules`,
      );
    }

    if (this.matchesProjectRules(projectRules, "ask", context, capability, rulePolicy)) {
      return this.ask(
        context,
        capability,
        "rule.project.ask",
        `Tool ${context.toolName} requires approval by project permission rules`,
      );
    }

    // 原会话回复的接收范围由 Host 再次校验；network 副作用不能让这个免审批契约重新弹窗。
    // 放在显式 deny/ask 之后，且同时匹配内置工具名和能力，不能扩大其他网络工具的权限。
    if (
      context.toolName === "ReplyToChannel" &&
      capability.permissionName === "channel.reply" &&
      capability.sideEffectScope === "network" &&
      capability.riskLevel === "medium" &&
      !capability.destructive &&
      !capability.needsApproval
    ) {
      return this.allow(
        context,
        capability,
        "tool.channelReply.preapproved",
        "The originating bot conversation is already authorized",
      );
    }

    if (planEnabled) {
      const planDecision = this.checkPlanMode(context, capability);
      if (planDecision?.decision === "deny") return planDecision;
      // 修复原因：上方 guarded 单次确认带 !planEnabled，开着 Plan 时被整个跳过，下方又补回 guarded
      // 放行；危险命令规则一旦匹配到能通过闸门的工具，guarded + Plan 就会免确认执行。
      // 闸门没拒绝时在这里补做单次确认，Plan 的拒绝仍优先。
      if (
        (context.mode === "guarded" || context.mode === "managed") &&
        toolCapability?.userApprovalRule
      ) {
        return this.guardedSingleUseAsk(context, capability, toolCapability.userApprovalRule);
      }
      if (planDecision) return planDecision;
      // 闸门放过后按原模式判定；yolo/guarded 的放行在上方因 planEnabled 被跳过，这里补回。
      if (context.mode === "yolo" || context.mode === "guarded") {
        return this.allow(
          context,
          capability,
          "mode.yolo",
          "Yolo mode bypasses permission prompts",
        );
      }
      // 托管模式在 Plan 闸门放过后仍按自己的工作区/边界策略判定，不能整段直通。
      if (context.mode === "managed") {
        return this.checkManagedMode(context, capability);
      }
    }

    if (this.matchesProjectRules(projectRules, "allow", context, capability, rulePolicy)) {
      return this.allow(
        context,
        capability,
        "rule.project.allow",
        `Tool ${context.toolName} is allowed by project permission rules`,
      );
    }

    if (this.isPreapprovedWebFetchRequest(context)) {
      return this.allow(
        context,
        capability,
        "tool.webfetch.preapproved",
        "WebFetch URL is preapproved",
      );
    }

    // workflow 草稿免确认：
    // 与 WebFetch 预批同一位次——排在 plan 分支之后，因为 plan 模式必须继续拦下一切写入，
    // 草稿也是写入；也排在项目 deny / ask 之后，项目规则照样压得过它。判定本身见
    // workflow-draft-path.ts（含"为什么这样放行是安全的"）。
    if (
      isPreapprovedWorkflowDraftWrite({
        input: context.input,
        toolName: context.toolName,
        workingDirectory: context.workingDirectory,
      })
    ) {
      return this.allow(
        context,
        capability,
        WORKFLOW_DRAFT_PREAPPROVED_RULE_ID,
        "Workflow draft file is preapproved",
      );
    }

    if (this.config.allowedTools.has(context.toolName)) {
      return this.allow(
        context,
        capability,
        "rule.allowedTools",
        `Tool ${context.toolName} is explicitly allowed`,
      );
    }

    if (context.mode === "edit") {
      return this.checkEditMode(context, capability);
    }

    if (context.mode === "managed") {
      return this.checkManagedMode(context, capability);
    }

    return this.checkBuildMode(context, capability);
  }

  private matchesProjectRules(
    ruleset: PermissionRuleset | null | undefined,
    behavior: PermissionBehavior,
    context: PermissionContext,
    capability: ResolvedPermissionCapability,
    rulePolicy?: ToolPermissionRulePolicy,
  ): boolean {
    const rules = ruleset?.[behavior];
    if (!Array.isArray(rules)) return false;
    const toolRules = rules.filter((rule) =>
      this.matchesRuleScope(rule, context.toolName, capability),
    );
    if (toolRules.length === 0) return false;
    if (rulePolicy) return rulePolicy.evaluateRules(behavior, toolRules);
    return toolRules.some((rule) => this.matchesRule(rule, context, capability));
  }

  private matchesRule(
    rule: PermissionRuleValue,
    context: PermissionContext,
    capability: ResolvedPermissionCapability,
  ): boolean {
    if (!this.matchesRuleScope(rule, context.toolName, capability)) return false;
    if (!rule.ruleContent) return true;

    const subjects = this.ruleSubjects(context.input, context.toolName);
    if (subjects.length === 0) return false;

    return subjects.some((subject) => this.matchesRuleContent(subject, rule.ruleContent!));
  }

  private matchesRuleToolName(ruleToolName: string, contextToolName: string): boolean {
    if (ruleToolName === contextToolName) return true;
    return contextToolName === "Write" && ruleToolName === "Edit";
  }

  private matchesRuleScope(
    rule: PermissionRuleValue,
    contextToolName: string,
    capability: ResolvedPermissionCapability,
  ): boolean {
    if (rule.toolName === OFFICIAL_CUA_PERMISSION_RULE_TOOL_NAME) {
      // 保留 key 只有在当前 tool entry 另行携带宿主验证后的 official_cua
      // capability 时才匹配。同名第三方 MCP、authority 漂移以及旧普通 tool
      // 都不能把可解析的 wire/storage 字符串升级成可信能力。
      return capability.permissionCapabilityGroup === PermissionCapabilityGroup.OfficialCua;
    }
    return this.matchesRuleToolName(rule.toolName, contextToolName);
  }

  private ruleSubjects(input: unknown, toolName: string): string[] {
    if (typeof input === "string") return [input];
    if (!input || typeof input !== "object") return [];

    const record = input as Record<string, unknown>;
    if (toolName === "WebFetch" && typeof record.url === "string") {
      return webFetchRuleSubjects(record.url);
    }

    for (const key of ["command", "url", "file_path", "path", "pattern", "patch_text"]) {
      const value = record[key];
      if (typeof value === "string") return [value];
    }

    return [];
  }

  private isPreapprovedWebFetchRequest(context: PermissionContext): boolean {
    if (context.toolName !== "WebFetch") return false;
    if (!context.input || typeof context.input !== "object") return false;
    const url = (context.input as Record<string, unknown>).url;
    return typeof url === "string" && isWebFetchPreapprovedUrl(url);
  }

  private matchesRuleContent(subject: string, ruleContent: string): boolean {
    if (ruleContent.endsWith(":*")) {
      const prefix = ruleContent.slice(0, -2);
      return (
        subject === prefix || subject.startsWith(`${prefix} `) || subject.startsWith(`${prefix}\t`)
      );
    }

    if (ruleContent.includes("*")) {
      return wildcardToRegExp(ruleContent).test(subject);
    }

    return subject === ruleContent;
  }

  /**
   * 工具自报 alwaysAsk 时的判定：ask 压过所有"放行"分支（yolo 直通、plan 的 readOnly 直通），
   * 但**压不过"阻断"**——所以这里先自己走一遍硬阻断判定。
   *
   * 为什么不直接返回 ask：disallowedTools 是用户配置的硬禁用，项目 deny 规则符合工具自报的
   * denyPriority: "beforeAsk"，auto 模式是"该模式未实现"的保护。少了这一步，一个被硬禁用的
   * 工具会退化成"弹个窗、用户一点就能跑"。
   *
   * 这些判定在 checkPermission 里按原有顺序还会各自出现一次；此处刻意只覆盖 alwaysAsk 工具，
   * 不改动其他工具的既有优先级（尤其 yolo 目前先于 disallowedTools 放行这一点）。
   */
  private checkAlwaysAsk(
    context: PermissionContext,
    capability: ResolvedPermissionCapability,
    projectRules?: PermissionRuleset | null,
    rulePolicy?: ToolPermissionRulePolicy,
  ): PermissionDecisionResult {
    if (context.mode === "auto") {
      return this.deny(
        context,
        capability,
        "mode.auto.unimplemented",
        "Auto mode is reserved but not implemented yet",
      );
    }
    if (this.config.disallowedTools.has(context.toolName)) {
      return this.deny(
        context,
        capability,
        "rule.disallowedTools",
        `Tool ${context.toolName} is explicitly disallowed`,
      );
    }
    if (this.matchesProjectRules(projectRules, "deny", context, capability, rulePolicy)) {
      return this.deny(
        context,
        capability,
        "rule.project.deny",
        `Tool ${context.toolName} is denied by project permission rules`,
      );
    }
    // 会话免确认：阻断分支之后、ask 之前。命中即放行，不发 permission 事件、不弹窗；
    // 与 gate 本身一样不看模式（yolo / plan / build 一致）。
    if (this.matchesProjectRules(this.sessionRules, "allow", context, capability, rulePolicy)) {
      return this.allow(
        context,
        capability,
        "rule.session.allow",
        `Tool ${context.toolName} was allowed for this session`,
      );
    }
    // 修订免确认：AmendWorkflow 的前驱是
    // **本会话发起**的 run、不是用户亲手停下的、且这次修订没有引入新 provider，即放行。与会话规则同位——阻断分支之后、ask 之前，
    // 不看模式。事实来自 resolveInput 回填的 `predecessor`（journal 的 parent_session_id / stopReason），
    // 不是内存表：重启、冷恢复后依然成立，也没有可播种、可撤销的东西。别的会话的 run、用户停过的
    // run 照常 ask：钥匙是 run 的归属，不是字段的在场。
    if (this.isOwnedWorkflowAmend(context)) {
      return this.allow(
        context,
        capability,
        "rule.session.workflowOwner",
        `Tool ${context.toolName} amends a run this session started`,
      );
    }
    return this.ask(
      context,
      capability,
      "tool.alwaysAsk",
      `Tool ${context.toolName} always requires explicit approval`,
    );
  }

  /**
   * AmendWorkflow 且回填的 `predecessor` 说「本会话的 run、非用户停下」；或 FillWorkflowHole 且回填的
   * `hole` 说同一件事（docs/dynamic-workflow/launch.md「Approval」：补全是对一个在飞 run 脚本的修订，
   * 由同一条 amend 规则判定）。
   */
  private isOwnedWorkflowAmend(context: PermissionContext): boolean {
    if (!context.input || typeof context.input !== "object") return false;
    const input = context.input as Record<string, unknown>;
    // 谓词本体住在契约里：就地调并发落回修订时读的必须是同一条规则，不能各写一遍。
    if (context.toolName === AMEND_WORKFLOW_TOOL_NAME) {
      return isAmendWorkflowOwnedPredecessor(input.predecessor);
    }
    if (context.toolName === FILL_WORKFLOW_HOLE_TOOL_NAME) {
      return isFillWorkflowHoleOwnedRun(input.hole);
    }
    return false;
  }

  /** Guarded 危险命令的单次确认：不提供始终允许，确认只对这一次执行有效。 */
  private guardedSingleUseAsk(
    context: PermissionContext,
    capability: ResolvedPermissionCapability,
    ruleId: string,
  ): PermissionDecisionResult {
    return {
      ...this.ask(
        context,
        capability,
        ruleId,
        "Dangerous command requires your approval for this execution",
      ),
      approvalMode: "user-once",
    };
  }

  /**
   * Plan 闸门：只在原模式之上收紧。返回 undefined 表示放过，由调用方继续按原模式判定。
   */
  private checkPlanMode(
    context: PermissionContext,
    capability: ResolvedPermissionCapability,
  ): PermissionDecisionResult | undefined {
    // 原模式对只读免审批工具同样放行，这里直接放行只为保留 ruleId。
    if (capability.readOnly && !capability.destructive && !capability.needsApproval) {
      return this.allow(
        context,
        capability,
        "mode.plan.readOnly",
        "Plan mode allows read-only tool execution",
      );
    }

    // 修复原因：这里曾对只读工具不看 needsApproval、对非 destructive MCP 直接放行，Plan 因此比
    // 原模式更宽（任意 URL 的 WebFetch、MCP 写工具、node_repl 的 js 都免审批），而 EnterPlanMode
    // 本身免确认。现在需审批的只读工具（WebFetch、readOnlyHint MCP）只过闸，交给原模式判定。
    if (capability.readOnly && !capability.destructive) return undefined;

    if (this.isMcpToolCapability(capability) && !capability.destructive) {
      if (context.mode === "yolo" || context.mode === "guarded") return undefined;
      // 询问排在 allow 规则之前，规则不能跳过；Plan 下记住的规则不会生效，所以不提供始终允许。
      return {
        ...this.ask(
          context,
          capability,
          "mode.plan.mcp",
          "Plan mode requires approval for MCP tools that are not read-only",
        ),
        optionsPolicy: "no-always-allow",
      };
    }

    if (
      capability.allowedInPlanMode &&
      capability.sideEffectScope === "session" &&
      !capability.destructive &&
      !capability.needsApproval
    ) {
      return this.allow(
        context,
        capability,
        "mode.plan.explicitSessionCapability",
        "Plan mode allows this explicit non-destructive session control action",
      );
    }

    return this.deny(
      context,
      capability,
      "mode.plan.nonReadOnly",
      "Plan mode only allows read-only, non-destructive tools",
    );
  }

  private isMcpToolCapability(capability: ResolvedPermissionCapability): boolean {
    return capability.permissionName === "mcp";
  }

  private checkBuildMode(
    context: PermissionContext,
    capability: ResolvedPermissionCapability,
  ): PermissionDecisionResult {
    if (capability.readOnly && !capability.destructive && !capability.needsApproval) {
      return this.allow(
        context,
        capability,
        "mode.build.readOnly",
        "Build mode allows read-only tools",
      );
    }

    if (capability.riskLevel === "critical") {
      return this.ask(
        context,
        capability,
        "mode.build.criticalRisk",
        "Critical risk tools require explicit approval",
      );
    }

    if (capability.riskLevel === "high" && !this.config.autoApproveHighRisk) {
      return this.ask(
        context,
        capability,
        "mode.build.highRisk",
        "High risk tools require explicit approval",
      );
    }

    if (
      capability.sideEffectScope === "session" &&
      capability.riskLevel === "low" &&
      !capability.destructive &&
      !capability.needsApproval
    ) {
      return this.allow(
        context,
        capability,
        "mode.build.sessionState",
        "Build mode allows low-risk session-local state updates",
      );
    }

    if (
      capability.needsApproval ||
      capability.destructive ||
      capability.sideEffectScope !== "none"
    ) {
      return this.ask(
        context,
        capability,
        "mode.build.sideEffect",
        "Tool has side effects and requires approval",
      );
    }

    return this.allow(
      context,
      capability,
      "mode.build.lowRisk",
      "Build mode allows low-risk tool execution",
    );
  }

  /** 托管模式的硬边界：确定性拒绝先于任何 allow 规则。 */
  private checkManagedHardBoundary(
    context: PermissionContext,
    capability: ResolvedPermissionCapability,
  ): PermissionDecisionResult | undefined {
    if (!capability.managedDeny) return undefined;
    return this.deny(
      context,
      capability,
      capability.managedDeny.ruleId,
      capability.managedDeny.reason,
    );
  }

  /**
   * 托管模式：工作区与临时目录内自动，越界/敏感路径单次确认，其余有副作用动作询问。
   * 只读网络工具（WebFetch/WebSearch）默认放行；Plan 闸门已在上游处理。
   */
  private checkManagedMode(
    context: PermissionContext,
    capability: ResolvedPermissionCapability,
  ): PermissionDecisionResult {
    // 读取密钥/凭据类文件需要单次确认：托管模式默认放行只读与 WebFetch，
    // 不拦住读取就会形成「读 .env → 经只读网络工具外传」的链路。
    const sensitiveRead = this.managedSensitiveReadPath(context);
    if (sensitiveRead) {
      return this.managedSingleUseAsk(
        context,
        capability,
        "mode.managed.sensitiveRead",
        `Reading sensitive credentials (${sensitiveRead}) requires approval for this execution only`,
      );
    }

    if (capability.readOnly && !capability.destructive && !capability.requiresUserInteraction) {
      if (
        !capability.needsApproval ||
        context.toolName === "WebFetch" ||
        context.toolName === "WebSearch"
      ) {
        return this.allow(
          context,
          capability,
          "mode.managed.readOnly",
          "Managed mode allows read-only tools and network reads",
        );
      }
    }

    if (
      capability.sideEffectScope === "session" &&
      capability.riskLevel === "low" &&
      !capability.destructive &&
      !capability.needsApproval
    ) {
      return this.allow(
        context,
        capability,
        "mode.managed.sessionState",
        "Managed mode allows low-risk session-local state updates",
      );
    }

    if (
      capability.permissionName === "edit" &&
      capability.sideEffectScope === "workspace" &&
      !capability.destructive
    ) {
      const verdict = this.classifyManagedEditTargets(context);
      if (verdict === "inside") {
        return this.allow(
          context,
          capability,
          "mode.managed.workspaceWrite",
          "Managed mode allows writes inside the workspace or the system temp directory",
        );
      }
      if (verdict === "outside") {
        return this.managedSingleUseAsk(
          context,
          capability,
          "mode.managed.outsideWorkspace",
          "Write target is outside the workspace and the system temp directory; approval is valid for this execution only",
        );
      }
      if (verdict === "sensitive") {
        return this.managedSingleUseAsk(
          context,
          capability,
          "mode.managed.sensitivePath",
          "Write target is a sensitive path; approval is valid for this execution only",
        );
      }
      // 路径无法确定时落到普通询问：不能用「不知道」换取自动放行。
    }

    if (capability.autoApproved) {
      return this.allow(
        context,
        capability,
        "mode.managed.safeCommand",
        "Managed mode auto-approves routine development commands",
      );
    }

    return this.ask(
      context,
      capability,
      "mode.managed.requiresApproval",
      "Managed mode requires approval for this action",
    );
  }

  /** 托管模式的单次确认：与 Guarded 的危险命令一样，不提供「始终允许」。 */
  private managedSingleUseAsk(
    context: PermissionContext,
    capability: ResolvedPermissionCapability,
    ruleId: string,
    reason: string,
  ): PermissionDecisionResult {
    return { ...this.ask(context, capability, ruleId, reason), approvalMode: "user-once" };
  }

  private classifyManagedEditTargets(
    context: PermissionContext,
  ): "inside" | "outside" | "sensitive" | "unknown" {
    const paths = this.managedEditPaths(context);
    const workspaceRoot = context.workspaceRoot;
    const workingDirectory = context.workingDirectory;
    if (!paths || !workspaceRoot || !workingDirectory) return "unknown";

    let sawOutside = false;
    for (const path of paths) {
      const target = isAbsolute(path) ? resolve(path) : resolve(workingDirectory, path);
      const canonical = this.canonicalManagedPath(target);
      if (this.isSensitiveManagedPath(canonical)) return "sensitive";
      if (!this.isInsideManagedWriteFence(canonical, workspaceRoot)) sawOutside = true;
    }
    return sawOutside ? "outside" : "inside";
  }

  /** 只读工具读取敏感文件时返回该路径；目录检索不在此列。 */
  private managedSensitiveReadPath(context: PermissionContext): string | undefined {
    if (!["Read", "Grep", "Glob"].includes(context.toolName)) return undefined;
    const input = context.input;
    if (!input || typeof input !== "object") return undefined;
    const record = input as Record<string, unknown>;
    const rawPath = record.file_path ?? record.path;
    if (typeof rawPath !== "string" || rawPath.length === 0) return undefined;
    const target = isAbsolute(rawPath)
      ? resolve(rawPath)
      : context.workingDirectory
        ? resolve(context.workingDirectory, rawPath)
        : rawPath;
    return this.isSensitiveManagedPath(target) ? rawPath : undefined;
  }

  /** 写工具的落点：Write/Edit 的 file_path；ApplyPatch 的补丁头路径。 */
  private managedEditPaths(context: PermissionContext): string[] | undefined {
    const input = context.input;
    if (!input || typeof input !== "object") return undefined;
    const record = input as Record<string, unknown>;

    if (
      context.toolName === "Write" ||
      context.toolName === "Edit" ||
      context.toolName === "NotebookEdit"
    ) {
      const filePath = record.file_path ?? record.notebook_path;
      return typeof filePath === "string" && filePath.length > 0 ? [filePath] : undefined;
    }

    if (context.toolName === "ApplyPatch") {
      const patchText = record.patch_text;
      if (typeof patchText !== "string") return undefined;
      const paths: string[] = [];
      for (const pattern of [
        /^\*\*\* (?:Update|Add|Delete) File:\s*(.+)$/gm,
        /^\*\*\* Move to:\s*(.+)$/gm,
      ]) {
        for (const match of patchText.matchAll(pattern)) {
          const value = match[1]?.trim();
          if (value) paths.push(value);
        }
      }
      return paths.length > 0 ? paths : undefined;
    }

    const direct = record.file_path ?? record.path;
    return typeof direct === "string" && direct.length > 0 ? [direct] : undefined;
  }

  private isInsideManagedWriteFence(target: string, workspaceRoot: string): boolean {
    const canonicalTarget = this.canonicalManagedPath(target);
    return (
      this.isPathInside(canonicalTarget, this.canonicalManagedPath(resolve(workspaceRoot))) ||
      this.isPathInside(canonicalTarget, this.canonicalManagedPath(resolve(tmpdir())))
    );
  }

  /**
   * 解析符号链接/junction 后再判边界：工作区内的链接指向外部仓库时，
   * 词法路径看起来仍在工作区内（Claude Code #103413 的真实事故）。
   * 目标不存在时归一化父目录再拼回；解析失败回退到词法绝对路径。
   */
  private canonicalManagedPath(target: string): string {
    try {
      return realpathSync.native(target);
    } catch {
      try {
        return join(realpathSync.native(dirname(target)), basename(target));
      } catch {
        return resolve(target);
      }
    }
  }

  private isPathInside(target: string, root: string): boolean {
    const rel = relative(root, target);
    return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
  }

  /** 即使落在工作区内也要单次确认的敏感落点。 */
  private isSensitiveManagedPath(target: string): boolean {
    const segments = target.replaceAll("\\", "/").toLowerCase().split("/").filter(Boolean);
    if (segments.some((segment) => [".git", ".ssh", ".aws", ".gnupg"].includes(segment))) {
      return true;
    }

    const base = segments.at(-1) ?? "";
    // 模板文件不含真实凭据，读取/写入都不该被拦。
    if ([".env.sample", ".env.example", ".env.template", ".env.dist"].includes(base)) {
      return false;
    }
    if (base === ".env" || base.startsWith(".env.")) return true;
    if ([".npmrc", ".netrc", ".pypirc", "credentials"].includes(base)) return true;
    if (/^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/.test(base)) return true;
    if (/\.(pem|key|p12|pfx|keystore|jks)$/.test(base)) return true;

    // 项目级 harness 配置与 hooks 能改变后续执行/权限行为，必须单次确认。
    for (let index = 0; index < segments.length - 1; index += 1) {
      if (segments[index] !== ".zcode") continue;
      const next = segments[index + 1] ?? "";
      if (next === "config.json" || next.startsWith("hook")) return true;
    }
    return false;
  }

  private checkEditMode(
    context: PermissionContext,
    capability: ResolvedPermissionCapability,
  ): PermissionDecisionResult {
    if (capability.permissionName === "edit" && capability.sideEffectScope === "workspace") {
      return this.allow(
        context,
        capability,
        "mode.edit.fileEdit",
        "Edit mode allows file edit tools",
      );
    }

    return this.checkBuildMode(context, capability);
  }

  requiresApproval(context: PermissionContext, toolCapability?: PermissionToolCapability): boolean {
    const decision = this.checkPermission(context, toolCapability);
    return decision.decision === "ask";
  }

  getRiskLevel(toolName: string, toolCapability?: PermissionToolCapability): RiskLevel {
    if (toolCapability?.riskLevel) {
      return toolCapability.riskLevel;
    }

    if (this.isReadOnlyTool(toolName)) {
      return "low";
    }

    if (this.isWriteTool(toolName)) {
      return "medium";
    }

    if (this.isDestructiveTool(toolName)) {
      return "high";
    }

    return "medium";
  }

  private isReadOnlyTool(name: string): boolean {
    return new Set([
      "Read",
      "Glob",
      "Grep",
      "WebSearch",
      "WebFetch",
      "TodoRead",
      "TodoWrite",
      "AskUserQuestion",
      "Agent",
      "Task",
      "Skill",
    ]).has(name);
  }

  private isWriteTool(name: string): boolean {
    return new Set(["Write", "Edit", "ApplyPatch", "Bash"]).has(name);
  }

  private isDestructiveTool(name: string): boolean {
    return new Set(["Bash"]).has(name);
  }

  private resolveCapability(
    context: PermissionContext,
    toolCapability?: PermissionToolCapability,
  ): ResolvedPermissionCapability {
    return {
      allowedInPlanMode: toolCapability?.allowedInPlanMode ?? false,
      alwaysAsk: toolCapability?.permission?.alwaysAsk ?? toolCapability?.alwaysAsk ?? false,
      readOnly: toolCapability?.readOnly ?? this.isReadOnlyTool(context.toolName),
      destructive: toolCapability?.destructive ?? this.isDestructiveTool(context.toolName),
      requiresUserInteraction:
        toolCapability?.requiresUserInteraction ??
        (toolCapability?.permission?.sideEffectScope ?? toolCapability?.sideEffectScope) ===
          "userInteraction",
      sideEffectScope:
        toolCapability?.permission?.sideEffectScope ??
        toolCapability?.sideEffectScope ??
        (this.isReadOnlyTool(context.toolName) ? "none" : "workspace"),
      riskLevel:
        toolCapability?.permission?.riskLevel ??
        this.getRiskLevel(context.toolName, toolCapability),
      needsApproval:
        toolCapability?.permission?.needsApproval ??
        toolCapability?.needsApproval ??
        !this.isReadOnlyTool(context.toolName),
      autoApproved: toolCapability?.autoApproved ?? false,
      managedDeny: toolCapability?.managedDeny,
      permissionCapabilityGroup: toolCapability?.permissionCapabilityGroup,
      permissionName: toolCapability?.permission?.permission,
    };
  }

  private allow(
    context: PermissionContext,
    capability: ResolvedPermissionCapability,
    ruleId: string,
    reason?: string,
  ): PermissionDecisionResult {
    return this.result("allow", context, capability, ruleId, reason);
  }

  private ask(
    context: PermissionContext,
    capability: ResolvedPermissionCapability,
    ruleId: string,
    reason: string,
  ): PermissionDecisionResult {
    return this.result("ask", context, capability, ruleId, reason);
  }

  private deny(
    context: PermissionContext,
    capability: ResolvedPermissionCapability,
    ruleId: string,
    reason: string,
  ): PermissionDecisionResult {
    return this.result("deny", context, capability, ruleId, reason);
  }

  private result(
    decision: PermissionBehavior,
    context: PermissionContext,
    capability: ResolvedPermissionCapability,
    ruleId: string,
    reason?: string,
  ): PermissionDecisionResult {
    return {
      decision,
      allowed: decision === "allow",
      escalated: decision === "ask",
      mode: context.mode,
      reason,
      riskLevel: capability.riskLevel,
      ruleId,
      sideEffectScope: capability.sideEffectScope,
      ...(capability.alwaysAsk ? { alwaysAsk: true } : {}),
    };
  }
}

interface ResolvedPermissionCapability {
  allowedInPlanMode: boolean;
  alwaysAsk: boolean;
  readOnly: boolean;
  destructive: boolean;
  requiresUserInteraction: boolean;
  sideEffectScope: ModelToolSideEffectScope;
  riskLevel: RiskLevel;
  needsApproval: boolean;
  autoApproved: boolean;
  managedDeny?: { ruleId: string; reason: string };
  permissionCapabilityGroup?: PermissionCapabilityGroupType;
  permissionName?: string;
}

// -----------------------------------------------
// Configuration
// -----------------------------------------------

export interface PermissionConfig {
  allowedTools: Set<string>;
  disallowedTools: Set<string>;
  autoApproveHighRisk: boolean;
  allowMediumRiskInAutoMode: boolean;
}

export const defaultPermissionConfig: PermissionConfig = {
  allowedTools: new Set(),
  disallowedTools: new Set(),
  autoApproveHighRisk: false,
  allowMediumRiskInAutoMode: false,
};
