#!/usr/bin/env node
// Runs the pack's checks and prints one compact list of issues, each with a hint to the part of
// docs/validation-errors.md that explains it, instead of pages of raw output.
//
//   node .agents/skills/validate-and-fix/scripts/check.mjs [--publish] [--no-test] [--games 1] [--json]
//
// Steps: `mc-pack validate . [--publish]` (which also type-checks abilities/ since SDK 0.53), then
// `mc-pack test . --games <n>` (skipped with --no-test, and when validate fails, since a broken pack is not played),
// with the SDK package.json pins. Exit 0 when all pass (unscripted abilities count as a failure), 1 otherwise; a
// skipped step (--no-test) is a partial result and exits 1 too.
//
// --publish is the registry-ready check, not just validate's flag: it first runs the registry's preflight on the pack
// itself, before any pack code, and reports it as the "registry" step: pack.json's id, no DRAFT file, and no other
// pack in `requires.packs` (the registry refuses a submitted pack that requires another, for now). Nothing of the pack
// runs unless that passes. Then, after validate and test, it builds the zip as the registry does (`mc-pack build .
// --out <a temporary folder>`; build/ is left as it is). Only all four passing is registry-ready. Without --publish
// the result is a local authoring pass only, and says so. The submit-pack skill checks the rest (the tag, the release
// zip, the git remote) once the pack is tagged.
//
// Coverage: the test step reads which of the pack's cards the games played or revealed (mc-pack test prints them) and
// lists every scripted card they never reached as `[untested]`. A smoke game proves a script loads and plays without
// breaking, not that it does what its card says: an untested card is reported as unverified, never as passing.
import { abilityIndex, clip, parseValidate, readCards, readJson, run, unscriptedId, usePack } from "../../../../scripts/lib/pack-cards.mjs";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const argv = usePack(process.argv.slice(2));
const publish = argv.includes("--publish");
const json = argv.includes("--json");
const noTest = argv.includes("--no-test");
const games = argv.includes("--games") ? argv[argv.indexOf("--games") + 1] : "1";
// --publish plays the games exactly as the registry does (`mc-pack test .`, the SDK's own game count), so a pack that
// would fail a later game there never passes here; --games applies to local passes only.
const testArgs = publish ? ["test", "."] : ["test", ".", "--games", games];
if (publish && argv.includes("--games")) console.error("--games is ignored with --publish: the games run as the registry runs them.");

const DOC = "docs/validation-errors.md";
const HINTS = [
  [/card code must start with|card code must be|card code is used/, `${DOC}#card-and-id-errors`],
  [/ability id|names a card number/, `${DOC}#card-and-id-errors`],
  [/is in neither the pack nor the base game/, `${DOC}#card-and-id-errors`],
  [/keyword|uses keyword|hinder/, `${DOC}#card-and-id-errors (keyword table: docs/card-json.md)`],
  [/missing |must be |needs |must have/, `${DOC}#card-and-id-errors (fields: docs/card-json.md)`],
  [/DSL feature/, `${DOC}#uses-dsl-feature--which-this-game-version-lacks`],
  [/encounter set|nemesis|scenario id|deck id|packCode/, `${DOC}#encounter-sets-decks-scenarios`],
  [/pack\.json|permission|languages|altArt|pictures|CREDITS|PERMISSION|listed|sha256|unsafe file/, `${DOC}#packjson-art-and-permission`],
  [/could not be checked/, `${DOC}#card-and-id-errors (wrong shape: compare with docs/card-json.md)`],
];
const hintFor = (message) => HINTS.find(([re]) => re.test(message))?.[1] ?? DOC;

const report = { steps: [] };
const step = (name, status, extra = {}) => report.steps.push({ name, status, ...extra });

// 0. registry preflight (--publish): what the registry refuses before it runs any of a submitted pack's code.
if (publish) {
  const pack = readJson("pack.json");
  const problems = [];
  if (typeof pack.id !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(pack.id) || pack.id.length > 64)
    problems.push({ path: "pack.json", message: `id ${JSON.stringify(pack.id)} is not a pack id (lowercase letters, digits and single dashes)` });
  if (existsSync("DRAFT")) problems.push({ path: "DRAFT", message: "the pack has a DRAFT file: it is not ready to publish (delete it when it is)" });
  const required = pack.requires?.packs ?? [];
  if (!Array.isArray(required)) problems.push({ path: "pack.json", message: "requires.packs must be a list of pack ids" });
  else if (required.length > 0)
    problems.push({
      path: "pack.json",
      message: `requires other packs (${required.join(", ")}): the registry refuses a submitted pack that needs another pack, for now`,
    });
  step("registry", problems.length > 0 ? "fail" : "ok", {
    problems: problems.map((p) => ({ ...p, hint: "SUBMITTING.md; the registry's CONTRIBUTING.md" })),
  });
}

// A pack the registry refuses is never run: the registry refuses it before any of its code loads, and so does this.
if (publish && report.steps[0].status !== "ok") {
  const why = "the registry preflight failed";
  step("validate", "skipped", { reason: `${why}; the registry would not run this pack` });
  step("test", "skipped", { reason: why });
  step("build", "skipped", { reason: why });
  printAndExit();
}

