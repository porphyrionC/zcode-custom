import { z } from "zod";

/**
 * 图片视觉桥接模式（additive）。
 *
 * - auto：仅当当前模型不支持图片输入时，用本地 OCR 把图片转成结构化文本；
 * - on：强制桥接，即使模型原生支持图片；
 * - off：永不桥接，保持原有“媒体不支持则占位”的行为。
 *
 * 缺省不写入协议时按 off 处理，保证旧发送端/旧 CLI 行为不变。
 */
export const visionBridgeModeSchema = z.enum(["auto", "on", "off"]);
export type VisionBridgeMode = z.infer<typeof visionBridgeModeSchema>;