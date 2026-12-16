# pi-sinan — Product specification

## Goal

Sinan is a Pi extension for running user-defined workflows with background Pi agents. A user describes a task, selects a workflow or lets Sinan select one, and follows the run from Pi or a local browser dashboard. Sinan enforces the workflow. An orchestrator supervises each task and handles exceptions within the user's authority.

This specification describes the first release. It does not prescribe an implementation architecture.

## 1. Project and library

- `/sinan init` initializes the current directory as a project. Git is optional.
- `/sinan` opens the local browser dashboard for the current project. Offer initialization if the project is not set up.
- `<project>/.sinan/` holds local project settings and all task records, including requests, snapshots, attempts, sessions, handoffs, decisions, recovery history and usage. Exclude it from Git by default. Retain history until explicitly deleted. Serve the dashboard on the local machine only.
- `~/.sinan/` is a global directory. Store reusable definitions in separate human-editable files under `workflows/`, `jobs/` and `agents/`. Pi and the dashboard use the same library. There is no project-local definition library.
- Include one editable starter workflow with its jobs and agents: Plan → Build → Review, a Return for rework, and a human Decision. Have the user confirm available models and tools before first use.

## 2. Definitions

| Term | Meaning |
| --- | --- |
| Agent | A model, effort level, available skills and allowed tools. An optional description is for humans, not an instruction prompt. |
| Job | One required skill file plus a set of named outcomes. The skill defines the work and handoff content. Outcomes are routing choices, not a custom data schema. |
| Placement | One use of a job in a workflow. Each placement needs an assigned agent. The same job may appear several times with different agents; one agent may own several placements. |
| Workflow | A graph with one Start, job placements, optional Decisions, explicit endings, connections and a required orchestrator agent. |
| Task | A project-local run of one workflow for one user request, with its own recovery mode, history and execution state. |
| Attempt | One execution of a placement. Rework creates a new attempt without overwriting earlier records. |

The assigned agent always receives the job skill as instructions. It need not list that skill among its own optional resources. Skills cannot grant tools or permissions.

## 3. Starting a task

Both Pi and the dashboard support creating, monitoring, pausing, resuming and cancelling tasks, and answering questions. A request consists of free text and optional files. In Pi and the dashboard accept project-relative, absolute and `~/` paths as references, without copying the originals. For external files require an explicit absolute or `~/` path. Flag missing or unreadable files. The dashboard also supports selecting multiple files from the device, reviewing filenames and removing selections before sending. Copy picked files privately into the task when submitted (up to 32 files totaling 25 MiB). Retain copies with task history. Agents receive references, not inline file contents.

**Workflow selection** and **recovery mode** are separate controls:

1. An explicit workflow choice takes priority. Otherwise use the project default. Without either, ask the user to choose.
2. **Workflow: Auto** is a selectable choice and can itself be the project default. A project-configured selector agent receives the request and eligible workflow descriptions without workspace tools. It selects an existing valid workflow, not a new graph. Start a clear match; ask the user if there is no clear match. Record the selection and reason.
3. Validate at launch. Freeze the selected workflow, job definitions, skill contents, agent settings and assignments for the task. Do not copy credentials. Later global edits affect new tasks only. Resume uses the snapshot and recorded task-local exceptions.
4. Start the workflow's dedicated orchestrator session. Before work begins, it reads the graph, assignments, outcomes, joins, Returns, Decisions and endings. It supervises the declared flow rather than splitting the request into jobs or assigning agents anew.
5. Start supplies the task request to its connected destinations. Disconnected jobs never start implicitly.

## 4. Routing and completion

- A completing worker selects exactly one declared outcome. Sinan follows **every** connection for that outcome. Independent destinations may run concurrently when agents and workspace access are available.
- A normal join waits for a current result from **every distinct normal predecessor**, not every wire. Multiple outcomes from the same predecessor are alternatives. A branch not taken does not waive another predecessor's contribution. Model optional work with an explicit result such as `docs_not_needed`.
- Each outcome and Decision choice must lead somewhere. Use End for completion, including negative outcomes. The editor offers no separate success or failure node. No missing route, stalled join or empty queue counts as success. Pause and explain a blocked run if no valid progress is possible.
- A successful branch does not finish a task while required work remains. Older Success nodes count as End. At a legacy explicit Failure, stop dispatching new jobs for that task, let active jobs finish, retain their results and mark the task failed. Declared Failure is not a recovery incident.
- A **Decision** is a human checkpoint, not an agent job. Show the incoming work and named choices. Record the selected route and optional note. Only the user chooses, except for an explicitly configured unattended route in Persistent mode.
- Start, Decisions and endings use built-in records rather than cross-agent handoffs. Decisions forward references to incoming work and the decision record. Endings record the final result.

