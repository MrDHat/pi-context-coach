# Context Coach

A Pi extension for cost-aware context management, task-boundary compaction nudges,
and smarter agent workflows.

**Status: in development.** Pricing audits, context nudges, task-boundary
compaction actions, and narrow GitHub polling coaching are implemented.
Nothing is published to npm yet.

## Installation

Requires Node.js **22.19.0 or newer** and Pi **1.2.x**. The declared peer range is
Pi 1.x from 1.2.0 onward; CI currently typechecks against 1.2.0.

From a checkout, load it for one invocation without changing your Pi settings:

```bash
pi -e ./src/index.ts
```

Then run `/context-coach audit` to inspect the active model's pricing metadata and
effective compaction trigger. Risky configurations get a deduplicated startup or
model-change warning. Suggested settings are a read-only preview: merge them
manually, preserving your other settings, then `/reload`. Missing pricing tiers
are reported as unknown, not as proof of no surcharge.

To install the repository persistently:

```bash
pi install git:github.com/MrDHat/pi-context-coach
```

Run `/reload` in an existing Pi session after installation. Extensions execute
with your operating-system permissions; review source before installing.

## Context nudges

Reminders appear after the agent has fully settled, not during tools or retries.
Defaults are 120K/180K current context tokens, reduced to 60%/90% of the effective
budget for smaller models or earlier compaction limits. They do not count
cumulative billed usage. Unknown usage produces no warning.

- `/context-coach` or `/context-coach status`: inspect context and thresholds.
- `/context-coach snooze`: postpone reminders until another 20K tokens accrue.
- `/context-coach dismiss`: disable nudges for this model in this session.
- `/context-coach resume`: re-enable reminders.
- `/context-coach thresholds 120000 180000`: customize session/model thresholds.

Nudge state is saved in non-model-context session entries and restored from the
active branch. Successful compaction resets warning levels; failed/cancelled
compaction does not. UI reminders never request a model turn. No automatic
compaction or billing enforcement is added.

## Task boundaries and compaction

Recognized edit/write operations followed by a simple check command with a
structured `exit_code: 0` can nominate a review checkpoint. Compound shell
commands, missing exit codes, unresolved check failures, and in-flight sibling
tools do not prove a boundary. Tool events only gather evidence; notifications
wait for the agent to settle and respect snoozing/dismissal. Boundary reminders
have a 20K-token cooldown during the live session.

You can explicitly mark a phase with `/context-coach checkpoint` followed by
`investigation`, `plan`, `review`, or `done`. This does not infer approval from
natural language or tell the agent the task is finished. `done` suggests `/new`
for unrelated work; the coach never changes sessions for you.

Use `/context-coach compact` to request a focused summary. It waits until idle,
asks for confirmation, and checks session/model/history identity and queued work
again before starting. Compaction is lossy and makes a model request. Important
decisions should also live in an inspectable handoff or issue.

## Agent polling coaching

The coach recognizes these explicit machine-readable checks:

```bash
gh run view <numeric-id> --json status,conclusion
gh pr checks <numeric-id> --json name,state
```

After three unchanged pending snapshots of the same target within ten minutes,
it sends one short agent-facing instruction for the next naturally occurring
model turn. The instruction suggests a watcher or bounded tool-level polling
with timeout and cancellation. It does not request another model turn, rewrite
commands, block tools, or trigger compaction. PR checks returning the documented
pending exit code 8 are supported when structured output is available.

Snapshots are compared by a hash of normalized states. Raw logs are not retained.
Completion, failure, progress, malformed JSON, oversized results, and unknown
commands reset or bypass detection. Watcher-internal polling and arbitrary shell
scripts are not inspected. This is intentionally not universal polling detection.

Use `/context-coach polling off` or `polling on` to control agent hints for the
active branch/session. This is separate from `dismiss`, which controls user
context nudges. User reminders remain outside model context; polling guidance
must enter model context to influence the agent.

## Coaching scope

- **Pricing-aware setup:** audit per-model compaction thresholds against known
  long-context pricing boundaries; show read-only settings previews for manual application.
- **Context nudges:** quiet reminders around 120K tokens, stronger reminders around
  180K, adjusted for the active model and configuration.
- **Task boundaries:** suggest compaction after meaningful checkpoints, or a fresh
  session for unrelated work. Tool sequences are evidence, not proof of completion.
- **Agent workflow:** recognize repeated unchanged polling and suggest a bounded
  watcher instead of model-level check/sleep loops.

The coach will not guarantee a billing cap. Token estimates and pricing metadata
can differ from provider billing, and a single large request can overshoot a
threshold. Existing Pi automatic compaction remains the safety net.

## Development

```bash
npm ci --ignore-scripts
npm run check
npm run test:watch
npm run format
npm run pack:check
npm run smoke
```

Pi loads the TypeScript entry point directly; no compilation or bundled host
runtime is needed. Host APIs are peer dependencies and development dependencies,
not runtime dependencies.

## Publishing

The initial candidate version is **0.1.0**. Nothing has been published by this
stack. Once the release PR is reviewed and merged, the package will be installable
from npm after an explicit publication:

```bash
pi install npm:pi-context-coach
```

Publishing is maintainer-controlled, not automatic on merge. The manual
`Publish npm package` workflow runs only on `main`, uses the GitHub `npm`
environment, reruns checks, loads the actual tarball in Pi without a model
request, and publishes that validated tarball with provenance.

Before enabling publication:

1. Review and merge the feature stack bottom-up. Retarget/rebase child PRs after
   merging parents so each review stays focused.
2. Configure required reviewers for the GitHub `npm` environment if your plan
   supports them, and restrict deployment branches to `main`.
3. Bootstrap the npm package if necessary. If npm does not allow trusted publisher
   configuration before the first release, an authenticated maintainer must
   explicitly run `npm publish --access public` from a clean, reviewed `main`
   checkout. The `prepublishOnly` hook runs local checks first. Never commit tokens.
4. Configure npm trusted publishing for owner `MrDHat`, repository
   `pi-context-coach`, workflow `publish.yml`, and environment `npm`. The workflow
   needs this external npm configuration; no token fallback is embedded.
5. For later releases, update manifest and lockfile together with
   `npm version <version> --no-git-tag-version`, summarize changes in the release
   PR, and merge it before manually dispatching the workflow on `main`.

The workflow cannot publish the same version twice. Releases remain 0.x while
interfaces and heuristics evolve; record release notes in GitHub rather than a
separate documentation file. CI covers Node 22.19 and 24 against Pi 1.2.0.

## Inspiration

[Context management is an underrated habit](https://ideas.fin.ai/p/context-management-is-an-underrated)
by Akshay Katyal. Context Coach translates those practices into Pi-specific,
explainable coaching rather than adopting Claude Code command names or thresholds
unchanged.

## License

MIT, copyright Akshay Katyal.
