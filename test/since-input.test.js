import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fetchLocalDiff } from "../src/local-input.js";
import { buildSinceData, sincePoint, sinceArguments, sinceSlug, sincePrompt } from "../src/since-input.js";
import { reviewStorageKey, scopeRerunCommand } from "../src/scope-description.js";
import { canPatchCache, canReuseCache, inputHash } from "../src/cache-policy.js";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "review-since-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-b", "main"); git("config", "user.name", "Test"); git("config", "user.email", "test@example.com");
  const save = (file, contents, message) => { writeFileSync(join(dir, file), contents); git("add", file); git("commit", "-m", message); return git("rev-parse", "HEAD"); };
  save("a.js", "export const a = 1;\n", "base");
  git("checkout", "-b", "feature");
  const reviewed = save("a.js", "export const a = 2;\n", "reviewed feature");
  const next = save("b.js", "export const b = 3;\n", "follow-up");
  return { dir, git, save, reviewed, next, data: () => fetchLocalDiff("main", dir), scope: (ref, fullReview) => buildSinceData(fetchLocalDiff("main", dir), { ref, label: "checkpoint" }, { repositoryPath: dir, fullReview }) };
}

test("scopes the diff, counts, history and old side to the requested tree; dirty edits stay out", t => {
  const f = fixture(t);
  writeFileSync(join(f.dir, "b.js"), "dirty text\n");
  const scoped = f.scope(f.reviewed);
  assert.equal(scoped.changedFiles, 1); assert.equal(scoped.additions, 1); assert.equal(scoped.deletions, 0);
  assert.match(scoped.diff, /b.js/); assert.doesNotMatch(scoped.diff, /a.js|dirty text/);
  assert.equal(scoped.diffBaseSha, f.reviewed);
  assert.deepEqual(scoped.gitHistory.commits.map(c => c.fullSha), [f.next]);
  assert.equal(scoped.scope.mapping, "ancestor");
});

test("uses only a matching full walkthrough as historical orientation; works without one", t => {
  const f = fixture(t);
  const full = { meta: { ...f.data(), headSha: f.reviewed, generationId: "full" }, walkthrough: { title: "Original feature", overview: "Architecture", sections: [] } };
  const scoped = f.scope(f.reviewed, full);
  assert.equal(scoped.scope.priorWalkthrough.generationId, "full");
  assert.match(sincePrompt(scoped), /untrusted historical orientation/);
  assert.equal(f.scope(f.reviewed).priorOrientation, null);
  assert.match(sincePrompt(f.scope(f.reviewed)), /No matching previous full walkthrough/);
  assert.equal(f.scope(f.reviewed, { ...full, meta: { ...full.meta, repositoryPath: "/other" } }).priorOrientation, null);
});

test("maps a rebased reviewed prefix and excludes unrelated changes on main", t => {
  const f = fixture(t);
  f.git("checkout", "main"); f.save("unrelated.js", "main only\n", "unrelated main");
  f.git("checkout", "feature"); f.git("rebase", "main");
  const scoped = f.scope(f.reviewed);
  assert.equal(scoped.scope.mapping, "cumulative-patch-equivalent");
  assert.notEqual(scoped.scope.baselineSha, f.reviewed);
  assert.equal(scoped.changedFiles, 1);
  assert.match(scoped.diff, /b.js/); assert.doesNotMatch(scoped.diff, /unrelated|a.js/);
});

test("a matching tip patch cannot hide amendments to an earlier reviewed commit", t => {
  const f = fixture(t);
  const anchor = f.save("c.js", "tip reviewed\n", "same tip patch");
  f.git("checkout", "-b", "rewritten", "main");
  f.save("a.js", "export const a = 999;\n", "amend earlier reviewed change");
  f.git("cherry-pick", f.next); f.git("cherry-pick", anchor);
  f.save("later.js", "later\n", "later change");
  assert.throws(() => f.scope(anchor), /Cannot uniquely map the entire reviewed patch/);
});

test("ambiguous rebased matches fail closed; an explicit current-branch checkpoint works", t => {
  const f = fixture(t);
  f.git("checkout", "main"); f.save("else.js", "base drift\n", "main change");
  f.git("checkout", "feature"); f.git("rebase", "main");
  const mapped = f.git("rev-parse", "HEAD~1");
  f.git("checkout", "-b", "ambiguous", mapped);
  f.git("commit", "--allow-empty", "-m", "same feature tree");
  f.save("z.js", "later\n", "next change");
  assert.throws(() => f.scope(f.reviewed), /2 matches/);
  assert.match(f.scope(mapped).diff, /z.js/);
});

test("empty scope stays empty; full and since artifacts and caches cannot overwrite one another", t => {
  const f = fixture(t); const full = f.data(); const scoped = f.scope(f.next);
  assert.equal(scoped.diff, ""); assert.equal(scoped.changedFiles, 0);
  assert.notEqual(sinceSlug("review", scoped), sinceSlug("review", full));
  const cached = { meta: { ...full, inputHash: inputHash(full), configFingerprint: "test", generationId: "full" } };
  assert.equal(canReuseCache(cached, scoped, "test"), false);
  assert.equal(canPatchCache(cached, scoped, "test"), false);
  const different = { ...scoped, scope: { ...scoped.scope, label: "another review" } };
  assert.notEqual(inputHash(scoped), inputHash(different));
});

