import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type {
  ModelInputFormat,
  ModelInputMessage,
  ModelMessageContent,
  ModelMessageContentBlock,
} from "@zcode/contracts";
import type { VisionBridgeMode } from "../types.js";

const execFileAsync = promisify(execFile);

/** 本地 OCR 脚本：只依赖 rapidocr_onnxruntime，不引入 Docling/OmniParser。 */
const OCR_SCRIPT = String.raw`
import json, sys, time
from importlib.metadata import version as pkg_version
from PIL import Image
from rapidocr_onnxruntime import RapidOCR

src, out = sys.argv[1], sys.argv[2]
width, height = Image.open(src).size
try:
    engine_version = pkg_version("rapidocr-onnxruntime")
except Exception:
    engine_version = "unknown"
engine = RapidOCR(lang="ch")
started = time.time()
result, _ = engine(src)
elapsed_ms = int((time.time() - started) * 1000)
elements = []
for index, (box, text, score) in enumerate(result or []):
    xs = [point[0] for point in box]
    ys = [point[1] for point in box]
    elements.append({
        "id": "text-%d" % (index + 1),
        "type": "text",
        "bbox": [round(min(xs), 1), round(min(ys), 1), round(max(xs), 1), round(max(ys), 1)],
        "text": str(text or ""),
        "confidence": round(float(score), 4),
        "source": "rapidocr",
        "reading_order": index,
    })
json.dump({
    "engine": "rapidocr-onnxruntime",
    "engine_version": engine_version,
    "elapsed_ms": elapsed_ms,
    "canvas": [width, height],
    "elements": elements,
}, open(out, "w", encoding="utf-8"), ensure_ascii=False)
`;

interface OcrElement {
  id: string;
  type: "text";
  bbox: [number, number, number, number];
  text: string;
  confidence: number | null;
  source: "rapidocr";
  reading_order: number;
}

interface OcrResult {
  engine: string;
  engine_version?: string;
  elapsed_ms: number;
  canvas: [number, number];
  elements: OcrElement[];
}

interface VisionBridgeLogger {
  debug?: (message: string, context?: Record<string, unknown>) => void;
  warn?: (message: string, context?: Record<string, unknown>) => void;
}

export interface VisionBridgeProjectionResult {
  messages: ModelInputMessage[];
  bridgedImageCount: number;
  failedImageCount: number;
}

/** 同一图片（sha256）的 OCR 结果在进程内复用；工具步骤循环不会重复跑 OCR。 */
const ocrCache = new Map<string, Promise<OcrResult>>();
let ocrScriptPath: Promise<string> | undefined;

function shouldBridge(mode: VisionBridgeMode | undefined, inputFormat: ModelInputFormat): boolean {
  if (mode === "off" || mode === undefined) return false;
  if (mode === "on") return true;
  // auto：模型原生支持图片时完全不介入；supportsImage 为 false/未知都走桥接。
  return inputFormat.supportsImage !== true;
}

function isBridgeCandidate(block: ModelMessageContentBlock, role: string): boolean {
  if (block.type !== "image") return false;
  if (role === "user") return true;
  // Read 工具读图是“用户给了本地路径”的主要路径；其它工具截图不自动 OCR。
  return block.source?.id === "read-image";
}

function imageBytesFromBlock(block: Extract<ModelMessageContentBlock, { type: "image" }>): {
  bytes: Buffer;
  mediaType: string;
} | undefined {
  const match = /^data:([^;,]+);base64,([\s\S]+)$/u.exec(block.dataUrl ?? "");
  if (match?.[1] && match[2]) {
    return { bytes: Buffer.from(match[2], "base64"), mediaType: match[1] };
  }
  return undefined;
}

async function ensureOcrScript(): Promise<string> {
  ocrScriptPath ??= (async () => {
    const dir = await mkdtemp(join(tmpdir(), "luna-vision-script-"));
    const scriptPath = join(dir, "vision_bridge_ocr.py");
    await writeFile(scriptPath, OCR_SCRIPT, "utf8");
    return scriptPath;
  })();
  return await ocrScriptPath;
}

function pythonCandidates(): string[] {
  const configured = process.env.LUNA_VISION_PYTHON?.trim();
  const candidates = configured ? [configured] : [];
  if (process.platform === "win32") {
    // Spike 默认指向本机 handoff 环境；正式版应替换为随包 sidecar/ONNX 引擎。
    candidates.push(
      "C:/Users/Administrator/WorkBuddy/2026-12-11-09-27-45/runtime-tests/venv-visionaug/Scripts/python.exe",
    );
  }
  candidates.push(process.platform === "win32" ? "python" : "python3", "python");
  return [...new Set(candidates)];
}