// 1. validate
const validated = run("mc-pack", ["validate", ".", ...(publish ? ["--publish"] : [])]);
const { defects, unscripted, summary } = parseValidate(`${validated.stdout}\n${validated.stderr}`);
const index = abilityIndex(readCards());
const unscriptedList = unscripted.map((issue) => {
  const id = unscriptedId(issue);
  const info = id ? index.get(id) : undefined;
  return { id, card: info?.card, name: info?.name, text: clip(info?.text ?? "", 160) };
});
const loadFailure = defects.length === 0 && unscripted.length === 0 && validated.status !== 0;
step("validate", validated.status === 0 ? "ok" : "fail", {
  summary,
  problems: defects.map((d) => ({ ...d, hint: hintFor(d.message) })),
  unscripted: unscriptedList,
  ...(loadFailure ? { raw: clip(`${validated.stdout}\n${validated.stderr}`, 600) } : {}),
});

// (Type errors in abilities/ come back from validate as problems on abilities/... paths: mc-pack runs tsc itself.)

// 3. test
if (noTest) step("test", "skipped", { reason: "--no-test" });
else if (validated.status !== 0) step("test", "skipped", { reason: "validate failed" });
else {
  const tested = run("mc-pack", testArgs);
  const out = `${tested.stdout}\n${tested.stderr}`.split(/\r?\n/).filter(Boolean);
  const played = new Set(
    out.flatMap((l) => /pack cards played or revealed: (.+)$/.exec(l)?.[1].split(/,\s*/) ?? []).map((c) => c.trim()),
  );
  const scriptedCards = new Map();
  for (const [id, info] of index) if (!unscriptedList.some((u) => u.id === id)) scriptedCards.set(info.card, info.name);
  const untested = [...scriptedCards].filter(([card]) => !played.has(card)).map(([card, name]) => ({ card, name }));
  step("test", tested.status === 0 ? "ok" : "fail", {
    failures: out.filter((l) => /fail|error|stuck|illegal/i.test(l)).slice(0, 12).map((l) => clip(l, 300)),
    last: out.slice(-2),
    untested,
  });
}

// 4. build (--publish only): the registry builds the zip after validate and test, so a build failure is not ready.
if (publish) {
  const before = report.steps.find((s) => s.name !== "registry" && s.status !== "ok");
  if (before) step("build", "skipped", { reason: `${before.name} did not pass` });
  else {
    const out = mkdtempSync(join(tmpdir(), "build-"));
    try {
      const built = run("mc-pack", ["build", ".", "--out", out]);
      const manifest = join(out, "pack.json");
      const lines = `${built.stdout}\n${built.stderr}`.split(/\r?\n/).filter(Boolean);
      if (built.status !== 0 || !existsSync(manifest))
        step("build", "fail", { failures: lines.slice(-8).map((l) => clip(l, 300)) });
      else step("build", "ok", { summary: clip(lines.find((l) => /bytes, sha256/.test(l))?.trim() ?? "built", 160) });
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }
}

printAndExit();

function printAndExit() {
const ok = report.steps.every((s) => s.status !== "fail");
// A pass needs every step run: a skipped step (the games with --no-test) makes the result partial, locally too, and
// it says so rather than "all checks pass".
const partial = ok && report.steps.some((s) => s.status === "skipped");
if (json) {
  report.result = !ok ? "fail" : partial ? "partial" : publish ? "registry-ready" : "local";
  console.log(JSON.stringify(report, null, 2));
} else {
  for (const s of report.steps) {
    console.log(`${s.name}: ${s.status.toUpperCase()}${s.reason ? ` (${s.reason})` : ""}${s.summary ? ` - ${s.summary}` : ""}`);
    for (const p of s.problems ?? []) console.log(`  [problem] ${p.path}: ${p.message}\n      -> ${p.hint}`);
    for (const u of s.unscripted ?? []) console.log(`  [unscripted] ${u.id} (card ${u.card} "${u.name}"): ${u.text}`);
    for (const f of s.failures ?? []) console.log(`  [game] ${f}`);
    for (const u of s.untested ?? []) console.log(`  [untested] ${u.card} "${u.name}": no game played or revealed it`);
    if (s.untested?.length)
      console.log("  The games never reached these cards: their scripts are unverified. Check each against its precedent and report it as untested.");
    if (s.raw) console.log(`  raw: ${s.raw}`);
  }
  const skipped = report.steps.filter((s) => s.status === "skipped").map((s) => s.name).join(", ");
  const pass = partial
    ? `Partial: the steps run pass, but ${skipped} did not run, so this is NOT a passing check${publish ? " and the pack is NOT shown ready for its pull request" : ""}. Rerun without --no-test${publish ? "" : " (and with --publish for registry readiness)"}.`
    : publish
      ? "All checks pass, including the registry's publish preflight and its build."
      : "All checks pass (a local authoring pass; run with --publish for registry readiness).";
  console.log(ok ? `\n${pass}` :"\nFix the items above (mechanical ones yourself; DSL gaps and author questions are reported, not guessed).");
}
process.exit(ok && !partial ? 0 : 1);
}
