const { defineConfig } = require("@playwright/test");
module.exports = defineConfig({
  testDir: "./tests/e2e",
  timeout: 30000,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: "list",
  use: { trace: "retain-on-failure" },
});
