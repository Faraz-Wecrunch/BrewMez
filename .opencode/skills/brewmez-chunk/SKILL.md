---
name: BrewMez Pending Chunk
description: Use at the start of every BrewMez session, and whenever asked "what's next", "continue", or "where are we". Detects the current and pending build chunk from IMPLEMENTATION_STATUS.md, verifies it against the repository and spec, loads the spec sections and files that chunk needs, and reports a short plan before changing code.
---

# BrewMez pending chunk

Project root: `D:\Work\BrewMez`.

## Start cheap

The start-of-session report must cost roughly 2-3k tokens, not 100k. Read only these pieces:

1. Run `npm run status`. It prints the header, the `## Next` block, the `## Open questions` block
   and the pending chunk's line from spec section 14 (about 300 tokens). If the script is missing,
   read those same pieces with `grep` plus a short offset.
2. Add the `Load` sections and any `### 16.x` item that names the chunk.
3. One evidence command (below).

Never read at the start:

- `IMPLEMENTATION_STATUS.md` end to end. `## Done` is a long historical log; grep a chunk
  heading only when you need to verify one claim.
- The spec end to end. Read only the chunk's **Load** sections, by heading, when you build.
- `package-lock.json`, `test-results/`, `node_modules`, the full `openapi.json`, or source files
  just to get oriented.

Files already in context are not read again.

## Detect the pending chunk

1. Run `npm run status` and use its output as the state.
2. Grep section 14 for the pending chunk. Capture its title, **Done when** list and **Load** list.
3. Verify the status is not stale with one compact command, no writes:

   ```powershell
   git status --short
   Get-ChildItem apps/api/src/modules -Name
   ```

   Also check the highest migration in `apps/api/src/db/migrations/` and that
   `packages/shared/openapi/openapi.json` exists. Any deeper check waits until the build.
4. If the status file and the repository disagree, report the drift. Do not silently trust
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

- Read the chunk's **Load** sections now, one heading at a time, not the whole spec.
- Follow the spec exactly. When it conflicts, use the decision recorded in
  `IMPLEMENTATION_STATUS.md` and log any new contradiction there.
- Money is an integer in minor units everywhere. Prices are calculated on the server only.
- No ORM: `pg` plus repository functions written as SQL; every query filters by tenant context.
- Migrations are plain SQL, numbered in order, and up-only. Record a rollback note in the status
  file when the schema changes.
- Add every new endpoint to the OpenAPI registry, then run `npm run openapi:generate`.
- Add or update tests for the chunk's **Done when** list.
- Read a file only when you are about to change it; use `grep` and `read` with offsets instead of
  loading whole files.

## Finish a chunk

1. Run `npm run typecheck`, `npm test`, and `npm run openapi:check`.
2. Update `IMPLEMENTATION_STATUS.md`: Done, Next, decisions, open questions, and rollback notes
   if schema changed.
3. Report the done-when items and the next pending chunk.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run status` | print only the current state: header, Next, open questions, pending chunk |
| `npm run migrate` | apply pending migrations to the dev database |
| `npm run typecheck` | typecheck every workspace |
| `npm test` | run all tests (recreates `brewmez_test`) |
| `npm run openapi:generate` | regenerate `packages/shared/openapi/openapi.json` |
| `npm run openapi:check` | fail if the committed contract is stale |
| `npm run dev` | start the API on port 3000 |
