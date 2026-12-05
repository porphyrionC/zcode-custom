import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RootStartupLoading, ZCodeStartupLogoBadge } from "@/root/RootStartupLoading.js";

describe("RootStartupLoading", () => {
  it("引导使用新的 Luna Code 图标且静态模式不渲染呼吸动画", () => {
    const html = renderToStaticMarkup(createElement(ZCodeStartupLogoBadge, { animated: false }));
    expect(html).toContain("<img");
    expect(html).toContain("luna-code-icon");
    expect(html).toContain('alt="Luna Code"');
    expect(html).not.toContain("animate-pulse");
  });
  it("启动阻塞态使用整个图标的呼吸效果而不是可见 loading 文案", () => {
    const html = renderToStaticMarkup(createElement(RootStartupLoading, { label: "加载中..." }));

    expect(html).toContain('data-testid="root-startup-loading"');
    expect(html).toContain('aria-label="加载中..."');
    expect(html).toContain("<img");
    expect(html).toContain("luna-code-icon");
    expect(html).toContain("animate-pulse");
    expect(html).toContain("bg-background");
    expect(html).not.toContain(">加载中...<");
  });
});