### Returns and stale work

Only explicit **Return** connections may create loops. A Return points back to a previously executed job and does not count as a normal prerequisite.

1. The first Return for a given result queues one restart immediately, without waiting for fresh normal inputs. Reuse the previous input references and add the return feedback.
2. Invalidate downstream results that depended on the superseded attempt. Preserve unrelated work and historical records. Let already-running stale checks finish; their results cannot satisfy a new join.
3. Collect additional feedback about the same superseded attempt without triggering duplicate restarts. Include it in the queued restart, or forward it to the active attempt if possible. Retain late feedback in history.
4. Respect agent queues and workspace access. A queued writer waits for existing readers. Run affected downstream jobs again against the new result.

**Example:** Build 1 starts Tests and Review. Review requests changes while Tests is still reading. Build 2 is queued. Tests finishes, and its feedback is available to Build 2. Even if Tests passed, Release must wait for fresh Tests and Review results for Build 2. If Tests also requested changes to Build 1, there is still only one Build 2.

## 5. Sessions, results and handoffs

Maintain one continuing background Pi session per agent per task. Serialize that agent's jobs within the task, even across parallel branches. A returning agent resumes its existing conversation. Different tasks never share conversation history. The orchestrator has a separate supervision session even if the same agent definition also owns jobs.

Workers receive references to the original request and direct predecessor records, identified by placement, including applicable handoffs. Do not copy full upstream documents into each prompt. Each completed attempt records the chosen outcome, a short human-readable summary and optional artifact references for inspection and Decisions.

| Traversed connection | Required behavior |
| --- | --- |
| Job → job, same agent | Queue the next job in the continuing session. No handoff file. |
| Job → job, different agents | The outgoing agent writes one distinct handoff file for this connection and attempt, including on Returns. The producing skill specifies its contents. |
| Connection involving Start, Decision or an ending | Use the built-in records described above. |

**Example:** Ada's Build routes to Ben's Tests, Cara's Review and Ada's Package. Build writes exactly two files, for example `build-to-tests.md` and `build-to-review.md`. Package needs none. If Ben owns both Tests and Review, there are still two cross-agent connections and two files.

Before routing, verify that the outcome is declared and every expected handoff exists and is nonempty. Sinan does not grade the prose. If the report is invalid, ask the same worker once to correct only the report, without rerunning the work. If still invalid, apply the recovery policy.

## 6. Supervision, questions and recovery

Ordinary routes, including Returns within limits, are preauthorized in every mode. The orchestrator follows the graph even when it disagrees with a normal outcome. Unexpected events are handled separately from declared results.

| Task mode | Unexpected events | Changes to the authorized workflow or tools |
| --- | --- | --- |
| **Always Ask** (default) | Explain the problem and propose recovery before acting. | Ask for each exception. |
| **Auto** | Allow one routine recovery attempt per incident. Escalate uncertainty or unsuccessful recovery. | Ask for each exception. |
| **Persistent** | Try alternative approaches unattended, up to three recovery attempts per incident. | May adjust the task-local route, skip an ordinary job or reassign work within the user's preauthorized tool ceiling. |

- Record the reason, authorization and changed route for exceptions. Never mutate the global definition or present skipped work as completed. Persistent cannot grant itself capabilities beyond the preauthorized ceiling.
- At a Decision, Persistent may follow only the author's designated unattended route without a user response. Record it as automatic, never as user approval. Otherwise wait for the user.
- Allow three workflow Returns per target placement per task. Pause **before the fourth** in every mode. At an exhausted recovery or Return limit, show what was tried and ask whether to extend the limit, redirect or stop. Normal Returns and incident recovery attempts are separate counts.
- A worker may request clarification mid-job without selecting an outcome. Suspend that attempt, reserve its session and release workspace access. The orchestrator answers from existing task information or asks the user. Record the exchange. Reacquire access and check for changed inputs or workspace state before resuming the same job.

## 7. Workspace and task lifetime

- Run independently of the foreground Pi session and dashboard in all modes. Closing either does not stop work. Pending user questions survive disconnection and appear on reconnect.
- Keep the initialized project as the working directory and task-record location. Sinan does not create branches or worktrees, switch directories or merge automatically. A workflow may include a setup job that creates a worktree; subsequent agents follow its instructions.
- Coordinate access across all Sinan tasks sharing a workspace. Agents limited to known read-only tools may run together. Shell access, unknown tools or any write capability require exclusive access, with no concurrent readers or writers. This scheduling rule cannot prevent edits by external processes.
- **Pause:** stop dispatching immediately, allow active jobs to finish and save their results, then hold further work until Resume.
- **Cancel / Abort:** stop workers, preserve history and files, and warn that partial changes may remain. Never roll back automatically.
- **Crash recovery:** reconcile recorded progress, surviving workers and partial effects before retrying an interrupted job. Apply the task's recovery policy. A missing outcome does not mean no work occurred.