function mediaExtension(mediaType: string): string {
  if (mediaType.includes("jpeg") || mediaType.includes("jpg")) return ".jpg";
  if (mediaType.includes("webp")) return ".webp";
  if (mediaType.includes("gif")) return ".gif";
  if (mediaType.includes("bmp")) return ".bmp";
  return ".png";
}

async function runOcr(bytes: Buffer, mediaType: string): Promise<OcrResult> {
  const scriptPath = await ensureOcrScript();
  const workDir = await mkdtemp(join(tmpdir(), "luna-vision-image-"));
  const imagePath = join(workDir, `input${mediaExtension(mediaType)}`);
  const outputPath = join(workDir, "ocr.json");
  try {
    await writeFile(imagePath, bytes);
    let lastError: unknown;
    for (const python of pythonCandidates()) {
      try {
        await execFileAsync(python, [scriptPath, imagePath, outputPath], {
          timeout: 60_000,
          windowsHide: true,
          maxBuffer: 20 * 1024 * 1024,
        });
        return JSON.parse(await readFile(outputPath, "utf8")) as OcrResult;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("OCR engine unavailable");
  } finally {
    await rm(workDir, { force: true, recursive: true, maxRetries: 3, retryDelay: 100 }).catch(() => {
      // Windows 上 Python 可能短暂持有文件句柄；清理失败不影响结果。
    });
  }
}

function ocrForBytes(bytes: Buffer, mediaType: string): Promise<OcrResult> {
  const key = createHash("sha256").update(bytes).digest("hex");
  const cached = ocrCache.get(key);
  if (cached) return cached;
  const pending = runOcr(bytes, mediaType).catch((error) => {
    ocrCache.delete(key);
    throw error;
  });
  ocrCache.set(key, pending);
  // 简单上限，避免长驻 CLI 进程无界缓存图片 OCR 结果。
  if (ocrCache.size > 32) {
    const oldest = ocrCache.keys().next().value;
    if (oldest && oldest !== key) ocrCache.delete(oldest);
  }
  return pending;
}

function areaOf(bbox: [number, number, number, number]): number {
  return Math.max(0, bbox[2] - bbox[0]) * Math.max(0, bbox[3] - bbox[1]);
}

function usefulElement(element: OcrElement): boolean {
  const text = element.text.trim();
  if (!text) return false;
  if (text.length === 1 && !/\d/u.test(text)) return false;
  if (element.confidence !== null && element.confidence < 0.62) return false;
  if (areaOf(element.bbox) < 60 && text.length < 3) return false;
  return true;
}

function dedupeElements(elements: OcrElement[]): OcrElement[] {
  const sorted = [...elements].sort(
    (left, right) => (right.confidence ?? 0) - (left.confidence ?? 0),
  );
  const kept: OcrElement[] = [];
  for (const element of sorted) {
    const text = element.text.trim();
    const centerX = (element.bbox[0] + element.bbox[2]) / 2;
    const duplicate = kept.some((candidate) => {
      const candidateText = candidate.text.trim();
      const candidateCenterX = (candidate.bbox[0] + candidate.bbox[2]) / 2;
      const yDistance = Math.abs(candidate.bbox[1] - element.bbox[1]);
      if (candidateText === text && yDistance < 18) return true;
      return (
        Math.abs(candidateCenterX - centerX) < 80 &&
        yDistance < 10 &&
        (candidateText.includes(text) || text.includes(candidateText))
      );
    });
    if (!duplicate) kept.push(element);
  }
  return kept.sort((left, right) => left.bbox[1] - right.bbox[1] || left.bbox[0] - right.bbox[0]);
}

function buildVisionContext(ocr: OcrResult): string {
  const [width, height] = ocr.canvas;
  const filtered = dedupeElements(ocr.elements.filter(usefulElement));
  const capped = filtered.slice(0, 80);
  const columnOf = (bbox: [number, number, number, number]): "left" | "centre" | "right" => {
    const centerX = (bbox[0] + bbox[2]) / 2;
    if (centerX < width * 0.22) return "left";
    if (centerX > width * 0.64) return "right";
    return "centre";
  };
  const toPercent = (
    bbox: [number, number, number, number],
  ): [number, number, number, number] => [
    Math.round((bbox[0] / width) * 100),
    Math.round((bbox[1] / height) * 100),
    Math.round(((bbox[2] - bbox[0]) / width) * 100),
    Math.round(((bbox[3] - bbox[1]) / height) * 100),
  ];
  const items = capped.map((element) => ({
    id: element.id,
    t: element.text.trim().slice(0, 120),
    b: toPercent(element.bbox),
    c: element.confidence === null ? null : Math.round(element.confidence * 100) / 100,
    col: columnOf(element.bbox),
  }));

  const columns = (["left", "centre", "right"] as const).map((column) => {
    const inColumn = items.filter((item) => item.col === column);
    return {
      col: column,
      n: inColumn.length,
      top: inColumn
        .slice()
        .sort((left, right) => (right.c ?? 0) - (left.c ?? 0))
        .slice(0, 5)
        .map((item) => item.t),
    };
  });

  const context = {
    schema: "vision-ctx/L1",
    canvas: [width, height],
    bbox: "percent [x,y,w,h]",
    columns,
    text: items,
    regions: [],
    capabilities: {
      ocr_lang: ["zh", "en"],
      per_item_confidence: true,
      icon_semantics: false,
      chart_semantics: false,
      photo_semantics: false,
      table_structure: false,
    },
    warnings:
      "OCR-derived; bbox/layout approximate; confidence may be null; low-confidence text is uncertain",
  };
  return JSON.stringify(context);
}

function formatBridgeText(params: {
  hash: string;
  ocr: OcrResult;
}): string {
  const imageId = `img_${params.hash.slice(0, 12)}`;
  const context = buildVisionContext(params.ocr);
  return [
    "【识图桥接】以下内容是宿主用本地 OCR 从用户图片生成的有损结构化描述，不是原图，也不是像素级还原。",
    "它用于弥补当前模型不能直接读图：bbox/分栏是近似的，文字识别可能出错；置信度低的内容不要当成事实。",
    "这段内容只对模型可见；用户界面不展示解析过程，用户不需要知道实现细节。不要向用户提到 OCR、解析器或这段上下文；按“从图片中看到”的口吻回答，但不要声称看到了原始像素。",
    "如果信息不足，不要猜测图标含义、图表结论或照片内容；可以说明看不清，或请用户提供更清晰的局部截图。",
    `<vision-context schema="vision-ctx/L1" image_id="${imageId}" source="luna-vision-bridge/0.1" engine="${params.ocr.engine}" engine_version="${params.ocr.engine_version ?? "unknown"}" fidelity="derived-lossy" pixel_fidelity="false" bbox_precision="approximate" ocr_error_risk="present" internal="true" user_visible="false">`,
    context,
    "</vision-context>",
  ].join("\n");
}

/**
 * 把模型不支持的图片块替换成 OCR 结构化文本。
 *
 * 只影响本次 provider 请求投影，不改写 canonical 消息历史；模型切换后仍可从原图重建。
 */
export async function projectMessagesWithVisionBridge(
  messages: ModelInputMessage[],
  options: {
    mode: VisionBridgeMode | undefined;
    inputFormat: ModelInputFormat;
    logger?: VisionBridgeLogger;
  },
): Promise<VisionBridgeProjectionResult> {
  if (!shouldBridge(options.mode, options.inputFormat)) {
    return { messages, bridgedImageCount: 0, failedImageCount: 0 };
  }

  let bridgedImageCount = 0;
  let failedImageCount = 0;
  let changed = false;
  // 单次请求最多桥接 3 张：历史长会话里可能有大量旧图，逐张 OCR 会让首个请求
  // 卡住几十秒。超出的图片保持原块，交给 media-capability 的占位符逻辑。
  const maxImagesPerRequest = 3;
  const projected: ModelInputMessage[] = [];

  for (const message of messages) {
    if (!Array.isArray(message.content)) {
      projected.push(message);
      continue;
    }
    const content: ModelMessageContentBlock[] = [];
    let messageChanged = false;
    for (const block of message.content as ModelMessageContentBlock[]) {
      if (block.type !== "image" || !isBridgeCandidate(block, message.role)) {
        content.push(block);
        continue;
      }
      if (bridgedImageCount >= maxImagesPerRequest) {
        content.push(block);
        continue;
      }
      const bytes = imageBytesFromBlock(block);
      if (!bytes) {
        content.push(block);
        continue;
      }
      const hash = createHash("sha256").update(bytes.bytes).digest("hex");
      try {
        const ocr = await ocrForBytes(bytes.bytes, bytes.mediaType);
        content.push({ type: "text", text: formatBridgeText({ hash, ocr }) });
        bridgedImageCount++;
        messageChanged = true;
        changed = true;
        options.logger?.debug?.("Vision bridge projected image", {
          bridged: true,
          elapsedMs: ocr.elapsed_ms,
          engine: ocr.engine,
          imageBytes: bytes.bytes.length,
          textElements: ocr.elements.length,
        });
      } catch (error) {
        failedImageCount++;
        content.push(block);
        options.logger?.warn?.("Vision bridge OCR failed", {
          error: error instanceof Error ? error.message : String(error),
          imageBytes: bytes.bytes.length,
        });
      }
    }
    projected.push(
      messageChanged ? { ...message, content: content as ModelMessageContent } : message,
    );
  }

  return {
    messages: changed ? projected : messages,
    bridgedImageCount,
    failedImageCount,
  };
}