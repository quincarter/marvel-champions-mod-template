// The script-card skill's stub script: --review lists a named card's scripted abilities, so a script that does not
// match its card text or a ruling can be checked and corrected; without a card or ability it refuses. It runs on this
// repo's sample pack, or on a copy (MC_PACK_DIR).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { REPO_ROOT } from "./lib/pack-cards.mjs";

const SCRIPT = join(REPO_ROOT, ".agents", "skills", "script-card", "scripts", "stub.mjs");
const ID = JSON.parse(readFileSync(join(REPO_ROOT, "pack.json"), "utf8")).id;
const run = (env, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: { ...process.env, ...env } });

/** A copy of the pack with its own id, so the test does not depend on init-pack having run or not. */
function copy() {
  const root = mkdtempSync(join(tmpdir(), "stub-"));
  for (const entry of ["pack.json", "cards", "decks", "encounter-sets", "abilities", "CREDITS.md", "PERMISSION.md"])
    cpSync(join(REPO_ROOT, entry), join(root, entry), { recursive: true });
  return { root, env: { MC_PACK_DIR: root }, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("--review lists a card's scripted abilities with their text", () => {
  const f = copy();
  try {
    const out = run(f.env, "--review", "--card", `x.${ID}.02`);
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /scripted ability\(ies\) to review/);
    assert.ok(out.stdout.includes(`ids to review: x.${ID}.02.`), out.stdout);
    assert.match(out.stdout, /text: /);
  } finally {
    f.cleanup();
  }
});

test("--review --card with an alter-ego face code lists that face's abilities; an unknown code refuses", () => {
  const f = copy();
  try {
    const out = run(f.env, "--review", "--card", `x.${ID}.01b`);
    assert.equal(out.status, 0, out.stderr);
    assert.ok(out.stdout.includes(`x.${ID}.01b.`), out.stdout);
    const unknown = run(f.env, "--review", "--card", `x.${ID}.99`);
    assert.equal(unknown.status, 2);
    assert.match(unknown.stderr, /not a card or card face in this pack/);
  } finally {
    f.cleanup();
  }
});

test("--review without a card or ability refuses", () => {
  const out = run({}, "--review");
  assert.equal(out.status, 2);
  assert.match(out.stderr, /--review needs --card/);
});

test("a script under a single-quoted or computed key counts as scripted", () => {
  const f = copy();
  try {
    const path = join(f.root, "abilities", "index.ts");
    const source = readFileSync(path, "utf8");
    const id = /"(x\.[a-z0-9-]+\.02\.[a-z0-9-]+)"\s*:/.exec(source)?.[1];
    assert.ok(id, "the sample scripts card 02");
    writeFileSync(path, source.replace(`"${id}"`, `['${id}']`));
    assert.match(run(f.env, "--review", "--ability", id).stdout, /^1 scripted ability/m);
    assert.ok(!run(f.env).stdout.includes(id));
  } finally {
    f.cleanup();
  }
});
