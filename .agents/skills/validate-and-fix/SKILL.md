---
name: validate-and-fix
description: Run the pack's validate (with its typecheck) and test steps and get one compact list of issues with hints, then fix the mechanical ones. Use after any change to cards, abilities, decks or pack.json, before committing, and when CI fails.
---

# Validate and fix

Do not run `npm run validate` and `npm test` by hand and read their raw output. Run the script: it runs both and
prints a short, grouped list with a pointer to the explanation of each issue.

## 1. Run the script

```bash
node .agents/skills/validate-and-fix/scripts/check.mjs            # validate (typecheck included), test (1 game per deck)
node .agents/skills/validate-and-fix/scripts/check.mjs --no-test  # skip the games while editing (the result is Partial, exit 1)
node .agents/skills/validate-and-fix/scripts/check.mjs --json     # machine-readable
node .agents/skills/validate-and-fix/scripts/check.mjs --publish  # registry readiness (the games run as the registry runs them)
```

Without `--publish` a pass is a local authoring pass only. `--publish` first runs what the registry refuses before it
runs any of a submitted pack's code, as a `registry` step: a `pack.json` id that is not a pack id, a `DRAFT` file (which
`mc-pack validate --publish` alone would pass), and any pack in `requires.packs` (the registry takes a pack that
requires another only when both are kept in the registry). When the step fails, the pack's code is never run:
`validate`, `test` and `build` are reported as skipped. Then `validate` runs with `--publish` (the creator's grant
must be recorded), and after the games `--publish` builds the zip as the registry does (`mc-pack build` into a
temporary folder; `build/` is not touched). With `--publish` the games run exactly as the registry runs them
(`mc-pack test .`, the SDK's own game count; `--games` is ignored). Only a full `--publish` pass (games and build
included) means the pack is ready to tag; the submit-pack skill checks the tag, the release and the registry file
after that. Any skipped step, `--no-test` included, ends as **Partial** and exits 1, with or without `--publish`: a
pass without games is never reported as passing.

Output: one section per step (`validate`, `test`) with `[problem]`, `[unscripted]`, `[game]` and `[untested]`
lines. A broken pack is not played, so `test` is skipped when the others fail. Exit code 0 only when everything passes
(unscripted abilities count as failing).

## 2. What you do after

Handle the lines by kind, fixing, re-running, until clean:

- `[problem]`: mechanical, fix it. The `->` hint points into `docs/validation-errors.md`; the field shapes are in
  `docs/card-json.md`. Wrong code prefixes, missing fields, keyword shapes, encounter set records, stale
  `requires.dslFeatures` (delete it, the build writes it).
- A `[problem]` on an `abilities/` path is a TypeScript error in a script (validate type-checks them). Check the builder's signature in `docs/dsl-reference-generated.md` and a
  recipe in `docs/recipes.md`. Fix the call; do not cast the error away.
- `[unscripted]`: not a fix. Hand them to the script-card skill.
- `uses DSL feature ... which this game version lacks`: run `npm install @champions-digital-game/mod-sdk@latest` and
  re-run (commit `package.json` and `package-lock.json` with the upgrade); if it persists it is a DSL gap, report it
  (AGENTS.md).
- `[untested]`: a scripted card no game played or revealed. Its script loaded but never ran, so it is unverified:
  check it against its precedent's engine test (the ability-scripter agent's step 5) and list it as unverified in the
  pull request. A pass with `[untested]` lines is not proof the scripts work. More games (`--games 3`) may reach it.
- `[game]`: a headless game failed. Find the card involved, re-read its text against its script and report; do not
  delete cards or weaken the deck to pass.

Never edit printed card text, `files`, `totalBytes` or `requires.dslFeatures` to make a check pass, and do not use
`--allow-unscripted` to claim success.
