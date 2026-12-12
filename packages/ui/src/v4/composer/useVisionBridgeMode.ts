import { useCallback, useState } from "react";
import type { VisionBridgeMode } from "@zcode/shared/zcode-protocol-v4";

const STORAGE_KEY = "luna.visionBridgeMode";

function readStoredMode(): VisionBridgeMode {
  if (typeof window === "undefined") return "auto";
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === "on" || value === "off" || value === "auto" ? value : "auto";
  } catch {
    return "auto";
  }
}

/**
 * Composer 级别的图片桥接开关。
 *
 * 这是“下一次 Submission”的偏好，不写 Session 配置：用户切换模型后仍按 auto 判断，
 * 不会把上一次强制 on 的状态带到多模态模型上。
 */
export function useVisionBridgeMode(): {
  mode: VisionBridgeMode;
  setMode: (mode: VisionBridgeMode) => void;
} {
  const [mode, setModeState] = useState<VisionBridgeMode>(readStoredMode);

  const setMode = useCallback((next: VisionBridgeMode) => {
    setModeState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // localStorage 不可用时只保留内存态；不影响本次发送。
    }
  }, []);

  return { mode, setMode };
}