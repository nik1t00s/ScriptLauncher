const test = require("node:test");
const assert = require("node:assert/strict");
const { ProcessManager } = require("../process-manager");
function exit(manager, runId) {
  return new Promise((resolve, reject) => {
    const until = Date.now() + 7000;
    const timer = setInterval(() => {
      const record = manager.snapshot().find((r) => r.runId === runId);
      if (record && record.endedAt) {
        clearInterval(timer);
        resolve(record);
      } else if (Date.now() > until) {
        clearInterval(timer);
        reject(new Error("process timeout"));
      }
    }, 20);
  });
}
test("parallel real processes keep their own UTF-8 output and exit status", async () => {
  const manager = new ProcessManager();
  const a = manager.start(
    process.execPath,
    ["-e", 'console.log("Привет A");setTimeout(()=>process.exit(7),40)'],
    {},
    { name: "A" },
  );
  const b = manager.start(
    process.execPath,
    ["-e", 'console.log("Привет B")'],
    {},
    { name: "B" },
  );
  const [first, second] = await Promise.all([
    exit(manager, a.runId),
    exit(manager, b.runId),
  ]);
  assert.equal(first.status, "error");
  assert.equal(first.code, 7);
  assert.match(first.output, /Привет A/);
  assert.doesNotMatch(first.output, /Привет B/);
  assert.equal(second.status, "success");
  assert.match(second.output, /Привет B/);
});
test("missing executable produces an observable terminal error", async () => {
  const manager = new ProcessManager();
  const { runId } = manager.start(
    "this-command-does-not-exist-236897",
    [],
    {},
    { name: "missing" },
  );
  const record = await exit(manager, runId);
  assert.equal(record.status, "error");
  assert.match(record.output, /Ошибка запуска/);
  assert.equal(manager.activeCount, 0);
});
test("stop terminates a real long-running process and marks it stopped", async () => {
  const manager = new ProcessManager();
  const { runId } = manager.start(
    process.execPath,
    ["-e", "setInterval(()=>{},100)"],
    {},
    { name: "long task" },
  );
  assert.equal(await manager.stop(runId), true);
  assert.equal((await exit(manager, runId)).status, "stopped");
  assert.equal(manager.activeCount, 0);
});
test("completed output is bounded", async () => {
  const manager = new ProcessManager();
  const { runId } = manager.start(
    process.execPath,
    ["-e", 'process.stdout.write("X".repeat(180000))'],
    {},
    { name: "large" },
  );
  const record = await exit(manager, runId);
  assert.equal(record.status, "success");
  assert.equal(record.output.length, 120000);
});
