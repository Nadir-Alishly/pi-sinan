---
name: sinan-agent
description: Draft a reusable Sinan agent from a role description. Use when creating an agent for a Sinan workflow.
---

Return one JSON object for review. Do not write files or run the proposed agent.

1. Choose a new lowercase kebab-case ID (1–80 characters), a short name and a one-sentence description for the human reviewer. Instructions belong in job skills, not in the agent.
2. Copy `provider` and `model` from the supplied model. Set `effort` to `"default"` to follow Pi unless the user explicitly requests an override from the supplied model’s `levels`. If no model was supplied, ask for the provider and model ID first.
3. List only available skill names and the minimum tools needed. Prefer read-only tools. Leave tools empty for a supervisor. Only propose shell or write tools when the requested role needs them. Use empty arrays for absent permissions.

Output shape: `{"id":"reviewer","name":"Reviewer","description":"Checks changes against acceptance criteria.","provider":"...","model":"...","effort":"default","skills":[],"tools":["read"]}`. Return raw JSON without a code fence.
