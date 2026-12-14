# pi-sinan development plan

Scope: [SPEC.md](./SPEC.md), including all 11 acceptance scenarios. This is a proposal, not authorization to start. Development begins only after explicit user approval and the Git preflight below.

## Delivery agreement

- The user configures `origin`. Before step 1, verify the destination, local `dev` branch, working tree and remote branch history. This plan assumes an unborn local `dev` and no existing remote `dev` history. If the remote is missing, inaccessible or contains unexpected history, stop and ask. Do not initialize a different repository or overwrite remote work.
- **Each numbered step is exactly one commit, automatically pushed to `origin/dev` before the next step starts.** Step 1 contains only `SPEC.md` and `PLAN.md`. No separate setup, test, formatting or progress commits. No extra approval between steps unless a decision or scope change requires it.
- Before each commit, review the diff, stage only that step's files, check the staged diff for whitespace errors and unintended files, and run the listed checks. From step 2, run the cumulative typecheck, tests and build as well. Keep tests, lockfile updates and relevant docs with their feature. Exclude local state, credentials, personal files and generated test data.
- Verify `dev` has not moved unexpectedly. Push with `git push -u origin dev` initially, then `git push origin dev`. Verify the remote `dev` SHA equals the local commit. Report the step, SHA and checks. This is the development procedure, not Git automation installed in users' projects.
- A failed check blocks the commit. A failed or uncertain push blocks further work: verify the remote and retry the **same commit** when safe. Never force-push, rewrite published history, create automatic merge commits or discard unrelated changes. Ask before changing the approved sequence or adding a repair commit.

## Proposed technical choices

| Area | Choice and rationale |
| --- | --- |
| Extension and runner | One TypeScript/npm package. A thin Pi extension starts or reconnects to one detached Node runner per canonical project directory. The runner owns tasks, scheduling and the local dashboard, so closing Pi or the browser does not interrupt work. |
| Pi integration | Use the Pi TypeScript SDK in the runner, initially targeting installed Pi 1.10.0. Use explicit session storage, resource loading, tool lists and model settings. Keep the selector, supervisor and worker sessions separate. Do not recursively load Sinan. Verify these boundaries before building the full scheduler. |
| Persistence | Global definitions in human-editable JSON files and Markdown skills. Project settings and task records under `.sinan/`, with atomic state updates, immutable snapshot/attempt artifacts and Pi session files. One runner serializes state transitions. Persist dispatch intent before side effects. No external database or queue. |
| Control surfaces | Pi and the dashboard share the runner's local command API. Use loopback HTTP with project-scoped authorization and origin checks, plus server-sent events for live updates. Reload durable state on reconnect. |
| Dashboard | React, Vite and React Flow for the editable graph and read-only live graph. Use CSS tokens from the supplied design. Bundle assets locally. Do not ship the mockup export or depend on files in Downloads at runtime. |
| Verification | Node test runner for workflow and integration checks; browser tests with Playwright for user journeys. Use temporary projects, isolated home directories and scripted Pi responses by default. No paid model calls or changes to the user's real library in automated tests. |

## Commit sequence

Run in order. Each **Check** is required in addition to the delivery checks above. A partial feature must not silently accept a workflow it cannot yet execute.

### 01 — `docs: establish Sinan specification and approved development plan`

Commit only the two agreed documents after approval and Git preflight.

**Check:** Verify document links, scope and step-to-acceptance coverage. Inspect the staged file list for exactly `SPEC.md` and `PLAN.md`.

### 02 — `chore: scaffold the Pi extension and verification commands`

Set up package metadata, extension entry, TypeScript build, locked dependencies and a single cumulative check command. Register `/sinan` with help indicating the currently available commands. Verify the installed Pi extension and SDK contracts against the relevant documentation and examples.

**Check:** Clean install, build and load the extension in an isolated Pi environment without credentials or model calls. Confirm command registration and reload.

### 03 — `feat: initialize project storage and the global library`

Implement `/sinan init`, project discovery, defaults and safe repeat initialization. Create the global library and private project state. Exclude project state from Git by default without overwriting existing exclusions. Validate project-relative attachments as references.

**Check:** Initialize twice in Git and non-Git projects. Two projects share definitions but not task state. Preserve existing files and flag missing or out-of-project attachments.