## 8. Dashboard and authoring

Visual references supplied locally: `~/Downloads/Sinan-pi app screens.html` (Home, Workflows, Live run, Workflow editor) and `~/Downloads/sinan_color_system.md`. Follow their dark visual system for missing screens and states. The behavior in this specification takes precedence over illustrative copy, sample data and paths.

| Surface | Required behavior |
| --- | --- |
| Home | Project context, task composer, device file picker and pasted paths, distinct workflow and mode selectors, recent tasks and usage. A Patterns switch toggles seven local backgrounds that rotate every five minutes on Home only. Default on; remember the preference per browser and project. Off restores the plain dark canvas. |
| Tasks / Live run | Graph and timeline, live status, progress, elapsed time, costs, agent activity and pending questions. Inspect attempts, transcripts, handoffs, summaries, artifacts, Decisions and recovery history. Offer task controls and show final results. |
| Workflows | Search and filter the global library by actual categories. Create and edit workflows. Distinguish drafts from runnable definitions. |
| Workflow editor | Visual graph with Start, jobs, Decisions, endings, labeled outcomes and explicit Returns. Assign agents per placement, select the orchestrator, validate and save. No separate Condition language or agent instruction fields. |
| Jobs | Create and edit jobs, write or import the single skill file and define named outcomes. |
| Agents | Create and edit agents using available Pi models with provider names, supported thinking levels, skills and tools. Default to Pi’s per-model or global thinking preference adjusted to the model, allow explicit overrides and freeze the resolved level per task. Allow optional human-readable descriptions. |
| Settings | Manage project defaults, selector agent and unattended permissions. |

On Workflows, Jobs and Agents, offer prompt-based draft generation using a Pi model selected in the dialog. Ship a Pi skill for each definition kind. Generation runs only after explicit submission, without workspace tools, and does not save or run its output. Validate model output and reject conflicts. Reuse library entries; when necessary, propose missing workflow agents and jobs as separate editable drafts. Require explicit review and save for each definition before saving the workflow.

Show where reusable definitions are used and block deletion while referenced by workflows. Permit incomplete workflow drafts. Validate in the editor and again at launch. Identify missing assignments, unavailable definitions or skills, disconnected jobs, unconnected outcomes, illegal cycles and impossible joins where detectable. Exclude invalid workflows from execution and automatic selection.

Show local project usage by actual agent, including the orchestrator, for week, month and year views. Use recorded Pi usage for run totals and charts. Display unavailable pricing as unknown, not zero.

## 9. Acceptance scenarios

1. **First run:** Initialize a non-Git directory, confirm starter models and tools, and run the example from free text using the project default. A second project sees the same library but not the first project's tasks.
2. **Selection:** An explicit workflow bypasses selection. Auto records a clear selection and its reason; an ambiguous request waits for a choice. Neither route silently changes recovery mode.
3. **Editing:** Save an unassigned job placement as a draft. Validation points to it, and launch and Auto exclude it. Assign an agent and repair all routes to make the workflow runnable. Editing the global skill afterward does not change an already-started task.
4. **Fan-out and joins:** Verify the two-file Ada example, including the variant with one receiving agent. A join with Tests plus either `docs_done` or `docs_not_needed` from Docs waits for Tests and one Docs result.
5. **Rework:** Run the Build 1 example. Two Returns about the same result cause one restart. Old passes cannot release Build 2. The fourth distinct Return to Build pauses even in Persistent mode.
6. **Reporting:** An empty required handoff blocks routing. One report-only correction can unblock it. A second invalid report triggers the selected recovery policy.
7. **Authority:** Exercise an unexpected failure in all three modes. Verify the attempt limits, user approval rules, recorded task-local deviations, unattended tool ceiling and Decision behavior with and without an automatic route.
8. **Concurrency:** Two read-only agents can work concurrently. A shell-capable agent in another task waits for both. A suspended clarification releases workspace access, retains the session and rechecks state on resume.
9. **Continuity:** Close Pi and the browser during a run. Reconnect, answer a pending question and inspect the same attempt. After an interrupted write, verify reconciliation happens before any retry.
10. **Stopping:** Pause, cancel and legacy explicit Failure exhibit their distinct dispatch and termination behavior. History remains visible and no automatic rollback occurs.
11. **Inspection:** From the dashboard, trace a final result to its attempts, files, decisions and recovery events. Confirm unavailable prices are not represented as free work.
