# pi-sinan

Run a graph of background Pi agents from a project directory. Control a task from Pi or its local browser dashboard. Closing the browser or the foreground Pi session does not stop the project runner.

## Run from this checkout

Use Node.js 22.19+ and npm. The integration target is Pi 1.10.0. Use a trusted checkout; workers with write or shell tools can change files on your machine.

```sh
npm ci --ignore-scripts
npm run build
# Try the extension in a project without changing your Pi installation:
cd /path/to/your/project
pi -e /absolute/path/to/pi-sinan
```

For a persistent local install, run `pi install /absolute/path/to/pi-sinan` after building, then restart Pi or run `/reload`. Rebuild after changing the checkout. `npm pack` builds a tarball with the compiled extension, runner and local web assets. A raw clone without `dist/` is not a ready-to-load package.

1. Choose a configured Pi model, then run `/sinan init` in the **project** directory. Git is optional. Initialization creates private task storage and installs the editable global starter once.
2. Run `/sinan` to open the dashboard. If needed, configure agents and available models in **Agents**. The runner lists available Pi chat models, including providers registered at startup by enabled global extensions such as Claude Bridge. **Global extension startup code runs in each detached runner.** Sinan does not install missing packages, load project or CLI-only extensions, or attach extension tools, commands or session hooks to background sessions. Providers that require interactive session hooks may not work. Restart the runner after provider changes.
3. Choose **Plan, build and review** in Home or make it the default under Settings. Enter a small task in a disposable folder, for example “Write a README explaining the files in this directory.” Confirm the starter models and tools before it runs.
4. Inspect the graph, timeline and handoffs under **Tasks**. Respond at the Decision. A rejection or cancellation does **not** undo edits.

## Pi commands

| Command | Behavior |
| --- | --- |
| `/sinan` | Open the current project's dashboard, offering initialization if needed. |
| `/sinan init` | Initialize here, preserving existing settings and user definitions. |
| `/sinan new` | Enter a task, workflow, mode and optional file paths, including external files. |
| `/sinan new <request>` | Use project defaults; ask for a workflow if none is configured. |
| `/sinan status [task-id]` | List tasks or inspect one. |
| `/sinan answer [task-id]` | Resolve a pending choice, clarification, recovery request or Decision. |
| `/sinan pause [task-id]` | Stop dispatching; let active jobs finish. |
| `/sinan resume [task-id]` | Release the pause. This is not approval of pending questions. |
| `/sinan cancel [task-id]` | Stop work after confirmation. Keep history and any file changes. |
| `/sinan help` | Show the command list. |

Select the project name in the dashboard sidebar to switch to another project registered by `/sinan init` or opened from Pi. The new dashboard opens in the same tab. This does not change Pi’s working directory, transfer tasks or stop a runner. Older projects appear once opened with this version. The private list is in `~/.sinan/projects.jsonl`.

Home cycles through seven local patterns every five minutes. Turn off **Patterns** in the top right to restore the plain dark background. Your browser remembers this choice for the project. Other pages stay dark.

For controls without a task ID, select a task from Pi's list. With multiple projects, launch Pi from the correct directory. The nearest initialized parent is used for normal commands.

## Attach files to a task

- **Home → Attach files** opens the device picker. Select one or more files (up to 32 files totaling 25 MiB). Remove unwanted files with **×** before sending. When you start the task, Sinan saves private copies under `.sinan/tasks/<id>/attachments/`. The copies survive restarts and are removed with task history, not on cancellation.
- **File paths** accepts one path per line. In Pi, use `/sinan new` and enter comma-separated paths. Use project-relative paths such as `docs/brief.md`, or explicit absolute or `~/` paths for files outside the project. Paths refer to the originals on the runner’s machine; keep those files available. For paths containing commas, use the dashboard.

Workers receive file references through the task request. They need appropriate tools to read the files. Only attach files you’re willing to share with the assigned agents and their model providers. Use the picker if you don’t want to give agents the path to the original.

## Generate a draft with AI

On **Workflows**, **Jobs** or **Agents**, choose **Generate with AI**, describe what you need and select a configured Pi model. **Generate** sends the prompt and relevant library metadata to that provider and may incur charges. Generation uses a fresh in-memory Pi session without workspace tools, project instructions, existing job skill bodies or task history. These calls are not included in task usage charts.

Review the proposed permissions, skill instructions and routes in the normal editors. Workflow generation reuses library definitions and can propose new agents and jobs. Save each dependency explicitly, then review and save the workflow. Cancel discards the remaining drafts; anything already saved remains in your global library. Generating does not launch a task.

The Pi package also includes `/skill:sinan-workflow`, `/skill:sinan-job` and `/skill:sinan-agent` for drafting JSON directly in a foreground Pi session. Those commands use your foreground session, not the dashboard’s isolated generator.

## Authoring a workflow

Create agents from a model, thinking level, allowed tools and optional skills. **Pi default** uses the model-specific thinking preference, then Pi’s global default, then Medium. Pi adjusts that level to the model’s capabilities. Choose an explicit supported level to override it. New tasks freeze the effective level; changing preferences later does not change their snapshots. Generation also uses Pi default.

Create jobs by writing or importing a Markdown skill and giving it named outcomes. Under **Jobs → Job types**, create reusable types with a name, description and palette color. Assign a type in each job’s settings; older jobs use General. Type colors are visual only. Drag from a named output on a job card to route that outcome. Agent descriptions do not supply instructions. The job skill should say how to choose the outcome and what to include in each handoff.