### 04 — `feat: run a single reconnectable background service per project`

Start, discover and reconnect to the detached runner. Add project ownership, stale-runner detection, local authorization, status and event transport. Keep the original project directory as the workspace. Do not expose task execution yet.

**Check:** Race two clients opening the same project, disconnect both, reconnect from a new process, then restart after a forced runner exit. Verify a single owner and rejection of unauthorized or wrong-project requests.

### 05 — `feat: persist and constrain background Pi sessions`

Create, reopen and dispose SDK sessions under task-local paths. Set model, effort, skills and effective tools explicitly. Capture activity, finalized messages, usage and settled status. Give workers a narrow reporting channel so a read-only agent can supply handoff contents without general workspace write access.

**Check:** With a scripted provider and real SDK sessions, verify context survives reopening, roles and tasks remain isolated, disabled tools stay unavailable, and an intermediate event cannot be mistaken for completion. Stop for review if these SDK assumptions fail.

### 06 — `feat: validate reusable definitions and install the starter workflow`

Implement global agent, job and workflow operations, one skill per job, placement assignments, references, draft saves, deletion guards and graph diagnostics. Validate Start, endings, Decisions, routes, reachability, Returns, resources and detectable impossible joins. Install the editable starter once without overwriting user edits.

**Check:** Round-trip valid and draft files. Reject invalid launches, ordinary cycles, missing outcomes and unresolved resources. Accept alternate outcomes from one predecessor. Verify cross-project edits do not overwrite a newer definition silently.

### 07 — `feat: select and snapshot workflows for new tasks`

Implement explicit choice, project default, missing-choice prompt and tool-free Auto selection. Record the reason or pending clarification. Validate again at launch, require starter model/tool confirmation, and freeze definitions and skill contents without credentials. Store task request and attachment references separately from the snapshot.

**Check:** Cover choice precedence, ambiguous selection, draft exclusion, missing attachments and independent recovery mode selection. Change global files and verify the saved task still uses the original definitions.

### 08 — `feat: route job outcomes through joins decisions and endings`

Build a deterministic workflow engine independent of Pi and the UI. Track placement attempts and current predecessor results. Implement Start, fan-out, all-predecessor joins, named Decisions, blocked states and explicit Success/Failure. Persist transitions and reject duplicate completions or answers.

**Check:** Test both result arrival orders, alternative outcomes from one predecessor, a stalled join, mixed branch endings and a duplicate Decision answer. Never report success just because no work is queued.

### 09 — `feat: handle Returns and invalidate superseded results`

Track which attempt produced each input. Queue one restart per superseded result, preserve original references, aggregate feedback, invalidate dependent work only and handle stale completions. Persist Return counts and pause before the fourth distinct Return to a placement.

**Check:** Reproduce the Build 1/Build 2 example with late success, duplicate Returns, unrelated work and a restart of the runner. Confirm old results never satisfy a fresh join.

### 10 — `feat: coordinate agent queues and workspace access`

Serialize work per task and agent. Share workspace access between known readers and reserve exclusive access for writers, shell or unknown tools across tasks. Queue a returning writer behind active readers. Release access on completion, interruption or suspension.

**Check:** Exercise simultaneous readers, a waiting writer in another task, two jobs for one agent and a stale reader finishing before rework. Verify no new conflicting dispatch after a pause or failure.

### 11 — `feat: execute supervised jobs and validate per-connection handoffs`

Connect the engine, scheduler and Pi sessions. Require the supervisor to read the snapshot before dispatch. Supply job skills and input references, accept one named outcome and summary, and save a separate handoff for each traversed cross-agent job connection. Allow one report-only correction. Route unresolved incidents to a safe waiting state.

**Check:** Run the starter through the runner API with scripted Pi sessions. Verify the Ada two-file example, the same-recipient variant, same-agent continuity, Returns and non-job records. A malformed report must not repeat the work or advance the graph.

### 12 — `feat: enforce recovery modes and human decision boundaries`

Implement Always Ask, Auto and Persistent, incident budgets, task-local route changes, reassignment and tool ceilings. Log proposals, approvals, automatic choices and skipped work. Implement unattended Decision routes, limit escalation and mid-job clarification with session reservation, access release and revalidation on resume.

