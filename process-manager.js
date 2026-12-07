"use strict";
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const MAX_OUTPUT = 120000;
class ProcessManager {
  constructor(notify = () => {}) {
    this.records = new Map();
    this.children = new Map();
    this.notify = notify;
  }
  snapshot() {
    return [...this.records.values()].map((record) => ({ ...record }));
  }
  get activeCount() {
    return this.children.size;
  }
  output(record, stream, data) {
    record.output = (record.output + data).slice(-MAX_OUTPUT);
    record.revision++;
    this.notify("run:output", {
      runId: record.runId,
      stream,
      data,
      revision: record.revision,
    });
  }
  start(command, args, options, meta, onSuccess) {
    const runId = crypto.randomUUID();
    const record = {
      runId,
      scriptId: meta.scriptId || null,
      name: meta.name,
      repoId: meta.repoId || null,
      startedAt: new Date().toISOString(),
      status: "running",
      output: "",
      revision: 1,
    };
    const child = spawn(command, args, { ...options, windowsHide: true });
    this.records.set(runId, record);
    this.children.set(runId, child);
    this.notify("run:started", { ...record });
    for (const stream of ["stdout", "stderr"])
      if (child[stream]) {
        child[stream].setEncoding("utf8");
        child[stream].on("data", (data) => this.output(record, stream, data));
      }
    child.on("error", (error) => {
      record.failed = true;
      this.output(record, "stderr", `\nОшибка запуска: ${error.message}\n`);
    });
    child.on("close", (code, signal) => {
      this.children.delete(runId);
      record.code = code;
      record.signal = signal;
      record.endedAt = new Date().toISOString();
      record.status = record.stopRequested
        ? "stopped"
        : code === 0 && !record.failed
          ? "success"
          : "error";
      if (record.status === "success" && onSuccess) {
        try {
          record.repoAdded = onSuccess() || null;
        } catch (error) {
          record.status = "error";
          this.output(
            record,
            "stderr",
            `\nНе удалось сохранить результат: ${error.message}\n`,
          );
        }
      }
      record.revision++;
      this.notify("run:exit", { ...record });
      for (const [id, item] of this.records) {
        if (this.records.size <= 50) break;
        if (!this.children.has(id)) this.records.delete(id);
      }
    });
    return { runId };
  }
  async stop(runId) {
    const child = this.children.get(runId);
    const record = this.records.get(runId);
    if (!child?.pid || !record) return false;
    if (record.stopRequested) return true;
    record.stopRequested = true;
    record.status = "stopping";
    try {
      if (process.platform === "win32") {
        await new Promise((resolve, reject) => {
          const killer = spawn(
            "taskkill",
            ["/pid", String(child.pid), "/T", "/F"],
            { windowsHide: true },
          );
          killer.on("error", reject);
          killer.on("close", (code) =>
            code === 0 || !this.children.has(runId)
              ? resolve()
              : reject(new Error(`taskkill завершился с кодом ${code}`)),
          );
        });
      } else if (!child.kill("SIGTERM"))
        throw new Error("Процесс не принял сигнал остановки");
      return true;
    } catch (error) {
      if (this.children.has(runId)) {
        record.stopRequested = false;
        record.status = "running";
        this.output(record, "stderr", `\nОшибка остановки: ${error.message}\n`);
      }
      return false;
    }
  }
  async stopAll(timeout = 6000) {
    await Promise.all([...this.children.keys()].map((id) => this.stop(id)));
    const until = Date.now() + timeout;
    while (this.children.size && Date.now() < until)
      await new Promise((resolve) => setTimeout(resolve, 50));
    return this.children.size === 0;
  }
}
module.exports = { ProcessManager };
