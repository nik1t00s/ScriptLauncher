const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
function command(repo, args) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  for (const key of [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_CONFIG_COUNT",
    "GIT_CONFIG_PARAMETERS",
    "GIT_NAMESPACE",
  ])
    delete env[key];
  return execFileSync(
    "git",
    [
      "-c",
      "commit.gpgsign=false",
      "-c",
      "tag.gpgsign=false",
      "-c",
      "core.hooksPath=" + path.join(repo, "unused-hooks"),
      "-c",
      "core.autocrlf=false",
      "-C",
      repo,
      ...args,
    ],
    {
      env,
      windowsHide: true,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  ).trim();
}
async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "scripttools-git-"));
  const projects = path.join(root, "projects"),
    profile = path.join(root, "profile"),
    remote = path.join(root, "remote.git"),
    seed = path.join(root, "seed"),
    repo = path.join(projects, "Aurora");
  for (const folder of [projects, profile, remote, seed])
    await fs.mkdir(folder, { recursive: true });
  command(remote, ["init", "--bare", "--initial-branch=main"]);
  command(seed, ["init", "--initial-branch=main"]);
  configure(seed);
  await fs.writeFile(path.join(seed, "app.txt"), "first\n");
  command(seed, ["add", "--all"]);
  command(seed, ["commit", "-m", "Initial fixture"]);
  command(seed, ["remote", "add", "origin", remote]);
  command(seed, ["push", "-u", "origin", "main"]);
  command(projects, ["clone", remote, repo]);
  configure(repo);
  async function advance() {
    await fs.appendFile(path.join(seed, "app.txt"), "remote update\n");
    command(seed, ["add", "--all"]);
    command(seed, ["commit", "-m", "Remote fixture change"]);
    command(seed, ["push", "origin", "main"]);
    return command(seed, ["rev-parse", "HEAD"]);
  }
  return {
    root,
    projects,
    profile,
    remote,
    seed,
    repo,
    advance,
    async cleanup() {
      await fs.rm(root, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
    },
  };
}
function configure(repo) {
  command(repo, ["config", "user.name", "ScriptTools Test"]);
  command(repo, ["config", "user.email", "scripttools@example.invalid"]);
  command(repo, ["config", "core.autocrlf", "false"]);
  command(repo, ["config", "commit.gpgsign", "false"]);
  command(repo, ["config", "tag.gpgsign", "false"]);
  command(repo, ["config", "core.hooksPath", path.join(repo, "unused-hooks")]);
}
module.exports = { fixture, command, configure };
