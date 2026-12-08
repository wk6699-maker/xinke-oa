# Issue tracker: Local Markdown

Issues live as markdown files in `.scratch/`; specs start there and move to `docs/` once settled. See [Where documents live](#where-documents-live).

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`
- The spec is `.scratch/<feature-slug>/spec.md`
- Implementation issues are one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`, never a single combined tickets file
- Triage state is recorded as a `Status:` line near the top of each issue file (see `triage-labels.md` for the role strings)
- Comments and conversation history append to the bottom of the file under a `## Comments` heading

## File format

Every spec and every ticket declares its metadata as bare lines under the title — not bold, not HTML comments, so the deck tooling and agents can parse them without a markdown reader:

```markdown
# NN: Ticket title

Type: work
Status: ready-for-agent
Blocked by: 01, 02
```

- `Type` — `spec`, `work`, `research`, `prototype`, `grilling`, or `task`.
- `Status` — a triage role from `triage-labels.md`; wayfinder children use `claimed` / `resolved`.
- `Blocked by` — ticket numbers, or `none`. Omit it only when nothing blocks the ticket.

A ticket body has `## What to build` and `## Acceptance criteria` sections. A spec body has the seven `/to-spec` sections, in order. Files created by `deck_issue_create` also carry hidden `<!-- DSH-* -->` comment lines above the title; never write or edit those by hand.

## Where documents live

| What | Where | In git |
| --- | --- | --- |
| In-flight spec and tickets | `.scratch/<feature-slug>/` | yes, `.md` only |
| Exploration map | `.scratch/<effort>/map.md` | yes |
| Research notes | `.scratch/<feature-slug>/research/` | yes |
| Probe scripts, scratch output | anywhere else under `.scratch/` | no |
| Settled spec | `docs/*-spec.md` | yes |
| Plan, review, audit | `docs/*-plan-*.md`, `docs/*-review-*.md` | yes |

The split is "still moving" versus "settled". When a feature lands, a spec that is now settled moves to `docs/` and is registered in `docs/README.md`; its tickets stay in `.scratch/` as the decision record, because `docs/` cites their paths as evidence.

## Tooling note

The deck backend scans the main checkout's `.scratch/` only; tickets written inside a worktree become visible once merged. Prefer `deck_issue_create`, which maintains numbering and the hidden header comments. When writing by hand, follow the format above.

## When a skill says "publish to the issue tracker"

Create a new file under `.scratch/<feature-slug>/` (creating the directory if needed).

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. The user will normally pass the path or the issue number directly.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a file with one **child** file per ticket.

- **Map**: `.scratch/<effort>/map.md` (the Notes / Decisions-so-far / Fog body).
- **Child ticket**: `.scratch/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type (`research`/`prototype`/`grilling`/`task`); a `Status:` line records `claimed`/`resolved`.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every file it lists is `resolved`.
- **Frontier**: scan `.scratch/<effort>/issues/` for files that are open, unblocked, and unclaimed; first by number wins.
- **Claim**: set `Status: claimed` and save before any work.
- **Resolve**: append the answer under an `## Answer` heading, set `Status: resolved`, then append a context pointer (gist + link) to the map's Decisions-so-far in `map.md`.
