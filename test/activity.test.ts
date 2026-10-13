import { describe, expect, it, vi } from "vitest";
import { ActivityTracker, category } from "../src/activity.js";
import { harness } from "./helpers.js";

describe("task boundary detection", () => {
  it("does not parse compound shell commands or unknown tools", () => {
    expect(category("bash", { command: "npm test || true" })).toBe("other");
    expect(category("bash", { command: "echo ok; npm test" })).toBe("other");
    expect(category("mcp__tests", {})).toBe("other");
    expect(category("bash", { command: "npm run typecheck" })).toBe("verify");
  });
  it("requires edits and structured successful verification", () => {
    const t = new ActivityTracker();
    t.finish("v", "bash", { command: "npm test" }, false, { exit_code: 0 });
    expect(t.peek()).toBeUndefined();
    t.finish("e", "edit", {}, false, undefined);
    t.finish("v", "bash", { command: "npm test" }, false, undefined);
    expect(t.peek()).toBeUndefined();
    t.finish("v", "bash", { command: "npm test" }, false, { exit_code: 0 });
    expect(t.peek()).toContain("does not prove task completion");
  });
  it("suppresses unresolved failures and in-flight siblings", () => {
    const t = new ActivityTracker();
    t.finish("e", "edit", {}, false, undefined);
    t.finish("v", "bash", { command: "npm test" }, true, { exit_code: 1 });
    t.finish("v", "bash", { command: "npm run typecheck" }, false, {
      exit_code: 0,
    });
    expect(t.peek()).toBeUndefined();
    t.start("sibling");
    t.finish("v", "bash", { command: "npm test" }, false, { exit_code: 0 });
    expect(t.peek()).toBeUndefined();
    t.finish("sibling", "read", {}, false, undefined);
    expect(t.consume()).toBeDefined();
    t.finish("v", "bash", { command: "npm test" }, false, { exit_code: 0 });
    expect(t.peek()).toBeUndefined();
  });
  it("invalidates verification after a new edit", () => {
    const t = new ActivityTracker();
    t.finish("e", "edit", {}, false, undefined);
    t.finish("v", "bash", { command: "npm test" }, false, { exit_code: 0 });
    t.finish("e", "write", {}, false, undefined);
    expect(t.peek()).toBeUndefined();
  });
  it("explicit completion suggests fresh context without switching sessions", () => {
    const t = new ActivityTracker();
    expect(t.checkpoint("done")).toBe(true);
    expect(t.peek()).toContain("/new");
    expect(t.checkpoint("unknown")).toBe(false);
  });
});

describe("approved compaction action", () => {
  it("does nothing when confirmation is declined", async () => {
    const h = harness();
    h.ctx.ui.confirm = vi.fn(async () => false);
    await h.command.handler("compact", h.ctx);
    expect(h.ctx.compact).not.toHaveBeenCalled();
  });
  it("compacts with focused instructions after approval", async () => {
    const h = harness();
    h.ctx.ui.confirm = vi.fn(async () => true);
    await h.command.handler("compact", h.ctx);
    expect(h.ctx.waitForIdle).toHaveBeenCalledTimes(2);
    expect(h.ctx.compact).toHaveBeenCalledWith(
      expect.objectContaining({
        customInstructions: expect.stringContaining("unrun checks"),
      }),
    );
  });
  it("rejects stale history or pending work after confirmation", async () => {
    const h = harness();
    h.ctx.ui.confirm = vi.fn(async () => {
      h.ctx.sessionManager.getLeafId = () => "new-leaf";
      return true;
    });
    await h.command.handler("compact", h.ctx);
    expect(h.ctx.compact).not.toHaveBeenCalled();
    h.ctx.hasPendingMessages = () => true;
    await h.command.handler("compact", h.ctx);
    expect(h.ctx.compact).not.toHaveBeenCalled();
  });
  it("offers a boundary nudge but never auto-compacts", async () => {
    const h = harness();
    h.ctx.getContextUsage = () => ({
      tokens: 130000,
      contextWindow: 272000,
      percent: 48,
    });
    await h.command.handler("checkpoint review", h.ctx);
    expect(h.ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("ready for review"),
      "info",
    );
    expect(h.ctx.compact).not.toHaveBeenCalled();
  });
});
