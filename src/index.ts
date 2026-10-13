import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { auditPricing, formatAudit } from "./pricing.js";
import { ActivityTracker, COMPACT_INSTRUCTIONS, exitCode } from "./activity.js";
import {
  PollingTracker,
  pollingTarget,
  pollingSnapshot,
  POLLING_HINT,
} from "./polling.js";
import {
  initialState,
  nudgeLevel,
  parseState,
  STATE_TYPE,
  thresholds,
} from "./nudges.js";

export default function contextCoach(pi: ExtensionAPI): void {
  const warned = new Set<string>();
  const activity = new ActivityTracker();
  const polling = new PollingTracker();
  let pollingEnabled = true;
  let boundaryAt = 0;
  let state = initialState("");
  const modelKey = (ctx: ExtensionContext) =>
    ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "";
  function restore(ctx: ExtensionContext) {
    activity.reset();
    polling.reset();
    pollingEnabled = true;
    boundaryAt = 0;
    if (ctx.hasUI) ctx.ui.setStatus("context-coach", undefined);
    const key = modelKey(ctx);
    state = initialState(key);
    for (const entry of ctx.sessionManager.getBranch()) {
      if (
        entry.type === "custom" &&
        entry.customType === "context-coach-polling" &&
        entry.data &&
        typeof entry.data === "object" &&
        "enabled" in entry.data &&
        typeof entry.data.enabled === "boolean"
      ) {
        pollingEnabled = entry.data.enabled;
      }
      if (entry.type === "custom" && entry.customType === STATE_TYPE) {
        const saved = parseState(entry.data, key);
        if (saved) state = saved;
      }
    }
  }
  const persist = () => pi.appendEntry(STATE_TYPE, { ...state });
  function audit(ctx: ExtensionContext, explicit = false) {
    if (!ctx.hasUI || !ctx.model) return;
    const settings = pi.getSettings();
    const result = auditPricing(ctx.model, settings);
    const key = JSON.stringify([modelKey(ctx), result]);
    if (explicit || (result.risky && !warned.has(key))) {
      ctx.ui.notify(
        formatAudit(ctx.model, settings),
        result.risky ? "warning" : "info",
      );
      warned.add(key);
    }
  }
  function budget(ctx: ExtensionContext) {
    if (!ctx.model) return 0;
    const audit = auditPricing(ctx.model, pi.getSettings());
    return Math.min(
      ctx.model.contextWindow,
      audit.enabled ? audit.limit : ctx.model.contextWindow,
      audit.boundary ?? Infinity,
    );
  }
  function observe(ctx: ExtensionContext) {
    if (!ctx.hasUI || !ctx.model) return;
    const tokens = ctx.getContextUsage()?.tokens;
    const level = nudgeLevel(tokens, budget(ctx), state);
    if (tokens != null)
      ctx.ui.setStatus(
        "context-coach",
        state.dismissed
          ? undefined
          : `Coach: ${Math.round(tokens / 1000)}K context`,
      );
    const candidate = activity.peek();
    const usefulBoundary =
      candidate &&
      tokens != null &&
      tokens >= thresholds(state, budget(ctx)).soft &&
      !state.dismissed &&
      tokens >= state.snoozeUntil &&
      (boundaryAt === 0 || tokens >= boundaryAt + 20000);
    if (usefulBoundary) {
      activity.consume();
      boundaryAt = tokens!;
      state.level = Math.max(state.level, level || 1);
      persist();
      ctx.ui.notify(
        `Context Coach: ${tokens} estimated tokens. ${candidate} Use /context-coach compact for an approved, focused summary; snooze or dismiss to defer.`,
        "info",
      );
      return;
    }
    if (!level) return;
    state.level = level;
    persist();
    ctx.ui.notify(
      level === 2
        ? `Context Coach: ${tokens!.toLocaleString("en-US")} estimated tokens. Consider /compact at a checkpoint, or /new for unrelated work. /context-coach snooze postpones reminders.`
        : "Context Coach: context is growing. Consider compacting at the next task boundary; use /context-coach for options.",
      level === 2 ? "warning" : "info",
    );
  }
  pi.on("session_start", (_event, ctx) => {
    warned.clear();
    restore(ctx);
    audit(ctx);
  });
  pi.on("session_tree", (_event, ctx) => restore(ctx));
  pi.on("model_select", (_event, ctx) => {
    restore(ctx);
    audit(ctx);
  });
  pi.on("tool_call", (event) => {
    activity.start(event.toolCallId);
  });
  pi.on("tool_result", (event) => {
    activity.finish(
      event.toolCallId,
      event.toolName,
      event.input,
      event.isError,
      event.structuredContent,
    );
    const target = pollingTarget(event.toolName, event.input);
    if (!target || !pollingEnabled) return;
    const structured = event.structuredContent;
    const text =
      structured &&
      typeof structured === "object" &&
      "output" in structured &&
      typeof structured.output === "string"
        ? structured.output
        : event.content
            .filter((part) => part.type === "text")
            .map((part) => part.text)
            .join("\n");
    const snapshot =
      event.isError && exitCode(structured) !== 8
        ? undefined
        : pollingSnapshot(target, text);
    if (polling.record(target, snapshot)) {
      pi.sendMessage(
        {
          customType: "context-coach-polling-hint",
          content: POLLING_HINT,
          display: false,
          details: undefined,
        },
        // Pi defers non-triggering messages until tool results are finalized.
        // Unlike deliverAs: "nextTurn", this also reaches the current run's next response.
        { triggerTurn: false },
      );
    }
  });
  pi.on("session_compact", (_event, ctx) => {
    activity.reset();
    polling.reset();
    boundaryAt = 0;
    state = {
      ...initialState(modelKey(ctx)),
      dismissed: state.dismissed,
      soft: state.soft,
      strong: state.strong,
    };
    persist();
    if (ctx.hasUI) ctx.ui.setStatus("context-coach", undefined);
  });
  pi.on("agent_settled", (_event, ctx) => observe(ctx));
  pi.registerCommand("context-coach", {
    description:
      "Context coaching: status, audit, compact, checkpoint, snooze, dismiss, resume, thresholds",
    handler: async (args, ctx) => {
      if (!ctx.hasUI) return;
      const [action = "status", first, second] = args
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      if (action === "audit") {
        audit(ctx, true);
        return;
      }
      if (action === "polling") {
        if (first !== "on" && first !== "off") {
          ctx.ui.notify("Usage: /context-coach polling on|off", "info");
          return;
        }
        pollingEnabled = first === "on";
        polling.reset();
        pi.appendEntry("context-coach-polling", { enabled: pollingEnabled });
        ctx.ui.notify(
          `Context Coach: agent polling coaching ${first}.`,
          "info",
        );
        return;
      }
      if (action === "compact") {
        await ctx.waitForIdle();
        const identity = () =>
          JSON.stringify([
            ctx.sessionManager.getSessionId(),
            modelKey(ctx),
            ctx.sessionManager.getLeafId(),
          ]);
        const snapshot = identity();
        if (
          !(await ctx.ui.confirm(
            "Compact current context?",
            "This makes a model request and replaces older live context with a lossy summary. Original history remains saved.",
          ))
        )
          return;
        await ctx.waitForIdle();
        if (
          identity() !== snapshot ||
          !ctx.isIdle() ||
          ctx.hasPendingMessages()
        ) {
          ctx.ui.notify(
            "Session, model, or history changed, or work is queued. Retry compaction after it settles.",
            "warning",
          );
          return;
        }
        ctx.compact({
          customInstructions: COMPACT_INSTRUCTIONS,
          onComplete: () =>
            ctx.ui.notify("Context Coach: compaction completed.", "info"),
          onError: (error) =>
            ctx.ui.notify(
              `Context Coach: compaction failed: ${error.message}`,
              "error",
            ),
        });
        return;
      }
      if (action === "checkpoint") {
        if (!activity.checkpoint(first ?? "")) {
          ctx.ui.notify(
            "Usage: /context-coach checkpoint investigation|plan|review|done",
            "info",
          );
          return;
        }
        if (ctx.isIdle() && !ctx.hasPendingMessages()) observe(ctx);
        return;
      }
      if (action === "snooze") {
        const tokens = ctx.getContextUsage()?.tokens;
        if (tokens == null) {
          ctx.ui.notify(
            "Context usage unknown; cannot set a token-based snooze.",
            "warning",
          );
          return;
        }
        state.snoozeUntil = tokens + 20000;
        state.level = 0;
      } else if (action === "dismiss") state.dismissed = true;
      else if (action === "resume") {
        state.dismissed = false;
        state.snoozeUntil = 0;
        state.level = 0;
      } else if (action === "thresholds") {
        const soft = Number(first),
          strong = Number(second);
        if (
          !Number.isSafeInteger(soft) ||
          !Number.isSafeInteger(strong) ||
          soft <= 0 ||
          strong <= soft
        ) {
          ctx.ui.notify(
            "Usage: /context-coach thresholds <soft tokens> <strong tokens>; positive integers with soft < strong.",
            "warning",
          );
          return;
        }
        state.soft = soft;
        state.strong = strong;
        state.level = 0;
      } else if (action !== "status") {
        ctx.ui.notify(
          "Usage: /context-coach [status|audit|compact|checkpoint <phase>|snooze|dismiss|resume|thresholds <soft> <strong>|polling on|off]",
          "info",
        );
        return;
      }
      if (action !== "status") persist();
      const limits = thresholds(state, budget(ctx));
      ctx.ui.notify(
        `Context Coach: ${ctx.getContextUsage()?.tokens ?? "unknown"} estimated context tokens. Effective nudges: ${limits.soft}/${limits.strong}. ${state.dismissed ? "Dismissed for this model/session." : `Snoozed until ${state.snoozeUntil} tokens.`} Polling coaching: ${pollingEnabled ? "on" : "off"}. Commands: audit, compact, checkpoint, snooze, dismiss, resume, thresholds, polling.`,
        "info",
      );
    },
  });
}