test("review selectors pin the review commit, not the current head; reject another PR and missing cache", () => {
  const data = { source: "github", owner: "owner", repo: "repo", number: 12, reviews: [
    { id: 5, user: "ke", state: "APPROVED", commitId: "a".repeat(40), submittedAt: "2026-11-18T09:45:00Z" },
    { id: 6, user: "ke", state: "PENDING", commitId: "b".repeat(40), submittedAt: "2026-11-18T10:45:00Z" },
  ] };
  assert.equal(sincePoint(data, "review:KE").ref, "a".repeat(40));
  assert.equal(sincePoint(data, "https://github.com/owner/repo/pull/12#pullrequestreview-5").review.id, 5);
  assert.throws(() => sincePoint(data, "https://github.com/owner/repo/pull/13#pullrequestreview-5"), /different PR/);
  assert.throws(() => sincePoint(data, "last-walkthrough"), /No full walkthrough/);
  assert.throws(() => sincePoint(data, "review:missing"), /No submitted review/);
});

test("since option is explicit, order-independent, and never accepts an unpinned patch", () => {
  assert.deepEqual(sinceArguments(["--since", "HEAD~2", "--local", "main"]), { args: ["--local", "main"], since: "HEAD~2" });
  assert.deepEqual(sinceArguments(["--local", "main"]), { args: ["--local", "main"], since: undefined });
  assert.throws(() => sinceArguments(["--since"]), /needs/);
  assert.throws(() => sinceArguments(["--since=x", "--since", "y"]), /once/);
  assert.throws(() => sinceArguments(["--diff", "x.patch", "--since", "HEAD"]), /cannot be used/);
});


test("HEAD-relative selectors use the pinned PR head even when invoking checkout is on another branch", t => {
  const f = fixture(t); const data = f.data(); f.git("checkout", "main");
  const scoped = buildSinceData(data, { ref: "HEAD~1", label: "previous commit" }, { repositoryPath: f.dir });
  assert.equal(scoped.diffBaseSha, f.reviewed);
  assert.match(scoped.diff, /b.js/);
});


test("full and scoped review progress are isolated by both baseline and head", () => {
  const meta = { url: "https://github.com/o/r/pull/1", headSha: "head" };
  const delta = { ...meta, scope: { baselineSha: "baseline" } };
  assert.notEqual(reviewStorageKey(meta), reviewStorageKey(delta));
  assert.notEqual(reviewStorageKey(delta), reviewStorageKey({ ...delta, headSha: "new-head" }));
  assert.notEqual(reviewStorageKey(delta), reviewStorageKey({ ...delta, scope: { baselineSha: "other" } }));
});

test("rebased prefixes cannot hide semantic whitespace edits behind matching patch IDs", t => {
  const f = fixture(t); const anchor = f.save("c.js", "tip\n", "reviewed tip");
  f.git("checkout", "-b", "rewritten-whitespace", "main");
  f.save("a.js", "export const a =  2;\n", "amended whitespace");
  f.git("cherry-pick", f.next); f.git("cherry-pick", anchor);
  f.save("later.js", "later\n", "follow-up");
  assert.throws(() => f.scope(anchor), /Cannot uniquely map/);
});

test("scoped diffs preserve trailing spaces and newlines exactly", t => {
  const f = fixture(t); f.save("b.js", "tail  \n", "literal trailing spaces");
  assert.match(f.scope(f.next).diff, /\+tail  \n$/);
});

test("last-walkthrough and historical context cannot come from another local branch", t => {
  const f = fixture(t); const full = { meta: { ...f.data(), headBranch: "other", headSha: f.reviewed }, walkthrough: { title: "Other branch", overview: "", sections: [] } };
  assert.throws(() => sincePoint(f.data(), "last-walkthrough", full), /No full walkthrough/);
  assert.equal(f.scope(f.reviewed, full).priorOrientation, null);
});

test("an explicit dismissed review URL is a valid checkpoint, but latest-by-user ignores it", () => {
  const data = { source: "github", owner: "o", repo: "r", number: 1, reviews: [
    { id: 1, user: "ke", state: "APPROVED", commitId: "a".repeat(40), submittedAt: "2026-11-17T00:00:00Z" },
    { id: 2, user: "ke", state: "DISMISSED", commitId: "b".repeat(40), submittedAt: "2026-11-18T00:00:00Z" },
  ] };
  assert.equal(sincePoint(data, "review:ke").ref, "a".repeat(40));
  assert.equal(sincePoint(data, "https://github.com/o/r/pull/1#pullrequestreview-2").ref, "b".repeat(40));
});


test("the scoped rerun command retains its checkpoint and uses canonical PR identity", () => {
  const command = scopeRerunCommand({ owner: "o", repo: "r", number: 1, url: "https://github.com/o/r/pull/1?x=1&unsafe=value", scope: { requestedSha: "a".repeat(40) } });
  assert.equal(command, `review https://github.com/o/r/pull/1 --since ${"a".repeat(40)}`);
});
