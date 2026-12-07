"use strict";
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const afterBuild = process.argv.includes("--after-build");
const targets = [
  "test-results",
  "playwright-report",
  ".vite",
  "node_modules/.vite",
  "dist-react/builder-debug.yml",
  "dist-react/builder-effective-config.yaml",
];
if (afterBuild) targets.push("renderer-react");
if (process.argv.includes("--deps")) targets.push("node_modules");
for (const relative of targets) {
  const target = path.resolve(root, relative);
  const inside = path.relative(root, target);
  if (!inside || inside.startsWith("..") || path.isAbsolute(inside)) {
    throw new Error(`Cleanup path escaped project: ${relative}`);
  }
  // Never follow a top-level junction/symlink during cleanup.
  if (!fs.existsSync(target)) continue;
  const stat = fs.lstatSync(target);
  if (stat.isSymbolicLink()) {
    console.warn(`Skipped linked path: ${relative}`);
    continue;
  }
  function assertNoLinks(directory) {
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      const child = path.join(directory, item.name);
      if (fs.lstatSync(child).isSymbolicLink())
        throw new Error(`Cleanup found a linked path: ${child}`);
      if (item.isDirectory()) assertNoLinks(child);
    }
  }
  if (stat.isDirectory()) assertNoLinks(target);
  fs.rmSync(target, { recursive: stat.isDirectory(), force: true });
  console.log(`Removed generated artifact: ${relative}`);
}
