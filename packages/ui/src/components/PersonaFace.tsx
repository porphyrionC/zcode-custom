/**
 * 角色头像渲染（移植自 Deva 的 Humation 封装，裁剪版）。
 *
 * 视觉与 Deva 一致：内置角色带 `avatar` spec（JSON：selections/colors/background），
 * 由 @humation 引擎确定性绘制；无 spec 的角色/成员按 seed 生成（部件由引擎选，配色由
 * seededPalette 按同一 seed 挑）——同一 seed 恒得同一张脸。
 *
 * 裁剪说明：只保留圆形底板（Deva 对既有角色与成员即圆形）、不做 15 形状系统、
 * 不做上传图裁切与「生成中星芒」动画（Luna Code 侧暂无头像编辑器）。
 */
import { Component, useId, useMemo, type ReactNode } from "react";
import { humation1 } from "@humation/assets-humation-1";
import { createAvatar } from "@humation/core";
import { hashSeed } from "@/lib/avatarShape.js";
import { cn } from "@/components/lib/utils.js";

/** 头像自定义规格：序列化为 JSON 存进 persona 的 avatar 字段；空对象 → 回落 seed 生成。 */
export interface AvatarSpec {
  selections?: Record<string, string>;
  colors?: Record<string, string>;
  background?: string;
}

/* ── 精选配色池（与 Deva 同一份，勿随手改顺序：会改变既有头像的取色） ── */
const HAIR_TONES = ["1c1c1c", "3b2a1a", "6b4226", "a55c2b", "d8b26a", "b0b0b0", "7c4dff", "e6567a"];
const SKIN_TONES = ["ffe0bd", "ffd9c0", "f8dcb4", "f1c27d", "e8c19a", "dcab7e"];
const CLOTHES_TONES = ["ffffff", "2d2d2d", "4f8cff", "46c26a", "ff8c42", "ff5d8f", "7c7cf0", "ffd23f"];
const BG_TONES = [
  "8a38f5",
  "1f3a8a",
  "0d8ce9",
  "0987a0",
  "198e51",
  "3ad9c7",
  "2ec4a0",
  "3fb950",
  "3aa0ff",
  "5c7cfa",
  "9b7bf0",
  "e05cd0",
  "f06292",
  "f2665e",
  "ff8a3d",
  "f5b82e",
  "a8d8ff",
  "b5ead7",
  "cdb4ff",
  "ffb7c5",
  "ffdac1",
  "fff1a8",
];

/** 由 seed 确定性取一组配色（发/肤/衣/背景），同一 seed 恒得同一组。 */
export function seededPalette(seed: string): { colors: Record<string, string>; background: string } {
  let s = hashSeed(seed) || 1; // xorshift32 不能从 0 起步
  const next = (n: number): number => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s % n;
  };
  return {
    colors: {
      hair: HAIR_TONES[next(HAIR_TONES.length)] ?? "1c1c1c",
      skin: SKIN_TONES[next(SKIN_TONES.length)] ?? "ffd9c0",
      clothes: CLOTHES_TONES[next(CLOTHES_TONES.length)] ?? "ffffff",
    },
    background: BG_TONES[next(BG_TONES.length)] ?? "3ad9c7",
  };
}

const hex = (v: string): string => (/^[0-9a-fA-F]{6}$/.test(v.trim()) ? `#${v.trim()}` : v.trim());

/** 解析存储字符串 → AvatarSpec；空 / 非 JSON → null（回落 seed 生成）。 */
export function parseAvatarSpec(raw: string | null | undefined): AvatarSpec | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as AvatarSpec | null;
    if (!parsed || typeof parsed !== "object") return null;
    const out: AvatarSpec = {};
    if (parsed.selections && typeof parsed.selections === "object") {
      const selections: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed.selections)) {
        if (typeof v === "string" && v) selections[k] = v;
      }
      if (Object.keys(selections).length) out.selections = selections;
    }
    if (parsed.colors && typeof parsed.colors === "object") {
      const colors: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed.colors)) {
        if (typeof v === "string" && v) colors[k] = v;
      }
      if (Object.keys(colors).length) out.colors = colors;
    }
    if (typeof parsed.background === "string" && parsed.background) out.background = parsed.background;
    return out;
  } catch {
    return null;
  }
}

type Box = { x: number; y: number; s: number };
type HumationParts = { crop: Box; body: string; head: string };
const partsCache = new Map<string, HumationParts>();

