---
name: BrewMez Pending Chunk
description: Use at the start of every BrewMez session, and whenever asked "what's next", "continue", or "where are we". Detects the current and pending build chunk from IMPLEMENTATION_STATUS.md, verifies it against the repository and spec, loads the spec sections and files that chunk needs, and reports a short plan before changing code.
---

# BrewMez pending chunk

Project root: `D:\Work\BrewMez`.

## Required context

Read these before deciding anything:

1. `IMPLEMENTATION_STATUS.md` — progress source of truth: Done, Next, decisions, open
   questions, rollback notes, environment notes.
2. `Coffee Ordering Platform Technical Spec (MVP First).md` — binding build spec:
   - section 14 for the chunk list, each chunk's **Done when** and **Load** lines;
   - section 16.13 for chunk additions;
   - any section 16 item that names the chunk;
   - only the numbered sections in that chunk's **Load** line.
3. `docs/pulse-seed-data.md` — only when the chunk touches the menu, seed or branch settings
   (chunk 3 onward).

Do not read the whole spec when a few sections answer the question.

## Detect the pending chunk

1. Read the status header: `Last updated`, `Current chunk`, `Next`.
2. Read `## Done`, `## Next`, `## Decisions that differ from the spec`, `## Open questions`.
3. Read section 14 and find the pending chunk. Capture its title, **Done when** list and
   **Load** list.
4. Verify the status is not stale. Cheap evidence, no writes:
   - `apps/api/src/db/migrations/` — highest migration number present.
   - `packages/shared/openapi/openapi.json` and `packages/shared/src/openapi/` — contract state.
   - files the chunk says it builds (for chunk 2, for example, `apps/api/src/modules/auth/`
     and `apps/api/scripts/create-owner.ts`).
   - root `package.json` scripts for the commands that must exist.
5. If the status file and the repository disagree, report the drift. Do not silently trust
   either one, and ask before editing the status.

## Report before building

Give a short report:

- **Current:** chunk N — title, with the evidence used.
- **Pending:** chunk N — title.
- **Done when:** the exact checklist from section 14.
- **Spec to load:** the chunk's **Load** sections plus applicable 16.x items.
- **Repo evidence:** what exists and what is missing.
- **Needed from the user:** decisions or confirmations that block this chunk.
- **Proposed first action.**

Then wait for approval. If the user's message already says continue, next, build, or implement,
report briefly and proceed. Never start a later chunk early.

## While building

- Follow the spec exactly. When it conflicts, use the decision recorded in
  `IMPLEMENTATION_STATUS.md` and log any new contradiction there.
- Money is an integer in minor units everywhere. Prices are calculated on the server only.
- No ORM: `pg` plus repository functions written as SQL; every query filters by tenant context.
- Migrations are plain SQL, numbered in order, and up-only. Record a rollback note in the status
  file when the schema changes.
- Add every new endpoint to the OpenAPI registry, then run `npm run openapi:generate`.
- Add or update tests for the chunk's **Done when** list.

## Finish a chunk

1. Run `npm run typecheck`, `npm test`, and `npm run openapi:check`.
2. Update `IMPLEMENTATION_STATUS.md`: Done, Next, decisions, open questions, and rollback notes
   if schema changed.
3. Report the done-when items and the next pending chunk.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run migrate` | apply pending migrations to the dev database |
| `npm run typecheck` | typecheck every workspace |
| `npm test` | run all tests (recreates `brewmez_test`) |
| `npm run openapi:generate` | regenerate `packages/shared/openapi/openapi.json` |
| `npm run openapi:check` | fail if the committed contract is stale |
| `npm run dev` | start the API on port 3000 |
