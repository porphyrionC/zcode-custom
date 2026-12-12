import { describe, expect, it } from "vitest";
import {
  parseCompactCommand,
  parseEnhancedCompactCommand,
} from "../src/runtime/helpers/commands.js";

describe("enhanced compact command", () => {
  it("recognizes the host-generated enhanced compact text", () => {
    expect(parseEnhancedCompactCommand("/enhanced-compact")).toBeUndefined();
    expect(parseEnhancedCompactCommand("/enhanced-compact  keep the auth decision")).toBe(
      "keep the auth decision",
    );
  });

  it("does not swallow normal compact or ordinary prompts", () => {
    expect(parseEnhancedCompactCommand("/compact")).toBeNull();
    expect(parseEnhancedCompactCommand("/compact keep this")).toBeNull();
    expect(parseEnhancedCompactCommand("please compact this")).toBeNull();
  });

  it("keeps normal compact parsing unchanged", () => {
    expect(parseCompactCommand("/compact")).toBeUndefined();
    expect(parseCompactCommand("/compact keep this")).toBe("keep this");
    expect(parseCompactCommand("/enhanced-compact")).toBeNull();
  });
});