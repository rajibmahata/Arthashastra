# Runbook: how a milestone is run

The main Claude session is the orchestrator (CLAUDE.md: the main session orchestrates). Subagents cannot start other subagents, so all delegation goes through it.

1. Plan: `docs/plans/Mx.md` from the build plan row. The `solution-architect` checks it for large changes.
2. Build: the lead and support agents named in docs/10 (client-core, frontend, backend, mobile ...), tests first.
3. Gate: `make lint`, `make test`, `make security`, browser tests, plus `make perf` / `make zap` when relevant. Failures are fixed, not noted.
4. Review: `code-reviewer` on the diff (APPROVED or CHANGES REQUESTED).
5. Validate: `product-owner` on the plan, report and diff. It returns a verdict and an OWNER UPDATE.
6. Report to the owner: the OWNER UPDATE, plus every ESCALATION as a question.
7. Push, PR and merge only when the owner says so.

What the product owner agent may decide alone: accept, accept with follow-ups, reject, order small fixes.
What it must hand to the owner: see the Escalate list in `.claude/agents/product-owner.md`.

Limits: a session can only report to the owner while it is running; it cannot wake itself up later. For updates when the owner is away, a scheduled task (`/schedule`) or a push notification can be added, with the owner's say-so.
