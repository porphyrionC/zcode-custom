import { describe, expect, it } from "vitest";
import { createSessionId } from "@zcode/contracts";
import { AgentRuntime } from "../src/runtime.js";
import { createToolRegistry } from "../src/tool/registry.js";
import { createTestSessionEventStore } from "./test-event-store.js";

describe("AgentRuntime session persona", () => {
  it("exposes the bound persona so cold resume can restore header identity", () => {
    const runtime = new AgentRuntime(
      createSessionId("persona-getter"),
      { personaId: "openhands-engineer" },
      { eventStore: createTestSessionEventStore(), toolRegistry: createToolRegistry() },
    );

    // 只声明在 AgentRuntime 接口上但漏绑原型时，app.getSessionPersonaId?.() 会静默丢失
    // 冷恢复的 personaId，头部徽标回落「默认」而侧栏仍按持久会话显示角色。
    expect(runtime.getSessionPersonaId()).toBe("openhands-engineer");
  });
});
