// scripts/describe.mjs: the permission wording follows the recorded status, a granted permission must agree with
// PERMISSION.md before anything is written, the grantor is never taken from the author, and a curated CREDITS.md /
// PERMISSION.md is never mistaken for the sample's. Each test works on a copy of this repo's pack (MC_PACK_DIR).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { REPO_ROOT } from "./lib/pack-cards.mjs";

const SCRIPT = join(REPO_ROOT, "scripts", "describe.mjs");

/** A copy of the sample pack, renamed, with English and Spanish card pictures and no permission recorded. */
function fixture(id) {
  const root = mkdtempSync(join(tmpdir(), "describe-"));
  const pack = join(root, id);
  mkdirSync(pack);
  for (const entry of ["pack.json", "cards", "decks", "encounter-sets", "abilities", "CREDITS.md", "PERMISSION.md"])
    cpSync(join(REPO_ROOT, entry), join(pack, entry), { recursive: true });
  const path = join(pack, "pack.json");
  const json = JSON.parse(readFileSync(path, "utf8"));
  json.id = id;
  delete json.permission;
  writeFileSync(path, JSON.stringify(json, null, 2));
  const codes = readdirSync(join(pack, "cards")).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
  for (const lang of ["en", "es"]) {
    mkdirSync(join(pack, "cards", lang), { recursive: true });
    for (const code of codes) writeFileSync(join(pack, "cards", lang, `${code}.webp`), "x");
  }
  return { pack, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
const describe = (f, ...args) =>
  spawnSync(process.execPath, [SCRIPT, "--creator", "Bluefire", ...args], {
    encoding: "utf8",
    cwd: f.pack,
    env: { ...process.env, MC_PACK_DIR: f.pack },
  });
const submission = (f) => readFileSync(join(f.pack, "submission", `${JSON.parse(readFileSync(join(f.pack, "pack.json"), "utf8")).id}.yaml`), "utf8");
const GRANT = [
  "--permission-by", "Bluefire",
  "--permission-date", "2026-11-13",
  "--permission-evidence", "https://example.org/grant",
  "--permission-scope", "inclusion",
];

test("the sample's CREDITS.md and PERMISSION.md are replaced; pending permission is worded as pending", () => {
  const f = fixture("zz-pending");
  try {
    const out = describe(f, ...GRANT, "--permission-status", "pending", "--permission-languages", "en,es", "--write");
    assert.equal(out.status, 0, out.stderr);
    const text = readFileSync(join(f.pack, "PERMISSION.md"), "utf8");
    assert.match(text, /is pending: the pack is not submitted until it is granted/);
    assert.doesNotMatch(text, /gives permission/);
    // The draft submission cites no evidence for a grant that is not given.
    assert.match(submission(f), /^ {2}evidence: TODO/m);
  } finally {
    f.cleanup();
  }
});

test("the grantor is never taken from the author or a mod.json's author", () => {
  const f = fixture("zz-grantor");
  try {
    writeFileSync(join(f.pack, "mod.json"), JSON.stringify({ id: "zz-grantor", author: "Bluefire", permission: { status: "granted" } }));
    const out = describe(f, "--json");
    const pack = JSON.parse(JSON.parse(out.stdout).files["pack.json"]);
    assert.equal(pack.permission, undefined);
    assert.ok(JSON.parse(out.stdout).todos.some((t) => t.startsWith("permission.by")));
  } finally {
    f.cleanup();
  }
});

test("a grant that does not cover a shipped language writes nothing", () => {
  const f = fixture("zz-lang");
  try {
    const before = readFileSync(join(f.pack, "pack.json"), "utf8");
    const out = describe(f, ...GRANT, "--permission-status", "granted", "--permission-languages", "en", "--write");
    assert.equal(out.status, 2);
    assert.match(out.stderr, /lacks permission for es/);
    assert.equal(readFileSync(join(f.pack, "pack.json"), "utf8"), before);
  } finally {
    f.cleanup();
  }
});

test("a complete grant writes an affirmative statement and the evidence in the draft submission", () => {
  const f = fixture("zz-granted");
  try {
    const out = describe(f, ...GRANT, "--permission-status", "granted", "--permission-languages", "en,es", "--write");
    assert.equal(out.status, 0, out.stderr);
    assert.match(readFileSync(join(f.pack, "PERMISSION.md"), "utf8"), /Bluefire gives permission/);
    assert.match(submission(f), /^ {2}evidence: "https:\/\/example\.org\/grant"$/m);
  } finally {
    f.cleanup();
  }
});

test("a kept PERMISSION.md whose languages, scope or pack differ from a new grant writes nothing", () => {
  const f = fixture("zz-kept");
  try {
    const grant = [...GRANT, "--permission-status", "granted", "--permission-languages", "en,es"];
    // Write the generated file, then narrow what it records, and give the grant new evidence so it is checked again.
    assert.equal(describe(f, ...grant, "--write").status, 0);
    const path = join(f.pack, "PERMISSION.md");
    const generated = readFileSync(path, "utf8");
    const newGrant = grant.map((a) => (a === "https://example.org/grant" ? "https://example.org/again" : a));
    const regenerated = generated.replace("https://example.org/grant", "https://example.org/again");

    writeFileSync(path, regenerated.replace(/^- Languages: .*$/m, "- Languages: en"));
    assert.match(describe(f, ...newGrant, "--write").stderr, /Languages does not cover es/);

    writeFileSync(path, regenerated.replace(/^- Scope: .*$/m, "- Scope: inclusion only in English"));
    assert.match(describe(f, ...newGrant, "--write").stderr, /Scope is inclusion only in English/);

    writeFileSync(path, regenerated.replace(/gives permission for .+? to be distributed/, "gives permission for Another Pack to be distributed"));
    assert.match(describe(f, ...newGrant, "--write").stderr, /the grant is for Another Pack/);
    assert.equal(JSON.parse(readFileSync(join(f.pack, "pack.json"), "utf8")).permission.evidence, "https://example.org/grant");

    writeFileSync(path, regenerated);
    assert.equal(describe(f, ...newGrant, "--write").status, 0);
    assert.equal(JSON.parse(readFileSync(join(f.pack, "pack.json"), "utf8")).permission.evidence, "https://example.org/again");
  } finally {
    f.cleanup();
  }
});

test("a curated PERMISSION.md that mentions a sample pack is kept", () => {
  const f = fixture("zz-curated");
  try {
    const curated = "# Permission\n\nBluefire allows this pack, which began as a copy of the sample pack.\n";
    writeFileSync(join(f.pack, "PERMISSION.md"), curated);
    describe(f, ...GRANT, "--permission-status", "granted", "--permission-languages", "en,es", "--write");
    assert.equal(readFileSync(join(f.pack, "PERMISSION.md"), "utf8"), curated);
  } finally {
    f.cleanup();
  }
});

test("a grant changed to pending is refused while PERMISSION.md still asserts it", () => {
  const f = fixture("zz-withdrawn");
  try {
    const grant = [...GRANT, "--permission-languages", "en,es"];
    assert.equal(describe(f, ...grant, "--permission-status", "granted", "--write").status, 0);
    const manifest = join(f.pack, "pack.json");
    const before = readFileSync(manifest, "utf8");

    const out = describe(f, ...grant, "--permission-status", "pending", "--write");
    assert.equal(out.status, 2);
    assert.match(out.stderr, /PERMISSION\.md still records the grant as given/);
    assert.equal(readFileSync(manifest, "utf8"), before);

    const done = describe(f, ...grant, "--permission-status", "pending", "--write", "--force");
    assert.equal(done.status, 0, done.stderr);
    assert.match(readFileSync(join(f.pack, "PERMISSION.md"), "utf8"), /is pending/);
    assert.equal(JSON.parse(readFileSync(manifest, "utf8")).permission.status, "pending");
  } finally {
    f.cleanup();
  }
});

test("a translation added later is rechecked against the kept PERMISSION.md", () => {
  const f = fixture("zz-translation");
  try {
    const grant = [...GRANT, "--permission-status", "granted", "--permission-languages", "en,es"];
    rmSync(join(f.pack, "cards", "es"), { recursive: true, force: true });
    assert.equal(describe(f, ...grant, "--write").status, 0);
    const path = join(f.pack, "PERMISSION.md");
    writeFileSync(path, readFileSync(path, "utf8").replace(/^- Languages: .*$/m, "- Languages: en"));
    mkdirSync(join(f.pack, "cards", "es"));
    writeFileSync(join(f.pack, "cards", "es", "x.zz-translation.02.webp"), "x");
    const out = describe(f, ...grant, "--write");
    assert.equal(out.status, 2);
    assert.match(out.stderr, /Languages does not cover es, which the grant claims or the pack ships/);
  } finally {
    f.cleanup();
  }
});

test("alternate-art languages count as shipped", () => {
  const f = fixture("zz-altart");
  try {
    rmSync(join(f.pack, "cards", "es"), { recursive: true, force: true });
    mkdirSync(join(f.pack, "alt-art", "es"), { recursive: true });
    writeFileSync(join(f.pack, "alt-art", "es", "x.zz-altart.01a.webp"), "x");
    const out = describe(f, ...GRANT, "--permission-status", "granted", "--permission-languages", "en", "--write");
    assert.equal(out.status, 2);
    assert.match(out.stderr, /lacks permission for es/);
  } finally {
    f.cleanup();
  }
});

test("an unchanged grant still checks PERMISSION.md; a record in its own words is kept only as committed", () => {
  const f = fixture("zz-same");
  try {
    const grant = [...GRANT, "--permission-status", "granted", "--permission-languages", "en,es"];
    assert.equal(describe(f, ...grant, "--write").status, 0);
    const path = join(f.pack, "PERMISSION.md");
    const kept = readFileSync(path, "utf8");

    unlinkSync(path);
    const missing = describe(f, ...grant, "--write");
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /PERMISSION\.md is missing/);
    assert.equal(describe(f, ...grant, "--write", "--force").status, 0);
    assert.equal(existsSync(path), true);

    writeFileSync(path, kept.replace(/^- Status:.*$/m, "- Status: pending"));
    const pending = describe(f, ...grant, "--write");
    assert.equal(pending.status, 2);
    assert.match(pending.stderr, /records the grant as pending, but pack.json/);

    // A record in your own words: refused until accepted, or while it is the committed copy.
    const legacy = "# Permission\n\nBluefire allowed this pack on the Digital Discord server.\n";
    writeFileSync(path, legacy);
    const unreviewed = describe(f, ...grant, "--write");
    assert.equal(unreviewed.status, 2);
    assert.match(unreviewed.stderr, /not the copy last committed.*--accept-permission/);
    assert.equal(describe(f, ...grant, "--write", "--accept-permission").status, 0);
    assert.equal(readFileSync(path, "utf8"), legacy);

    const git = (...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.org", ...args], { cwd: f.pack });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "pack");
    assert.equal(describe(f, ...grant, "--write").status, 0);

    // Withdrawn in its own words: refused even with --accept-permission.
    writeFileSync(path, "# Permission\n\nBluefire's permission was withdrawn in 2026.\n");
    assert.equal(describe(f, ...grant, "--write", "--accept-permission").status, 2);
  } finally {
    f.cleanup();
  }
});

test("curated pack.json fields, authors and an existing hero picture mapping are kept", () => {
  const f = fixture("zz-curated-json");
  try {
    const path = join(f.pack, "pack.json");
    const json = JSON.parse(readFileSync(path, "utf8"));
    json.authors = ["Bluefire", "Hitch"];
    json.tags = ["custom-tag"];
    json.pictures = { hero: { "x.zz-curated-json.01a": "art/missing.webp" } };
    writeFileSync(path, JSON.stringify(json, null, 2));
    const out = JSON.parse(describe(f, "--json").stdout);
    const pack = JSON.parse(out.files["pack.json"]);
    assert.deepEqual(pack.authors, ["Bluefire", "Hitch"]);
    assert.deepEqual(pack.tags, ["custom-tag"]);
    assert.deepEqual(pack.pictures.hero, { "x.zz-curated-json.01a": "art/missing.webp" });
    assert.ok(out.todos.some((t) => /art\/missing\.webp not found/.test(t)));
  } finally {
    f.cleanup();
  }
});