/** 引擎分层内容 → 身体（下装 + 上衣）与头部（头 + 配件 + 眼镜）两段；同输入全应用共用一份。 */
function humationParts(seed: string, selections: Record<string, string> | undefined): HumationParts {
  const key = JSON.stringify([seed, selections ?? null]);
  const hit = partsCache.get(key);
  if (hit) return hit;
  const data = createAvatar(humation1, {
    seed,
    ...(selections ? { selections } : {}),
    background: "transparent",
  }).toRenderData();
  let body = "";
  let head = "";
  const re = /<g data-hm-layer-slot="([^"]+)"[\s\S]*?<\/g>(?=<g data-hm-layer-slot|$)/g;
  let matched = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(data.content))) {
    matched += m[0].length;
    if (m[1] === "bottom" || m[1] === "body") body += m[0];
    else head += m[0];
  }
  if (matched !== data.content.length) {
    body = data.content;
    head = "";
  }
  const parts = {
    crop: { x: data.viewBox.x, y: data.viewBox.y, s: data.viewBox.width },
    body,
    head,
  };
  if (partsCache.size > 300) partsCache.clear();
  partsCache.set(key, parts);
  return parts;
}

/** 「探出」构图（头部越过圆上沿）：与 Deva 的 POP_BOX 同值。 */
const POP_BOX: Box = { x: 4, y: 12, s: 72 };

export interface PersonaFaceProps {
  /** 确定性种子：角色用 persona.id，成员用成员会话 id。 */
  seed: string;
  /** persona.avatar 原文（JSON）或已解析的 spec；空 → seed 生成。 */
  spec?: string | AvatarSpec | null;
  /** 像素尺寸（方形）。 */
  size?: number;
  title?: string;
  className?: string;
  /** 框内构图：整枚按圆裁切、不探出（≤20px 的小尺寸用）。 */
  compact?: boolean;
}

/**
 * 角色头像唯一渲染入口。铺满父容器（size 缺省 '100%'）。
 * 父容器不要再做圆形裁剪——形状在 SVG 内处理，外层一裁会切掉越出上沿的头部。
 */
export function PersonaFace({
  seed,
  spec,
  size,
  title,
  className,
  compact = false,
}: PersonaFaceProps): React.JSX.Element {
  const resolvedSpec = useMemo(
    () => (typeof spec === "string" ? parseAvatarSpec(spec) : (spec ?? null)),
    [spec],
  );
  const key = JSON.stringify([seed, resolvedSpec ?? null, compact, size ?? null]);
  return (
    <FaceBoundary key={key}>
      <FaceSvg
        seed={seed}
        spec={resolvedSpec}
        size={size}
        title={title}
        className={className}
        compact={compact}
      />
    </FaceBoundary>
  );
}

function FaceSvg({
  seed,
  spec,
  size,
  title,
  className,
  compact,
}: PersonaFaceProps & { spec: AvatarSpec | null; compact: boolean }): React.JSX.Element {
  const rid = useId();
  const id = `hm${rid.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const palette = seededPalette(seed);
  const colors = { ...palette.colors, ...(spec?.colors ?? {}) };
  const bg = hex(spec?.background || palette.background);
  const parts = humationParts(seed, spec?.selections);
  const box = compact ? parts.crop : parts.head ? POP_BOX : parts.crop;
  const cx = box.x + box.s / 2;
  const cy = box.y + box.s / 2;
  const r = box.s / 2;
  const style = Object.fromEntries(
    Object.entries(colors).map(([k, v]) => [`--hm-${k}`, hex(v)]),
  ) as React.CSSProperties;
  const pop = !compact && Boolean(parts.head);
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      className={cn("block", className)}
      viewBox={`${box.x} ${box.y} ${box.s} ${box.s}`}
      width={size ?? "100%"}
      height={size ?? "100%"}
      overflow="visible"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      style={style}
    >
      {title ? <title>{title}</title> : null}
      <defs>
        <clipPath id={`${id}s`}>
          <circle cx={cx} cy={cy} r={r} />
        </clipPath>
        {pop ? (
          <clipPath id={`${id}h`}>
            <circle cx={cx} cy={cy} r={r} />
            <rect x={box.x - 60} y={box.y - 80} width={box.s + 120} height={80 + box.s / 2} />
          </clipPath>
        ) : null}
      </defs>
      <circle cx={cx} cy={cy} r={r} fill={bg === "transparent" ? "none" : bg} />
      <g clipPath={`url(#${id}s)`} dangerouslySetInnerHTML={{ __html: parts.body }} />
      {parts.head ? (
        <g
          clipPath={`url(#${id}${pop ? "h" : "s"})`}
          dangerouslySetInnerHTML={{ __html: parts.head }}
        />
      ) : null}
    </svg>
  );
}

/** 渲染兜底：引擎在渲染期抛错时只让这一枚头像留空，不让异常冒到根上卸白屏。 */
class FaceBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}