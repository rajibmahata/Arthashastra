# Arthashastra starter pack (RajibLabs)

Spec and Claude Code setup for the Arthashastra personal finance app. No application code yet: Claude Code builds it milestone by milestone.

## Start

1. Copy the contents of this folder into the root of https://github.com/rajibmahata/Arthashastra and commit.
2. Open the folder in Claude Code. It reads CLAUDE.md automatically; subagents load from `.claude/agents/`, skills from `.claude/skills/`.
3. First prompt:

```
Read CLAUDE.md and every file in docs/. List any contradictions or missing information, then start Milestone M0 from docs/10-BUILD-PLAN.md using the prompt template there.
```

4. Before M4, M5, M8, M10 and M11, provide the items in the table "Information the owner must provide" in docs/10-BUILD-PLAN.md.

## Contents

| Path | What |
| --- | --- |
| CLAUDE.md | Project rules, stack, layout, commands, working method |
| docs/01 to 11 | PRD, architecture, data model, API, agent runtime, classification rules, security, QA plan, acceptance criteria, build plan, UI spec |
| .claude/agents/ | 14 subagents (the AI workforce) |
| .claude/skills/ | 11 project skills (incl. stitch-to-expo, device-agent, local-first-change) |
| design/stitch/ | Stitch screens (HTML), Arthashastra design system, reference renders |
| docs/progress.md | Progress log (Claude Code appends) |
