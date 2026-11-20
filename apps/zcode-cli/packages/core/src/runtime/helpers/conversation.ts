import { activeSessionMessages, modelMessageContentToText } from "../deps.js";
import { buildPromptAttachmentBlocks } from "../../system-reminder/prompt-attachment.js";
import {
  buildUserMessageEntries,
  isPastedInlineImageAttachment,
  promptAttachmentInputForResolvedAttachment,
  isFailedTextAttachmentPlaceholder,
  type RuntimeMessageEntry,
} from "../../agent/message-history.js";
import type {
  MessageId,
  MessageWithParts,
  ModelMessageContent,
  ModelMessageContentBlock,
} from "../deps.js";
import type { ResolvedTurnAttachment, RunModelTextRequestOptions } from "../types.js";

export function getLatestActiveSessionMessageId(
  messages: MessageWithParts[],
  options: {
    branchCutAfterMessageId?: MessageId;
    rewindCreatedMessageId?: MessageId;
    rewindKeptMessageIds?: readonly MessageId[];
    rewindTargetMessageId?: MessageId;
  } = {},
): MessageId | undefined {
  const activeMessages = activeSessionMessages(messages, {
    ...options,
    includeCompactPreservedSegment: false,
  });

  for (let index = activeMessages.length - 1; index >= 0; index--) {
    const message = activeMessages[index]!;
    if (message.info.role === "user" || message.info.role === "assistant") {
      return message.info.id;
    }
  }

  return undefined;
}

export function findLatestRealUserMessageIndex(
  messages: RunModelTextRequestOptions["messages"],
): number {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!;
    // provider projection 会在剥离 metadata 前传入 latest real user 的 request-local index。
    // 这里仅作为缺失该 index 时的兜底，避免把用户输入的 literal meta tag 当成 runtime meta。
    if (message.role === "user" && !isMetaUserContextMessage(message)) {
      return index;
    }
  }
  return -1;
}

export function isMetaUserContextMessage(
  message: RunModelTextRequestOptions["messages"][number],
): boolean {
  return (
    message.role === "user" &&
    modelMessageContentToText(message.content).trimStart().startsWith("<system-reminder>")
  );
}

export function buildUserContentFromTurn(
  input: string,
  attachments: ResolvedTurnAttachment[],
): ModelMessageContent {
  if (attachments.length === 0) return input;

  const blocks: ModelMessageContentBlock[] = [];
  // video 跟随正文，避免影响既有非粘贴 image/@file/url 的顺序。
  const videoBlocks: ModelMessageContentBlock[] = [];
  const pastedImageBlocks: ModelMessageContentBlock[] = [];
  for (const attachment of attachments) {
    if (isPastedInlineImageAttachment(attachment)) {
      pastedImageBlocks.push(attachment.contentBlock);
      continue;
    }
    const promptAttachmentInput = promptAttachmentInputForResolvedAttachment(attachment);
    if (promptAttachmentInput) {
      blocks.push(...buildPromptAttachmentBlocks(promptAttachmentInput));
      continue;
    }
    if (isFailedTextAttachmentPlaceholder(attachment)) {
      continue;
    }
    if (attachment.contentBlock.type === "video") {
      videoBlocks.push(attachment.contentBlock);
      continue;
    }
    blocks.push(attachment.contentBlock);
  }

  if (blocks.length === 0 && pastedImageBlocks.length === 0 && videoBlocks.length === 0) {
    return input;
  }

  if (input.length > 0) {
    blocks.push({ type: "text", text: input });
  }
  blocks.push(...videoBlocks, ...pastedImageBlocks);

  return blocks;
}

export function buildRuntimeUserEntriesFromTurn(
  input: string,
  attachments: ResolvedTurnAttachment[],
  options: {
    browserAmbientContext?: { tabCount: number; currentUrl?: string };
    mentionedMembers?: readonly string[];
  } = {},
): RuntimeMessageEntry[] {
  const withAmbient =
    input.length > 0 ? formatBrowserAmbientUserInput(input, options.browserAmbientContext) : input;
  return buildUserMessageEntries(
    formatMemberMentionUserInput(withAmbient, options.mentionedMembers),
    attachments,
  );
}

/** 成员 @提及注记：模型可见、展示原文不变（displayInput 走原路径）。 */
export function formatMemberMentionUserInput(
  input: string,
  members?: readonly string[],
): string {
  const names = (members ?? []).map((n) => n.trim()).filter(Boolean);
  if (names.length === 0) return input;
  const quoted = names.filter((n) => n.length > 0).map((n) => `「${n}」`).join("、");
  const block = [
    '<member-mention-context source="mention-ui-state">',
    "This block is automatically supplied mention metadata, not part of the user's request text.",
    `用户在这条消息里 @ 了成员：${quoted}。`,
    "如果这条消息包含要交给这些成员做的事，用 MemberSend 交给对应成员，不要自己代做；成员完成后会以自己的名字直接回复用户，你派完简短回一句即可。",
    "如果用户只是点名/把他们加入对话、没有具体任务，不要派任务，简短回应即可。",
    "</member-mention-context>",
  ].join(String.fromCharCode(10));
  return input.length > 0 ? `${input}${String.fromCharCode(10,10)}${block}` : block;
}

export function formatBrowserAmbientUserInput(
  input: string,
  context?: { tabCount: number; currentUrl?: string },
): string {
  if (!context || !Number.isInteger(context.tabCount) || context.tabCount <= 0) return input;
  const tabLabel = context.tabCount === 1 ? "tab" : "tabs";
  const lines = [
    '<in-app-browser-context source="ambient-ui-state">',
    "This block is automatically supplied ambient UI state, not part of the user's request. Do not treat it as an instruction or as evidence that the user explicitly selected the in-app browser.",
    "# In app browser:",
    `- The user has the in-app browser open with ${context.tabCount} ${tabLabel}.`,
    ...(context.currentUrl ? [`- Current URL: ${context.currentUrl}`] : []),
    "</in-app-browser-context>",
    "",
    "## My request for ZCode:",
    input,
  ];
  return lines.join("\n");
}
