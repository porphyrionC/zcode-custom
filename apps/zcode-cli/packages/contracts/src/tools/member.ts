// ============================================================
// Member Tools - 主会话的成员协作（3a）
// ============================================================
// 成员 = 主会话按需创建的持久 member_child 子会话；模型经 Member* 工具跨会话编排，
// 编排实现在协议 server（MemberPort 注入），contracts 只承载 schema。

import { z } from "zod";
import { toToolJsonSchema } from "./json-schema.js";

export const MemberCreateInputSchema = z.object({
  memberName: z
    .string()
    .min(1)
    .describe("成员名，按职责起，2~6 个字，如「前端」「后端」「部署」。同一会话内不能重名。"),
  duty: z.string().min(1).describe("一句话职责，如「负责前端，React + Vite」。"),
  pickFolder: z
    .boolean()
    .optional()
    .describe("不知道它负责的文件夹在哪时设为 true：系统会在对话里请用户点选文件夹。"),
});
export const MemberCreateInputJsonSchema = toToolJsonSchema(MemberCreateInputSchema);
export const MemberCreateOutputSchema = z.object({
  memberSessionId: z.string(),
  memberName: z.string(),
  duty: z.string(),
  restored: z.boolean(),
});
export const MemberCreateOutputJsonSchema = toToolJsonSchema(MemberCreateOutputSchema);

export const MemberSendInputSchema = z.object({
  memberSessionId: z.string().min(1).describe("成员会话 id（MemberCreate 或 MemberStatus 返回）。"),
  task: z.string().min(1).describe("任务标题，10 个字左右，会显示在界面上。"),
  message: z
    .string()
    .min(1)
    .describe(
      "任务说明：要做什么、范围、已知事实（原样附上报错/需求单）、约束和完成标准。成员只看得到这段，写完整。",
    ),
  reportToMe: z
    .boolean()
    .optional()
    .describe("完成后是否唤醒你处理结果（默认 false：成员以自己的名字直接回复用户）。"),
});
export const MemberSendInputJsonSchema = toToolJsonSchema(MemberSendInputSchema);
export const MemberSendOutputSchema = z.object({ accepted: z.boolean() });
export const MemberSendOutputJsonSchema = toToolJsonSchema(MemberSendOutputSchema);

export const MemberStopInputSchema = z.object({
  memberSessionId: z.string().min(1).describe("成员会话 id。"),
});
export const MemberStopInputJsonSchema = toToolJsonSchema(MemberStopInputSchema);
export const MemberStopOutputSchema = z.object({ stopped: z.boolean() });
export const MemberStopOutputJsonSchema = toToolJsonSchema(MemberStopOutputSchema);

export const MemberStatusInputSchema = z.object({}).strict();
export const MemberStatusInputJsonSchema = toToolJsonSchema(MemberStatusInputSchema);
export const MemberStatusOutputSchema = z.object({
  members: z.array(
    z.object({
      memberSessionId: z.string(),
      memberName: z.string(),
      duty: z.string(),
      removed: z.boolean(),
      running: z.boolean(),
      lastConclusion: z.string().optional(),
    }),
  ),
});
export const MemberStatusOutputJsonSchema = toToolJsonSchema(MemberStatusOutputSchema);