**Check:** Run a mode-by-incident test matrix, including unauthorized changes, missing unattended routes, exhausted limits and changed inputs during a clarification. Verify the global graph never changes.

### 13 — `feat: recover interrupted runs and expose task controls in Pi`

Implement task status, pending questions, pause at job boundaries, resume, cancel without rollback and failure draining. Reconcile in-flight work, surviving processes and partial effects after a crash before allowing retry. Connect Pi task creation, monitoring, answers and controls to the shared API. Keep history until explicit deletion.

**Check:** Complete the starter from Pi alone. Close and reopen Pi during a pending question. Interrupt a worker after a file change but before its report; verify no blind replay. Distinguish pause, cancel and declared Failure.

### 14 — `feat: launch the project dashboard and task composer`

Serve bundled dashboard assets from the runner and open them with `/sinan`. Offer initialization when needed. Build the shared layout, navigation, Home, recent tasks, file references, independent workflow/mode controls, starter confirmation and project settings. Include empty, loading, disconnected and error states.

**Check:** Compare Home against the supplied design. Start a task in the browser, inspect it from Pi, reconnect and confirm the same project and task appear. Test keyboard navigation and narrow layouts.

### 15 — `feat: manage reusable agents jobs and workflows in the dashboard`

Build the searchable global workflow library, category filters, draft indicators, agent configuration using available Pi resources, job skill writing/import, named outcomes, usage references and guarded deletion. Use descriptions only as human-facing text.

**Check:** Create an agent and job, import a skill, edit outcomes and confirm changes from a second project. Verify draft visibility, conflicting edits and blocked deletion of referenced definitions.

### 16 — `feat: edit and validate workflow graphs visually`

Implement the workflow canvas, orchestrator choice, placement assignment, named outcome connections, explicit Returns, Decisions with optional unattended routes, endings and saved layout. Surface validation at the affected nodes and support saving incomplete drafts. Provide keyboard alternatives to drag operations.

**Check:** Recreate the starter in the editor, save an invalid draft, repair it and run the saved graph. Reload and verify assignments, layout, labels and Return semantics survive. Compare with the Workflow editor reference.

### 17 — `feat: inspect and control live runs from the dashboard`

Reuse the graph for the live run. Add timeline, agent activity, attempt history, references, handoffs, transcripts, decisions, recovery records, final results and task controls. Reconcile live updates with durable state after reconnect. Show pending questions in both clients and accept each answer once.

**Check:** Start in Pi, answer in the browser, reconnect during rework and inspect superseded results. Verify simultaneous answers cannot advance twice. Compare the graph and activity layout with the Live run reference.

### 18 — `feat: report project and task usage from Pi records`

Aggregate recorded token and cost data by project, task and actual agent, including supervision. Add run totals and week/month/year Home views. Preserve unknown prices instead of treating them as zero.

**Check:** Cover repeated events, resumed sessions, date boundaries, partial pricing, empty periods and separate projects. Reconcile the displayed totals with known fixture records.

### 19 — `test: verify packaged Sinan against the release scenarios`

Exercise the installed package in disposable projects. Add repeatable end-to-end coverage for the cross-feature journeys below and document installation, startup, local storage, permissions, troubleshooting and recovery. Compare all four supplied screens and the added states with the design references. No automatic publishing or deployment.

**Check:** Clean install from the packaged artifact, run the full suite and verify every acceptance scenario. Record any unavailable live-provider or platform checks explicitly. Ask before using a billable model. Do not mark unverified behavior as passed.

## Acceptance coverage

Step 19 verifies the integrated journeys. Earlier steps introduce and test the underlying behavior.

| SPEC.md §9 | Primary steps |
| --- | --- |
| 1. First run | 03, 06, 07, 11, 13, 14 |
| 2. Selection | 07, 14 |
| 3. Editing and snapshots | 06, 07, 15, 16 |
| 4. Fan-out and joins | 08, 11 |
| 5. Rework | 09, 10, 11, 12 |
| 6. Reporting | 05, 11, 12 |
| 7. Authority | 08, 12, 17 |
| 8. Concurrency | 10, 12 |
| 9. Continuity | 04, 05, 13, 17 |
| 10. Stopping | 08, 13, 17 |
| 11. Inspection | 05, 17, 18 |
