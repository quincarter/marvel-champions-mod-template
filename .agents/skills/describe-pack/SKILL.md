---
name: describe-pack
description: Draft the pack's metadata (pack.json, CREDITS.md, PERMISSION.md, a draft registry yaml) from the finished cards with the describe helper, then fill the TODOs by asking the creator. Use when the cards are done and the pack needs its description, credits or permission, or when mapping a community mod.json.
---

# Describe the pack

The helper (`scripts/describe.mjs`, also `npm run describe`) drafts everything derivable from the repo. You ask only
for what it cannot know.

## 1. Run the script

```bash
node .agents/skills/describe-pack/scripts/describe.mjs           # compact summary and the TODO list
node .agents/skills/describe-pack/scripts/describe.mjs --full    # also print the drafted files
```

It prints what was found (cards by type, heroes, decks, scenarios, picture languages, a `mod.json` if present) and the
TODOs: creator, permission (status, who, date, evidence, scope, languages), template credit, translators,
`requires.app`, the registry repo and commit.

## 2. What you do after

1. Ask the creator for each fact the TODOs list, in one short batch. Never invent permission, a date or evidence. If
   the creator did not make the cards, the author's permission is required.
2. Re-run with the answers as flags, then write:

```bash
node .agents/skills/describe-pack/scripts/describe.mjs --creator "Name" --permission-status granted \
  --permission-by "Name" --permission-date 2026-11-11 --permission-evidence "https://..." \
  --permission-scope "inclusion and translation" --permission-languages en,es --template-credit "Hitch" \
  --translator es="Name" --repo https://github.com/you/pack --write
```

   (`--mod path/to/mod.json` reads a community `mod.json`; the field mapping is in `docs/pack-metadata.md`.)
   `--permission-status granted` only when the creator told you permission was given and gave you the evidence;
   otherwise `--permission-status pending --permission-note "what is missing"`, and the pack is not submitted.
3. Proofread the generated `description` (it is the store's text) and `CREDITS.md`; improve wording, keep facts.
   Replace any remaining `TODO:` in `CREDITS.md` (where the art comes from, who wrote the scripts) with the creator's
   answers.
4. Run the validate-and-fix skill with `--publish`. When ready to publish, use the submit-pack skill.

How `--write` treats the permission:

- The grantor (`permission.by`) is never taken from the author or a `mod.json`'s `author`: they can be different
  people. Pending permission is worded as pending in `PERMISSION.md`, never as given, and the draft
  `submission/<id>.yaml` cites evidence only for a granted permission.
- A granted permission that is new or changed (or a pack that now ships a language the grant does not list) must
  agree with `PERMISSION.md` field by field: status granted, this grantor for this pack, scope, date, evidence, and
  languages covering every language the pack ships (card pictures, alternate art and the card text's language).
  Otherwise `--write` writes nothing, names each conflict and exits 2.
- An unchanged grant is checked too: a `PERMISSION.md` in the generated form field by field; one in the creator's
  own words is kept as it is while it and `pack.json`'s permission are exactly as last committed, and otherwise needs
  `--accept-permission` once you have read it against the grant. A missing `PERMISSION.md`, or one that reads as
  pending or withdrawn, is refused (`--force` regenerates it from `pack.json`'s grant).
- A grant changed from granted to pending is refused while `PERMISSION.md` still asserts it.
- Curated `pack.json` fields (tags, cover, settings, achievements, ...), every author, an existing hero picture
  mapping and alternate-art mapping are kept. A `CREDITS.md` or `PERMISSION.md` with lines written by hand is kept;
  only the sample's own files, or a draft whose hand-written lines are all still in the new draft, are replaced.
