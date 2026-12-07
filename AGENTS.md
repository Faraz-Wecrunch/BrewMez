# BrewMez project instructions

- At the start of every session, load the `brewmez-chunk` skill and follow it before making changes.
- Progress lives in `IMPLEMENTATION_STATUS.md`; the binding specification is
  `Coffee Ordering Platform Technical Spec (MVP First).md`.
- Keep context small: run `npm run status` for the current state instead of reading the status file,
  and read only the pending chunk line in spec section 14. Never read either file end to end, and
  never read `package-lock.json`, `test-results/` or the full `openapi.json`.
- Work one section-14 chunk at a time and update the status file at the end of each chunk.
- Before claiming a chunk is done: `npm run typecheck`, `npm test`, `npm run openapi:check`.
