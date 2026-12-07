"use strict";
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const canonical = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");
const labels = {
  fetch: "Проверить обновления",
  update: "Обновить файлы",
  push: "Отправить коммиты",
};
function redact(text) {
  return String(text)
    .replace(/\x1b\[[0-9;]*m/g, "")
    .replace(/(https?:\/\/)[^\s/@]+(?::[^\s/@]*)?@/gi, "$1")
    .replace(/((?:https?|ssh):\/\/[^\s?#]+)[?#][^\s]*/gi, "$1")
    .replace(/(ssh:\/\/)[^\s/@]+:[^\s/@]*@/gi, "$1");
}
function publicUrl(value) {
  return redact(value).slice(0, 1000);
}
function validRemote(value) {
  if (typeof value !== "string" || !value || /[\0\r\n]/.test(value))
    return false;
  if (path.isAbsolute(value)) return true;
  if (/^file:\/\//i.test(value)) {
    try {
      const u = new URL(value);
      return !u.username && !u.password && !u.search && !u.hash;
    } catch {
      return false;
    }
  }
  if (/^(https|ssh):\/\//i.test(value)) {
    try {
      const u = new URL(value);
      return !!u.hostname;
    } catch {
      return false;
    }
  }
  return /^[\w.-]+@[\w.-]+:[^\s]+$/.test(value);
}
function parseStatus(text) {
  const parts = text.split("\0");
  const result = [];
  for (let i = 0; i < parts.length; i++) {
    const item = parts[i];
    if (!item) continue;
    if (item.length < 4 || item[2] !== " ")
      throw Error("Git вернул неполный список изменений.");
    const code = item.slice(0, 2),
      file = item.slice(3);
    const original = /[RC]/.test(code) ? parts[++i] : undefined;
    if (/[RC]/.test(code) && !original)
      throw Error("Git вернул неполное переименование.");
    result.push({
      path: file,
      original: original || null,
      index: code[0],
      worktree: code[1],
      untracked: code === "??",
      conflict: code.includes("U") || ["AA", "DD"].includes(code),
    });
  }
  return result;
}
function killOwned(child) {
  if (!child.pid) return;
  if (process.platform === "win32")
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    }).on("error", () => child.kill());
  else child.kill("SIGTERM");
}
function git(
  repo,
  args,
  { timeout = 15000, allowFailure = false, maxBytes = 1024 * 1024 } = {},
) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GCM_INTERACTIVE: "Never",
      SSH_ASKPASS_REQUIRE: "never",
      GIT_OPTIONAL_LOCKS: "0",
    };
    // Git variables inherited from another working tree must not redirect operations.
    for (const key of [
      "GIT_DIR",
      "GIT_WORK_TREE",
      "GIT_INDEX_FILE",
      "GIT_COMMON_DIR",
      "GIT_OBJECT_DIRECTORY",
      "GIT_ALTERNATE_OBJECT_DIRECTORIES",
      "GIT_CONFIG",
      "GIT_CONFIG_COUNT",
      "GIT_CONFIG_PARAMETERS",
      "GIT_NAMESPACE",
    ])
      delete env[key];
    const child = spawn(
      "git",
      [
        "--no-optional-locks",
        "--literal-pathspecs",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.untrackedCache=false",
        "-c",
        "color.ui=false",
        "-c",
        "core.sshCommand=ssh -o BatchMode=yes",
        "-C",
        repo,
        ...args,
      ],
      {
        env,
        windowsHide: true,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let bytes = 0,
      overflow = false,
      timedOut = false,
      out = [],
      err = [],
      settled = false;
    const collect = (target) => (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        overflow = true;
        killOwned(child);
      } else target.push(chunk);
    };
    child.stdout.on("data", collect(out));
    child.stderr.on("data", collect(err));
    const timer = setTimeout(() => {
      timedOut = true;
      killOwned(child);
    }, timeout);
    timer.unref();
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        Error(
          error.code === "ENOENT"
            ? "Git не найден. Установите Git и перезапустите приложение."
            : "Не удалось запустить Git.",
        ),
      );
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stdout = Buffer.concat(out).toString("utf8"),
        stderr = Buffer.concat(err).toString("utf8");
      if (timedOut)
        return reject(
          Error(
            "Git превысил время ожидания. Проверьте состояние репозитория перед повтором.",
          ),
        );
      if (overflow)
        return reject(
          Error(
            "Ответ Git слишком большой для панели. Откройте репозиторий в редакторе.",
          ),
        );
      if (code !== 0 && !allowFailure)
        return reject(
          Error(
            redact(stderr || stdout || "Команда Git не завершилась.").slice(
              -4000,
            ),
          ),
        );
      resolve({ code, stdout, stderr });
    });
  });
}
class GitWorkspace {
  constructor({ profile, initialRoots = [] }) {
    this.file = path.join(profile, "git-tools.json");
    this.initialRoots = initialRoots;
    this.repos = new Map();
    this.plans = new Map();
    this.active = new Map();
    this.scanPromise = null;
  }
  get activeCount() {
    return this.active.size;
  }
  read() {
    if (!fs.existsSync(this.file))
      return {
        version: 1,
        roots: this.initialRoots
          .filter((p) => fs.existsSync(p))
          .map((p) => ({
            id: hash(canonical(path.resolve(p))).slice(0, 20),
            path: path.resolve(p),
          })),
        history: [],
      };
    try {
      if (fs.statSync(this.file).size > 1024 * 1024) throw Error();
      const data = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (
        data.version !== 1 ||
        !Array.isArray(data.roots) ||
        data.roots.length > 20 ||
        !Array.isArray(data.history) ||
        data.history.length > 60 ||
        data.history.some(
          (j) =>
            !j ||
            typeof j.id !== "string" ||
            typeof j.repoId !== "string" ||
            !["fetch", "update", "push"].includes(j.action) ||
            !["success", "error"].includes(j.status) ||
            typeof j.startedAt !== "string" ||
            typeof j.output !== "string",
        ) ||
        data.roots.some(
          (r) =>
            !r ||
            typeof r.id !== "string" ||
            typeof r.path !== "string" ||
            !path.isAbsolute(r.path),
        )
      )
        throw Error();
      return data;
    } catch {
      throw Error(
        "Не удалось прочитать настройки ScriptTools. Исходный git-tools.json сохранён; библиотека скриптов не затронута.",
      );
    }
  }
  write(data) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = this.file + "." + crypto.randomUUID() + ".tmp";
    try {
      fs.writeFileSync(temporary, JSON.stringify(data, null, 2), "utf8");
      fs.renameSync(temporary, this.file);
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
  }
  async addRoot(directory) {
    const real = await fsp.realpath(directory);
    if (!(await fsp.stat(real)).isDirectory()) throw Error("Выберите папку.");
    const data = this.read();
    if (!data.roots.some((r) => canonical(r.path) === canonical(real))) {
      if (data.roots.length >= 20) throw Error("Можно добавить до 20 папок.");
      data.roots.push({ id: crypto.randomUUID(), path: real });
      this.write(data);
    }
    if (this.scanPromise) await this.scanPromise;
    return this.catalog();
  }
  removeRoot(id) {
    if (this.activeCount) throw Error("Дождитесь завершения Git.");
    const data = this.read();
    data.roots = data.roots.filter((r) => r.id !== id);
    this.write(data);
  }
  async catalog() {
    if (this.scanPromise) return this.scanPromise;
    this.scanPromise = this.scan();
    try {
      return await this.scanPromise;
    } finally {
      this.scanPromise = null;
    }
  }
  async scan() {
    const { roots } = this.read(),
      paths = new Map(),
      rootErrors = [],
      ignored = new Set([
        ".git",
        "node_modules",
        ".venv",
        ".build-env",
        "venv",
        "dist",
        "dist-react",
        "build",
        "cache",
        "results",
        ".claude",
        ".codex",
      ]);
    let entries = 0,
      truncated = false;
    const walk = async (directory, depth) => {
      if (paths.size >= 120 || entries >= 4000) {
        truncated = true;
        return;
      }
      const stat = await fsp.lstat(directory);
      if (stat.isSymbolicLink()) return;
      if (fs.existsSync(path.join(directory, ".git"))) {
        const real = await fsp.realpath(directory);
        paths.set(canonical(real), real);
        return;
      }
      if (depth >= 4) return;
      for (const item of await fsp.readdir(directory, {
        withFileTypes: true,
      })) {
        entries++;
        if (entries >= 4000) {
          truncated = true;
          break;
        }
        if (
          item.isDirectory() &&
          !item.isSymbolicLink() &&
          !ignored.has(item.name)
        )
          await walk(path.join(directory, item.name), depth + 1).catch(
            () => {},
          );
      }
    };
    for (const root of roots)
      try {
        await walk(root.path, 0);
      } catch {
        rootErrors.push({
          id: root.id,
          message: "Папка недоступна или перемещена.",
        });
      }
    const directories = [...paths.values()],
      repos = [];
    let next = 0;
    const worker = async () => {
      while (next < directories.length) {
        const dir = directories[next++];
        try {
          repos.push(await this.inspect(dir));
        } catch (error) {
          repos.push({
            id: hash(canonical(dir)).slice(0, 24),
            path: dir,
            name: path.basename(dir),
            error: redact(error.message),
            actions: {
              fetch: "Репозиторий недоступен",
              update: "Репозиторий недоступен",
              push: "Репозиторий недоступен",
            },
            changes: [],
            branches: [],
          });
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(3, directories.length) }, worker),
    );
    repos.sort((a, b) => a.name.localeCompare(b.name, "ru"));
    this.repos = new Map(repos.map((r) => [r.id, r]));
    return {
      roots,
      rootErrors,
      repos,
      truncated,
      checkedAt: new Date().toISOString(),
      ...this.jobs(),
    };
  }
  async inspect(directory) {
    const real = await fsp.realpath(directory);
    const top = await git(real, ["rev-parse", "--show-toplevel"]);
    if (canonical(await fsp.realpath(top.stdout.trim())) !== canonical(real))
      throw Error("Папка больше не является корнем этого репозитория.");
    const dirs = await git(real, [
      "rev-parse",
      "--absolute-git-dir",
      "--git-common-dir",
    ]);
    const [gitDir, common] = dirs.stdout.trim().split(/\r?\n/);
    const commonDir = path.resolve(real, common);
    const blocked = [];
    for (const folder of new Set([gitDir, commonDir]))
      for (const marker of [
        "index.lock",
        "HEAD.lock",
        "shallow.lock",
        "FETCH_HEAD.lock",
        "packed-refs.lock",
        "MERGE_HEAD",
        "MERGE_AUTOSTASH",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "BISECT_LOG",
        "rebase-merge",
        "rebase-apply",
        "sequencer",
      ])
        if (fs.existsSync(path.join(folder, marker))) blocked.push(marker);
    const status = await git(real, [
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
    ]);
    const allChanges = parseStatus(status.stdout);
    const branchResult = await git(
      real,
      ["symbolic-ref", "--quiet", "--short", "HEAD"],
      { allowFailure: true },
    );
    const branch = branchResult.code === 0 ? branchResult.stdout.trim() : null;
    const head = await git(real, ["rev-parse", "--verify", "HEAD"], {
      allowFailure: true,
    });
    const oid = head.code === 0 ? head.stdout.trim() : null;
    const refs = await git(real, [
      "for-each-ref",
      "--format=%(refname:short)%00%(objectname)%00%(upstream)%00%(upstream:remotename)%00%(upstream:remoteref)",
      "refs/heads",
    ]);
    const branches = refs.stdout
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [name, sha, upstream, remote, remoteRef] = line.split("\0");
        return { name, oid: sha, upstream, remote, remoteRef };
      });
    const current = branches.find((b) => b.name === branch);
    let upstreamOid = null,
      ahead = null,
      behind = null,
      fetchUrl = "",
      pushUrl = "";
    if (current?.upstream) {
      const up = await git(real, ["rev-parse", "--verify", current.upstream], {
        allowFailure: true,
      });
      if (up.code === 0) upstreamOid = up.stdout.trim();
      if (oid && upstreamOid) {
        const counts = await git(real, [
          "rev-list",
          "--left-right",
          "--count",
          `${oid}...${upstreamOid}`,
        ]);
        [ahead, behind] = counts.stdout.trim().split(/\s+/).map(Number);
      }
      if (current.remote && current.remote !== ".") {
        const fetch = await git(
          real,
          ["remote", "get-url", "--all", current.remote],
          { allowFailure: true },
        );
        const push = await git(
          real,
          ["remote", "get-url", "--push", "--all", current.remote],
          { allowFailure: true },
        );
        const f = fetch.stdout.trim().split(/\r?\n/).filter(Boolean),
          p = push.stdout.trim().split(/\r?\n/).filter(Boolean);
        fetchUrl = f.length === 1 ? f[0] : "";
        pushUrl = p.length === 1 ? p[0] : "";
      }
    }
    const conflict = allChanges.some((c) => c.conflict),
      dirty = allChanges.length > 0;
    const base = blocked.length
      ? "Есть незавершённая операция или Git lock-файл."
      : !oid
        ? "В репозитории ещё нет коммитов."
        : !branch
          ? "Открыт detached HEAD. Выберите ветку в редакторе."
          : !current?.upstream
            ? "Для ветки не задан upstream."
            : current.remote === "."
              ? "Upstream указывает на локальную ветку."
              : !current.upstream.startsWith("refs/remotes/")
                ? "Нестандартный upstream: требуется ручная проверка."
                : null;
    const network =
      base ||
      (!validRemote(fetchUrl)
        ? "У upstream нет одного поддерживаемого адреса HTTPS, SSH или локальной папки."
        : null);
    const actions = {
      fetch: network,
      update:
        base ||
        (conflict
          ? "Сначала разрешите конфликты."
          : dirty
            ? "Сначала сохраните локальные правки коммитом или завершите их в редакторе."
            : !upstreamOid
              ? "Сначала проверьте обновления."
              : ahead > 0 && behind > 0
                ? "Ветки разошлись; требуется ручное решение."
                : !behind
                  ? "По последней проверке обновлений нет."
                  : null),
      push:
        base ||
        (dirty
          ? "Сначала завершите локальные правки."
          : !validRemote(pushUrl)
            ? "У upstream нет одного поддерживаемого адреса отправки."
            : !current?.remoteRef?.startsWith("refs/heads/")
              ? "Не определена ветка назначения."
              : behind > 0
                ? "В удалённой ветке есть недостающие коммиты."
                : ahead === null
                  ? "Сначала проверьте обновления."
                  : ahead === 0
                    ? "Нет новых локальных коммитов для отправки."
                    : null),
    };
    const internal = {
      real,
      oid,
      branch,
      upstreamOid,
      upstream: current?.upstream || null,
      remote: current?.remote || null,
      remoteRef: current?.remoteRef || null,
      fetchUrl,
      pushUrl,
      status: status.stdout,
      blocked,
    };
    const fingerprint = hash(JSON.stringify(internal));
    const repo = {
      id: hash(canonical(real)).slice(0, 24),
      path: real,
      name: path.basename(real),
      branch,
      oid,
      upstream: current?.upstream || null,
      remote: current?.remote || null,
      remoteRef: current?.remoteRef || null,
      upstreamOid,
      ahead,
      behind,
      dirty,
      conflict,
      blocked,
      changes: allChanges.slice(0, 1000),
      changeCount: allChanges.length,
      changesTruncated: allChanges.length > 1000,
      branches: branches.map(({ name, upstream }) => ({ name, upstream })),
      fetchUrl: publicUrl(fetchUrl),
      pushUrl: publicUrl(pushUrl),
      actions,
      checkedAt: new Date().toISOString(),
    };
    Object.defineProperty(repo, "_fingerprint", { value: fingerprint });
    Object.defineProperty(repo, "_internal", { value: internal });
    return repo;
  }
  async preview(id, action) {
    if (!Object.hasOwn(labels, action))
      throw Error("Неизвестная операция Git.");
    const known = this.repos.get(id);
    if (!known) throw Error("Обновите список репозиториев.");
    if (this.active.has(canonical(known.path)))
      throw Error("Git уже работает с этим репозиторием.");
    const repo = await this.inspect(known.path);
    this.repos.set(id, repo);
    if (repo.actions[action]) throw Error(repo.actions[action]);
    const plan = {
      id: crypto.randomUUID(),
      repoId: id,
      action,
      name: repo.name,
      path: repo.path,
      branch: repo.branch,
      target:
        action === "push"
          ? repo.pushUrl
          : action === "fetch"
            ? repo.fetchUrl
            : repo.upstream,
      targetBranch: action === "push" ? repo.remoteRef : repo.upstream,
      from: repo.oid,
      to: action === "update" ? repo.upstreamOid : repo.oid,
      count:
        action === "update"
          ? repo.behind
          : action === "push"
            ? repo.ahead
            : null,
      expiresAt: Date.now() + 5 * 60 * 1000,
    };
    if (this.plans.size >= 100)
      this.plans.delete(this.plans.keys().next().value);
    this.plans.set(plan.id, {
      public: plan,
      fingerprint: repo._fingerprint,
      internal: repo._internal,
    });
    for (const [key, p] of this.plans)
      if (p.public.expiresAt < Date.now()) this.plans.delete(key);
    return plan;
  }
  describePlan(id) {
    const plan = this.plans.get(id);
    if (!plan || plan.public.expiresAt < Date.now())
      throw Error("План устарел. Откройте предпросмотр ещё раз.");
    return plan.public;
  }
  discardPlan(id) {
    this.plans.delete(id);
  }
  async execute(id) {
    const stored = this.plans.get(id);
    const plan = this.describePlan(id);
    this.plans.delete(id);
    const key = canonical(plan.path);
    if (this.active.has(key))
      throw Error("Git уже работает с этим репозиторием.");
    const job = {
      id: crypto.randomUUID(),
      repoId: plan.repoId,
      name: plan.name,
      path: plan.path,
      action: plan.action,
      status: "running",
      startedAt: new Date().toISOString(),
    };
    this.active.set(key, job);
    try {
      const current = await this.inspect(plan.path);
      if (current._fingerprint !== stored.fingerprint)
        throw Error(
          "Состояние изменилось после предпросмотра. Обновите список и проверьте новый план.",
        );
      const i = stored.internal;
      const args =
        plan.action === "fetch"
          ? [
              "fetch",
              "--no-tags",
              "--no-prune",
              "--no-prune-tags",
              "--no-recurse-submodules",
              "--",
              i.fetchUrl,
            ]
          : plan.action === "update"
            ? [
                "-c",
                "core.hooksPath=" +
                  path.join(path.dirname(this.file), "git-empty-hooks"),
                "-c",
                "submodule.recurse=false",
                "merge",
                "--ff-only",
                "--no-edit",
                i.upstreamOid,
              ]
            : [
                "push",
                "--porcelain",
                "--no-mirror",
                "--no-force",
                "--no-follow-tags",
                "--recurse-submodules=no",
                "--",
                i.pushUrl,
                `${i.oid}:${i.remoteRef}`,
              ];
      // Fetch an explicit upstream ref into exactly its tracking ref, not user config refspecs.
      if (plan.action === "fetch") args.push(`${i.remoteRef}:${i.upstream}`);
      const result = await git(plan.path, args, { timeout: 90000 });
      job.status = "success";
      job.output = redact(result.stdout + result.stderr).slice(-12000);
    } catch (error) {
      job.status = "error";
      job.output = redact(error.message).slice(-12000);
    } finally {
      job.endedAt = new Date().toISOString();
      this.active.delete(key);
      try {
        const data = this.read();
        data.history = [job, ...data.history].slice(0, 60);
        this.write(data);
      } catch {
        job.warning = "Операция завершилась, но журнал не удалось сохранить.";
      }
      try {
        this.repos.set(plan.repoId, await this.inspect(plan.path));
      } catch {}
    }
    return job;
  }
  jobs() {
    return {
      active: [...this.active.values()],
      history: this.read().history.slice(0, 60),
    };
  }
  async diff(id, file, staged) {
    if (typeof file !== "string" || typeof staged !== "boolean")
      throw Error("Некорректный запрос изменений.");
    const known = this.repos.get(id);
    if (!known) throw Error("Обновите список репозиториев.");
    const repo = await this.inspect(known.path),
      change = repo.changes.find((c) => c.path === file);
    if (!change) throw Error("Файл больше не входит в список изменений.");
    if (change.untracked)
      return {
        text: "Новый файл ещё не добавлен в Git. Содержимое можно посмотреть в вашем редакторе.",
        file,
      };
    const args = ["diff", "--no-ext-diff", "--no-textconv", "--no-color"];
    if (staged) args.push("--cached");
    args.push("--", file);
    if (change.original) args.push(change.original);
    const result = await git(repo.path, args, { maxBytes: 512 * 1024 });
    return {
      text: redact(result.stdout) || "В этой области нет текстовых изменений.",
      file,
    };
  }
}
module.exports = { GitWorkspace, git, parseStatus, redact, validRemote };