In **Workflows**, create a graph, assign an orchestrator in the **Workflow** tab and add placements. Select a card to open the **Job** tab. Assign an agent from the bottom library or the dropdown, then connect every outcome. Drag nodes or use the placement selector and coordinates. New placements, drags and coordinate edits snap to the 18-unit grid. Existing positions stay put until edited. Connect with handles or **Connect to**, select the outcome, and mark any return to an earlier job explicitly. Lines route around cards in the editor and live view. If a port is blocked by an overlapping card, move the cards apart. Click a connection (or **Adjust line** in the Job tab). Double-click a segment (or focus it and press Enter) to add a bend. Select a bend and use Delete or Backspace to remove it. Automatic routing still avoids cards. Drag a straight segment sideways or move a round bend handle in both directions. Arrow keys move a focused handle one grid step. Save the workflow to keep the route, or choose **Reset to automatic** for that connection. A card covering a saved bend temporarily overrides it. These adjustments never change execution order or outcomes.

A Decision may designate one unattended route. Connect terminal outcomes to **End**. It completes the task once required work finishes, regardless of the outcome name. Older Success nodes appear as End; existing Failure routes still stop dispatch and mark a run failed. Incomplete drafts can be saved; validate before running.

A worker selects one outcome. Every normal connection for it fires. Joins wait for all distinct predecessors, not all alternative wires. A Return restarts a previous placement with its prior inputs and feedback. Stale results remain in history but do not satisfy new joins. Each cross-agent job connection gets its own Markdown file per attempt. Same-agent jobs reuse their Pi session. Start, Decisions and endings use built-in records.

**Workflow: Auto** uses the project's selector agent to choose among valid workflows without workspace tools. An unclear match requires a choice. This is independent of **Mode**:

- **Always Ask** — propose recovery before acting. Normal workflow routes do not require confirmation.
- **Auto** — try one routine recovery per incident. Ask before changing the authorized route or assignment.
- **Persistent** — up to three automatic attempts per incident. The supervisor may propose a different assigned agent or skip an ordinary job through a declared forward outcome. Automatic retries and reassignments require the configured unattended tool permissions. Human Decisions wait unless the author supplied an unattended route.

The fourth distinct Return to one placement requires user intervention in all modes. Inspect the affected attempts before extending the limit. Persistent is not permission to run arbitrary new tools.

## Storage and operation

- `~/.sinan/{agents,jobs,types,workflows}/`: global JSON definitions; job instructions are Markdown files next to their job definitions. Changes apply to future tasks in **all projects**.
- `<project>/.sinan/settings.json`: project defaults, selector and recovery permissions. `<project>/.sinan/tasks/<id>/`: request, snapshot, execution state, Pi sessions, activity, attempt records and handoffs. Picked files are private copies; pasted paths are references. Task history remains until explicitly deleted.
- `<project>/.sinan/runner.json`: local runner connection details. Keep this file and dashboard links private. The dashboard binds to loopback. A nested ignore rule excludes new local records from Git; it cannot untrack files already committed. Transcripts and tool outputs may contain sensitive project data.
- One runner coordinates each canonical project directory. Read-only workers can run together. Shell, write and unknown tools require exclusive access. This is scheduling, **not a sandbox**. External programs, separate checkouts and other editors are not coordinated. Sinan does not create branches, switch workspaces or roll back changes.
- Costs use recorded Pi usage. When pricing cannot be established, the dashboard shows **Cost unavailable** and charts tokens instead of estimating a price.

### Troubleshooting

- **Older runner after an update:** refresh the dashboard. If the library warns that the runner is older, wait for active work to finish. Verify the process identified by the `pid` in this project’s `.sinan/runner.json` is its Sinan runner, stop that process, then reopen `/sinan`. Closing the tab or Pi alone does not restart a detached runner.
- **Cannot connect:** reopen `/sinan` from the project. A restarted runner has a new local link. If the chosen port is occupied by another process, resolve that conflict first. There is no system startup service; after a reboot or runner crash, reconnect to load saved work.
- **A job couldn’t finish:** check the cause above the recovery choices. **Retry with the same agent** repeats the job; **Choose another agent** uses an agent saved with this task. Check the replacement’s tools first. If the task is paused, queue the retry and then select **Resume**. **Skip this job** records it as skipped and immediately applies the outcome you select. Verify the destination and any required outputs before skipping.
- **Interrupted job:** inspect the last activity, affected files and any surviving external commands before authorizing recovery. If a result cannot be established, Sinan holds the attempt for reconciliation rather than blindly repeating a write.
- **Draft or missing model:** validate the workflow. In **Agents**, check the model and its provider together. If the saved model is unavailable, configure the provider in Pi and restart the runner, or explicitly choose a replacement. For unsupported thinking levels, choose **Pi default** or a supported override. Check referenced job skills and tools too. Reinitializing does not overwrite user edits.
- **Upgrading older runners:** after active tasks finish, restart all project runners before saving agents with **Pi default**. Older versions cannot read the new `"effort": "default"` setting.
- **Invalid result:** the worker gets one report-only correction. If that fails, review the incident and the job's outcome and handoff instructions.

## Verification

```sh
npm ci --ignore-scripts
# If Chromium is not installed at /usr/bin/chromium-browser:
npx playwright install chromium
npm run check
```

Alternatively set `CHROMIUM_PATH` to a compatible Chromium executable. `npm run check` builds the extension and dashboard with type checking and runs the Node, SDK, Chromium and offline package tests. Tests use disposable projects, local scripted providers and npm's install cache. They do not require a paid model. For the product requirements and the acceptance matrix see [SPEC.md](./SPEC.md) and [PLAN.md](./PLAN.md).

Integration verification targets Linux, Node.js 26, Pi 1.10.0 and Chromium. Real-provider behavior, live billing accuracy, macOS and Windows have not been verified. The test suite exercises interruption and replay protection; it cannot guarantee rollback or determine the effects of arbitrary external commands.
