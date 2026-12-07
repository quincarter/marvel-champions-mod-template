// The validate-and-fix skill's check script: --publish runs the registry's preflight on the pack (its id, no DRAFT
// file, no other pack in requires.packs) before anything else, so a pack the registry refuses is never run and never
// reported as ready; a skipped step is partial, never a pass. A stand-in mc-pack (MC_PACK_CLI) records what ran.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { REPO_ROOT } from "./lib/pack-cards.mjs";

const SCRIPT = join(REPO_ROOT, ".agents", "skills", "validate-and-fix", "scripts", "check.mjs");

/** A copy of this repo's pack, changed by `change(pack)`. */
function copyOfPack(change = () => {}) {
  const root = mkdtempSync(join(tmpdir(), "check-"));
  const pack = join(root, "pack");
  for (const entry of ["pack.json", "cards", "decks", "encounter-sets", "abilities", "CREDITS.md", "PERMISSION.md"])
    cpSync(join(REPO_ROOT, entry), join(pack, entry), { recursive: true });
  change(pack);
  return { root, pack, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/**
 * Runs check.mjs with a stand-in mc-pack that only records that it was called, so a test sees whether pack code ran.
 * Its build writes a pack.json to --out, unless MC_FAKE_BUILD is "fail" (it exits 1).
 */
function check(f, env, ...args) {
  const cli = join(f.root, "fake-mc-pack.mjs");
  const marker = join(f.root, "mc-pack-was-run");
  writeFileSync(
    cli,
    [
      'import { appendFileSync, writeFileSync } from "node:fs";',
      'import { join } from "node:path";',
      `appendFileSync(${JSON.stringify(marker)}, process.argv[2] + "\\n");`,
      `appendFileSync(${JSON.stringify(marker + ".args")}, process.argv.slice(2).join(" ") + "\\n");`,
      'if (process.argv[2] === "build") {',
      '  if (process.env.MC_FAKE_BUILD === "fail") { console.error("build broke"); process.exit(1); }',
      '  writeFileSync(join(process.argv[process.argv.indexOf("--out") + 1], "pack.json"), JSON.stringify({ id: "x" }));',
      '  console.log("  1 bytes, sha256 00");',
      '} else console.log("@x: valid");',
      "",
    ].join("\n"),
  );
  rmSync(marker, { force: true });
  const out = spawnSync(process.execPath, [SCRIPT, "--json", ...args], {
    encoding: "utf8",
    env: { ...process.env, MC_PACK_CLI: cli, MC_PACK_DIR: f.pack, ...env },
  });
  return { out, ran: existsSync(marker) ? readFileSync(marker, "utf8").trim().split(/\r?\n/) : [] };
}
const json = (out) => JSON.parse(out.stdout);
const steps = (out) => json(out).steps.map((s) => `${s.name}:${s.status}`);

test("without --publish there is no registry step; --no-test is partial, not a pass", () => {
  const f = copyOfPack((pack) => writeFileSync(join(pack, "DRAFT"), "unfinished\n"));
  try {
    const { out, ran } = check(f, {}, "--no-test");
    assert.equal(json(out).steps.find((s) => s.name === "registry"), undefined);
    assert.deepEqual(ran, ["validate"]);
    assert.equal(json(out).result, "partial");
    assert.equal(out.status, 1);
    const played = check(f, {});
    assert.equal(json(played.out).result, "local");
    assert.equal(played.out.status, 0);
  } finally {
    f.cleanup();
  }
});

test("--publish: a ready pack is registry-ready, with the games as the registry plays them", () => {
  const f = copyOfPack();
  try {
    const { out, ran } = check(f, {}, "--publish", "--games", "5");
    assert.deepEqual(ran, ["validate", "test", "build"]);
    assert.match(readFileSync(join(f.root, "mc-pack-was-run.args"), "utf8"), /^validate \. --publish$/m);
    assert.match(readFileSync(join(f.root, "mc-pack-was-run.args"), "utf8"), /^test \.$/m);
    assert.deepEqual(steps(out), ["registry:ok", "validate:ok", "test:ok", "build:ok"]);
    assert.equal(json(out).result, "registry-ready");
    assert.equal(out.status, 0);
  } finally {
    f.cleanup();
  }
});

test("--publish --no-test is only partial; a failed build is not ready", () => {
  const f = copyOfPack();
  try {
    const partial = check(f, {}, "--publish", "--no-test");
    assert.equal(json(partial.out).result, "partial");
    assert.equal(partial.out.status, 1);
    const broken = check(f, { MC_FAKE_BUILD: "fail" }, "--publish");
    assert.equal(json(broken.out).result, "fail");
    assert.equal(json(broken.out).steps.find((s) => s.name === "build").status, "fail");
  } finally {
    f.cleanup();
  }
});

test("--publish refuses, without running it, a pack the registry refuses", () => {
  const withJson = (edit) => (pack) => {
    const path = join(pack, "pack.json");
    writeFileSync(path, JSON.stringify(edit(JSON.parse(readFileSync(path, "utf8")))));
  };
  const cases = [
    ["DRAFT", (pack) => writeFileSync(join(pack, "DRAFT"), "unfinished\n"), /DRAFT file/],
    ["requires", withJson((j) => ({ ...j, requires: { ...j.requires, packs: ["other"] } })), /requires other packs \(other\)/],
    ["requires shape", withJson((j) => ({ ...j, requires: { ...j.requires, packs: "other" } })), /must be a list/],
    ["id", withJson((j) => ({ ...j, id: "Not An Id" })), /is not a pack id/],
  ];
  for (const [name, change, message] of cases) {
    const f = copyOfPack(change);
    try {
      const { out, ran } = check(f, {}, "--publish");
      assert.equal(out.status, 1, name);
      assert.deepEqual(ran, [], name);
      assert.deepEqual(steps(out), ["registry:fail", "validate:skipped", "test:skipped", "build:skipped"], name);
      assert.match(json(out).steps[0].problems.map((p) => p.message).join("\n"), message, name);
    } finally {
      f.cleanup();
    }
  }
});
