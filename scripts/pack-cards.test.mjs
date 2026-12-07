// The skills' shared helper (scripts/lib/pack-cards.mjs): the parsers read mc-pack's output, and scriptedIds finds
// every way of writing an ability key while ignoring comments.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseValidate, scriptedIds, unscriptedId } from "./lib/pack-cards.mjs";

test("parseValidate: problems, unscripted abilities and the summary", () => {
  const out = [
    "my-hero@1.0.0: invalid",
    "1 problem:",
    "  cards/x.my-hero.02.json: missing cost",
    "1 unscripted ability:",
    '  cards/x.my-hero.03.json: ability "x.my-hero.03.response" is defined by neither the pack nor the base game',
  ].join("\n");
  const parsed = parseValidate(out);
  assert.equal(parsed.summary, "my-hero@1.0.0: invalid");
  assert.deepEqual(parsed.defects, [{ path: "cards/x.my-hero.02.json", message: "missing cost" }]);
  assert.equal(unscriptedId(parsed.unscripted[0]), "x.my-hero.03.response");
});

test("scriptedIds: quoted and computed keys count, comments never do", () => {
  const root = mkdtempSync(join(tmpdir(), "keys-"));
  try {
    mkdirSync(join(root, "abilities"));
    writeFileSync(
      join(root, "abilities", "index.ts"),
      [
        "export default defineAbilities({",
        '  "x.my-hero.01a.double": response(),',
        "  'x.my-hero.02.single': action(),",
        '  ["x.my-hero.03.computed"]: action(),',
        "  // TODO(script-card): x.my-hero.04.todo",
        '  /* "x.my-hero.05.block": action(), */',
        "});",
      ].join("\n"),
    );
    assert.deepEqual([...scriptedIds(root)].sort(), ["x.my-hero.01a.double", "x.my-hero.02.single", "x.my-hero.03.computed"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
