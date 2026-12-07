const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const {
  GitWorkspace,
  parseStatus,
  redact,
  validRemote,
  git,
} = require("../git-tools");
const { fixture, command, configure } = require("./git-fixtures.cjs");
async function setup(t) {
  const f = await fixture();
  t.after(() => f.cleanup());
  const w = new GitWorkspace({
    profile: f.profile,
    initialRoots: [f.projects],
  });
  const c = await w.catalog();
  return { ...f, w, id: c.repos[0].id };
}
test("porcelain -z preserves rename, spaces and newline boundaries", () => {
  const files = parseStatus(
    "R  renamed file.txt\0old file.txt\0?? odd\nname.txt\0",
  );
  assert.equal(files[0].path, "renamed file.txt");
  assert.equal(files[0].original, "old file.txt");
  assert.equal(files[1].path, "odd\nname.txt");
  assert(files[1].untracked);
  assert.throws(() => parseStatus("R  missing\0"), /переименование/);
});
test("URLs in logs lose credentials and query values", () => {
  assert.equal(
    redact("fatal https://user:SECRET@host/repo?token=PRIVATE"),
    "fatal https://host/repo",
  );
  assert(!validRemote("ext::sh -c unsafe"));
  assert(validRemote("https://github.com/owner/repo"));
  assert(validRemote("git@host:owner/repo"));
});
test("catalog is local, canonical, and starts with a clean branch", async (t) => {
  const f = await setup(t);
  const c = await f.w.catalog();
  assert.equal(c.repos.length, 1);
  assert.equal(c.repos[0].branch, "main");
  assert.equal(c.repos[0].ahead, 0);
  assert.equal(c.repos[0].behind, 0);
  assert.equal(c.repos[0].dirty, false);
  assert.equal(c.repos[0].actions.fetch, null);
  assert(c.repos[0].actions.push);
  assert.equal(c.history.length, 0);
});
test("fetch refreshes only the upstream and leaves worktree/HEAD unchanged", async (t) => {
  const f = await setup(t);
  const before = command(f.repo, ["rev-parse", "HEAD"]);
  const tip = await f.advance();
  const plan = await f.w.preview(f.id, "fetch");
  assert.equal((await f.w.execute(plan.id)).status, "success");
  assert.equal(command(f.repo, ["rev-parse", "HEAD"]), before);
  assert.equal(command(f.repo, ["rev-parse", "origin/main"]), tip);
  assert.equal(
    await fs.readFile(path.join(f.repo, "app.txt"), "utf8"),
    "first\n",
  );
  assert.equal((await f.w.catalog()).repos[0].behind, 1);
});
test("update applies the exact reviewed fast-forward tip", async (t) => {
  const f = await setup(t);
  const tip = await f.advance();
  await f.w.execute((await f.w.preview(f.id, "fetch")).id);
  const plan = await f.w.preview(f.id, "update");
  assert.equal(plan.to, tip);
  assert.equal(plan.count, 1);
  assert.equal((await f.w.execute(plan.id)).status, "success");
  assert.equal(command(f.repo, ["rev-parse", "HEAD"]), tip);
  assert(
    (await fs.readFile(path.join(f.repo, "app.txt"), "utf8")).includes(
      "remote update",
    ),
  );
});
test("dirty files and index entries are preserved; update and push are blocked", async (t) => {
  const f = await setup(t);
  await fs.writeFile(path.join(f.repo, "app.txt"), "staged version\n");
  command(f.repo, ["add", "app.txt"]);
  await fs.appendFile(path.join(f.repo, "app.txt"), "working version\n");
  const before = command(f.repo, ["show", ":app.txt"]);
  await assert.rejects(f.w.preview(f.id, "update"), /правки/);
  await assert.rejects(f.w.preview(f.id, "push"), /правки/);
  assert.equal(command(f.repo, ["show", ":app.txt"]), before);
  assert(
    (await fs.readFile(path.join(f.repo, "app.txt"), "utf8")).includes(
      "working version",
    ),
  );
  assert.equal(
    (await f.w.execute((await f.w.preview(f.id, "fetch")).id)).status,
    "success",
  );
});
test("stale plan refuses a newly dirty tree without merging", async (t) => {
  const f = await setup(t);
  await f.advance();
  await f.w.execute((await f.w.preview(f.id, "fetch")).id);
  const plan = await f.w.preview(f.id, "update"),
    head = command(f.repo, ["rev-parse", "HEAD"]);
  await fs.writeFile(path.join(f.repo, "new file.txt"), "own data");
  const result = await f.w.execute(plan.id);
  assert.equal(result.status, "error");
  assert.match(result.output, /Состояние изменилось/);
  assert.equal(command(f.repo, ["rev-parse", "HEAD"]), head);
  assert.equal(
    await fs.readFile(path.join(f.repo, "new file.txt"), "utf8"),
    "own data",
  );
});
test("lock and unfinished cherry-pick remain untouched", async (t) => {
  const f = await setup(t);
  for (const marker of ["index.lock", "CHERRY_PICK_HEAD"]) {
    const file = path.join(f.repo, ".git", marker);
    await fs.writeFile(file, "fixture lock");
    await assert.rejects(f.w.preview(f.id, "fetch"), /незавершённая|lock/);
    assert.equal(await fs.readFile(file, "utf8"), "fixture lock");
    await fs.unlink(file);
  }
});
test("detached, unborn and untracked upstream states are explained", async (t) => {
  const f = await setup(t);
  command(f.repo, ["checkout", "--detach"]);
  assert((await f.w.inspect(f.repo)).actions.fetch.includes("detached"));
  const empty = path.join(f.projects, "New");
  await fs.mkdir(empty);
  command(empty, ["init", "--initial-branch=main"]);
  assert((await f.w.inspect(empty)).actions.update.includes("нет коммитов"));
  command(f.repo, ["checkout", "main"]);
  command(f.repo, ["branch", "--unset-upstream"]);
  assert((await f.w.inspect(f.repo)).actions.fetch.includes("upstream"));
});
test("diverged branches are not merged or pushed", async (t) => {
  const f = await setup(t);
  await fs.writeFile(path.join(f.repo, "local.txt"), "local");
  command(f.repo, ["add", "local.txt"]);
  command(f.repo, ["commit", "-m", "Local change"]);
  const head = command(f.repo, ["rev-parse", "HEAD"]);
  await f.advance();
  await f.w.execute((await f.w.preview(f.id, "fetch")).id);
  const s = await f.w.inspect(f.repo);
  assert.equal(s.ahead, 1);
  assert.equal(s.behind, 1);
  await assert.rejects(f.w.preview(f.id, "update"), /разошлись/);
  await assert.rejects(f.w.preview(f.id, "push"), /недостающие/);
  assert.equal(command(f.repo, ["rev-parse", "HEAD"]), head);
});
test("push sends exactly one branch despite mirror/push configuration", async (t) => {
  const f = await setup(t);
  await fs.writeFile(path.join(f.repo, "local.txt"), "local");
  command(f.repo, ["add", "local.txt"]);
  command(f.repo, ["commit", "-m", "Local fixture"]);
  const head = command(f.repo, ["rev-parse", "HEAD"]);
  command(f.repo, ["branch", "extra"]);
  command(f.repo, ["tag", "-a", "private-tag", "-m", "Do not publish"]);
  command(f.repo, ["config", "remote.origin.mirror", "true"]);
  command(f.repo, ["config", "push.followTags", "true"]);
  command(f.repo, [
    "config",
    "remote.origin.push",
    "refs/heads/*:refs/heads/*",
  ]);
  const result = await f.w.execute((await f.w.preview(f.id, "push")).id);
  assert.equal(result.status, "success", result.output);
  assert.equal(command(f.remote, ["rev-parse", "main"]), head);
  assert.throws(() =>
    command(f.remote, ["rev-parse", "--verify", "refs/heads/extra"]),
  );
  assert.throws(() =>
    command(f.remote, ["rev-parse", "--verify", "refs/tags/private-tag"]),
  );
});
test("explicit push URL is shown and is the actual destination", async (t) => {
  const f = await setup(t);
  const target = path.join(f.root, "push-target.git");
  await fs.mkdir(target);
  command(target, ["init", "--bare", "--initial-branch=main"]);
  command(f.seed, ["push", target, "main"]);
  await fs.writeFile(path.join(f.repo, "push.txt"), "fixture");
  command(f.repo, ["add", "push.txt"]);
  command(f.repo, ["commit", "-m", "Push fixture"]);
  const original = command(f.remote, ["rev-parse", "main"]);
  command(f.repo, ["config", "remote.origin.pushurl", target]);
  const plan = await f.w.preview(f.id, "push");
  assert.equal(plan.target, target);
  const result = await f.w.execute(plan.id);
  assert.equal(result.status, "success", result.output);
  assert.equal(command(f.remote, ["rev-parse", "main"]), original);
  assert.equal(
    command(target, ["rev-parse", "main"]),
    command(f.repo, ["rev-parse", "HEAD"]),
  );
});
test("plans are one-use and expire without mutations", async (t) => {
  const f = await setup(t);
  const plan = await f.w.preview(f.id, "fetch");
  f.w.plans.get(plan.id).public.expiresAt = 0;
  await assert.rejects(f.w.execute(plan.id), /устарел/);
  const next = await f.w.preview(f.id, "fetch");
  f.w.discardPlan(next.id);
  await assert.rejects(f.w.execute(next.id), /устарел/);
  const fresh = await f.w.preview(f.id, "fetch");
  await f.w.execute(fresh.id);
  await assert.rejects(f.w.execute(fresh.id), /устарел/);
});
test("one repo cannot run two simultaneous operations", async (t) => {
  const f = await setup(t);
  const a = await f.w.preview(f.id, "fetch"),
    b = await f.w.preview(f.id, "fetch");
  const first = f.w.execute(a.id);
  await assert.rejects(f.w.execute(b.id), /уже работает/);
  assert.equal((await first).status, "success");
  assert.equal(f.w.activeCount, 0);
});
test("renames and separate staged/working diffs are readable", async (t) => {
  const f = await setup(t);
  command(f.repo, ["mv", "app.txt", "новое имя.txt"]);
  await fs.appendFile(path.join(f.repo, "новое имя.txt"), "working delta\n");
  const c = await f.w.catalog(),
    repo = c.repos[0];
  assert.equal(repo.changes[0].original, "app.txt");
  assert.equal(repo.changes[0].path, "новое имя.txt");
  assert(
    (await f.w.diff(f.id, "новое имя.txt", false)).text.includes(
      "working delta",
    ),
  );
  assert((await f.w.diff(f.id, "новое имя.txt", true)).text.includes("rename"));
  await assert.rejects(
    f.w.diff(f.id, "../../outside", false),
    /список изменений/,
  );
});
test("untracked contents are not opened through the diff endpoint", async (t) => {
  const f = await setup(t);
  await fs.writeFile(path.join(f.repo, "new.txt"), "PRIVATE_CONTENT");
  const r = await f.w.diff(f.id, "new.txt", false);
  assert(!r.text.includes("PRIVATE_CONTENT"));
  assert(r.text.includes("не добавлен"));
});
test("settings corruption leaves both original settings and library unchanged", async (t) => {
  const f = await setup(t);
  const file = path.join(f.profile, "git-tools.json"),
    library = path.join(f.profile, "library.json");
  await fs.writeFile(file, "{ broken");
  await fs.writeFile(library, "library sentinel");
  await assert.rejects(f.w.catalog(), /настройки/);
  assert.equal(await fs.readFile(file, "utf8"), "{ broken");
  assert.equal(await fs.readFile(library, "utf8"), "library sentinel");
});
test("removing a registered folder does not delete files or Git metadata", async (t) => {
  const f = await setup(t);
  const catalog = await f.w.addRoot(f.projects);
  f.w.removeRoot(catalog.roots[0].id);
  assert.equal((await f.w.catalog()).repos.length, 0);
  assert.equal(
    await fs.readFile(path.join(f.repo, "app.txt"), "utf8"),
    "first\n",
  );
  assert((await fs.stat(path.join(f.repo, ".git"))).isDirectory());
});
test("linked worktrees are found and common lock files block mutation", async (t) => {
  const f = await setup(t);
  const linked = path.join(f.projects, "Linked");
  command(f.repo, ["worktree", "add", "-b", "linked", linked]);
  const c = await f.w.catalog();
  assert.equal(c.repos.length, 2);
  const linkedRepo = c.repos.find((r) => r.name === "Linked");
  assert.equal(linkedRepo.branch, "linked");
  await fs.writeFile(path.join(f.repo, ".git", "packed-refs.lock"), "lock");
  const s = await f.w.inspect(linked);
  assert(s.blocked.includes("packed-refs.lock"));
  await fs.unlink(path.join(f.repo, ".git", "packed-refs.lock"));
});
test("credentials are absent from serialized catalog and plan", async (t) => {
  const f = await setup(t);
  command(f.repo, [
    "remote",
    "set-url",
    "origin",
    "https://user:SECRET@host.invalid/repo?token=PRIVATE",
  ]);
  const c = await f.w.catalog();
  const plan = await f.w.preview(f.id, "fetch");
  assert(!JSON.stringify(c).includes("SECRET"));
  assert(!JSON.stringify(c).includes("PRIVATE"));
  assert(!JSON.stringify(plan).includes("SECRET"));
  f.w.discardPlan(plan.id);
});
test("history persists independently of library", async (t) => {
  const f = await setup(t);
  await f.w.execute((await f.w.preview(f.id, "fetch")).id);
  const restored = new GitWorkspace({ profile: f.profile });
  assert.equal(restored.jobs().history.length, 1);
  assert.equal((await restored.catalog()).repos.length, 1);
});
test("bounded Git output reports an error instead of parsing a partial result", async (t) => {
  const f = await setup(t);
  await assert.rejects(
    git(f.repo, ["log", "-1", "--format=%H"], { maxBytes: 1 }),
    /слишком большой/,
  );
});

test("malformed history is rejected without rewriting settings", async (t) => {
  const f = await setup(t);
  const file = path.join(f.profile, "git-tools.json");
  const source = JSON.stringify({ version: 1, roots: [], history: [null] });
  await fs.writeFile(file, source);
  assert.throws(() => f.w.read(), /сохранён/);
  assert.equal(await fs.readFile(file, "utf8"), source);
});
