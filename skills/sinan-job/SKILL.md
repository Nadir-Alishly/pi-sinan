---
name: sinan-job
description: Draft a Sinan job, its Markdown skill and named outcomes. Use when defining a reusable unit of workflow work.
---

Return one JSON object for review, without writing files or doing the job.

1. Give the job a new lowercase kebab-case ID (1–80 characters), short name and purpose. Choose an existing job type ID, using `general` if uncertain.
2. Define one or more distinct, concise outcomes. Make the criteria for choosing exactly one explicit. Outcomes are routes, not a data schema.
3. Write `skill` as a self-contained Markdown string: inputs to inspect, steps, verification, outcome criteria and the evidence to include in each required handoff. Tell the worker to report uncertainties rather than invent missing information. Sinan handles handoff paths and the final report format. Assignments and permissions belong to workflow placements and agents.

Output shape: `{"id":"verify","name":"Verify","description":"Check the result.","type":"general","outcomes":["pass","revise"],"skill":"# Verify\n..."}`. Return raw JSON without a code fence.
