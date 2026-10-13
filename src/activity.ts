export type Category = "edit" | "verify" | "commit" | "other";

/** Deliberately not a shell parser: compound commands remain unknown. */
export function category(
  tool: string,
  input: Record<string, unknown>,
): Category {
  if (tool === "edit" || tool === "write") return "edit";
  if (tool !== "bash" || typeof input.command !== "string") return "other";
  const command = input.command.trim();
  if (/[;&|\n\r`$<>]/.test(command)) return "other";
  if (
    /^(?:npm|pnpm|yarn) (?:test|run (?:test|typecheck|check))(?: --[\w-]+)*$/.test(
      command,
    ) ||
    /^(?:pytest|cargo test|go test \.\/\.\.\.|npx tsc --noEmit)$/.test(command)
  )
    return "verify";
  if (/^git commit(?: -[\w]+(?: [^\n]+)?)?$/.test(command)) return "commit";
  return "other";
}

export function exitCode(value: unknown): number | undefined {
  if (
    value &&
    typeof value === "object" &&
    "exit_code" in value &&
    typeof value.exit_code === "number"
  )
    return value.exit_code;
  return;
}

/** Holds only derived facts; no tool output or file contents are retained. */
export class ActivityTracker {
  private pending = new Set<string>();
  private edits = 0;
  private checks = new Map<string, boolean>();
  private candidate: string | undefined;
  reset() {
    this.pending.clear();
    this.edits = 0;
    this.checks.clear();
    this.candidate = undefined;
  }
  start(id: string) {
    this.pending.add(id);
  }
  finish(
    id: string,
    tool: string,
    input: Record<string, unknown>,
    failed: boolean,
    structured: unknown,
  ) {
    this.pending.delete(id);
    const kind = category(tool, input);
    if (kind === "edit" && !failed) {
      this.edits++;
      this.checks.clear();
      this.candidate = undefined;
    } else if (kind === "verify") {
      // A successful tool call alone does not prove a successful test command.
      const success = !failed && exitCode(structured) === 0;
      const key = String(input.command);
      this.checks.set(key, success);
      this.candidate =
        this.edits > 0 && [...this.checks.values()].every(Boolean)
          ? `${this.edits} successful edit/write operations followed by a recognized check with exit code 0. Consider compacting before review; this does not prove task completion.`
          : undefined;
    } else if (
      kind === "commit" &&
      !failed &&
      exitCode(structured) === 0 &&
      this.candidate
    ) {
      this.candidate =
        "Successful edits, verification, and a commit form a useful checkpoint. Consider compaction before the next phase.";
    }
  }
  checkpoint(phase: string) {
    const messages: Record<string, string> = {
      investigation:
        "You marked the investigation complete. Consider compacting while preserving findings and the agreed approach.",
      plan: "You marked the plan agreed. Consider compacting while preserving the plan, constraints, and acceptance checks.",
      review:
        "You marked implementation ready for review. Consider compacting while preserving changed files, verification results, and remaining risks.",
      done: "You marked the task complete. Prefer /new for unrelated work; save a handoff if important decisions must survive.",
    };
    this.candidate = messages[phase];
    return this.candidate !== undefined;
  }
  peek() {
    return this.pending.size === 0 ? this.candidate : undefined;
  }
  consume() {
    const candidate = this.peek();
    if (candidate) {
      this.candidate = undefined;
      this.edits = 0;
      this.checks.clear();
    }
    return candidate;
  }
}

export const COMPACT_INSTRUCTIONS =
  "Preserve the goal, agreed approach, constraints, changed files, test results (including failures or unrun checks), unresolved questions, and next step. Summarize completed investigations briefly. Do not invent verification or completion.";
