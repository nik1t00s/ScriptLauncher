const { test, expect } = require("@playwright/test");
const { _electron: electron } = require("playwright");
const fs = require("node:fs/promises");
const path = require("node:path");
const { fixture, command } = require("../git-fixtures.cjs");
let f, desktop, page;
const project = path.resolve(__dirname, "../..");
test.setTimeout(90000);
async function launch() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  desktop = await electron.launch({
    executablePath: process.env.SCRIPT_LAUNCHER_EXECUTABLE || undefined,
    args: [
      ...(process.env.SCRIPT_LAUNCHER_EXECUTABLE ? [] : [project]),
      `--profile-dir=${f.profile}`,
      "--section=git-tools",
    ],
    env,
  });
  page = await desktop.firstWindow();
  await expect(page.getByText("Git без суеты", { exact: true })).toBeVisible();
}
async function stop() {
  if (desktop) {
    await desktop.close();
    desktop = null;
  }
}
test.beforeEach(async () => {
  f = await fixture();
  await launch();
});
test.afterEach(async () => {
  await stop();
  if (f) await f.cleanup();
});
async function add() {
  await desktop.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [folder],
    });
  }, f.projects);
  await page
    .getByRole("button", { name: "Добавить папку", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Aurora", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Проверить обновления", exact: true }),
  ).toBeEnabled();
}
async function scan() {
  await page
    .getByRole("button", {
      name: "Проверить состояние репозиториев",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Проверить состояние репозиториев",
      exact: true,
    }),
  ).toBeEnabled();
}
async function operate(label, response = 1) {
  await desktop.evaluate(({ dialog }, response) => {
    dialog.showMessageBox = async () => ({ response });
  }, response);
  await page.getByRole("button", { name: label, exact: true }).click();
  const modal = page.getByRole("dialog");
  await expect(modal).toBeVisible();
  await expect(modal.getByText("Aurora", { exact: true })).toBeVisible();
  await modal.getByRole("button", { name: "Продолжить", exact: true }).click();
  await expect(modal).toHaveCount(0);
  if (response === 1)
    await expect(page.locator(".git-banner.success")).toBeVisible();
}
test("native cancellation, fetch, exact update, push and persistent history", async () => {
  await add();
  const original = command(f.repo, ["rev-parse", "HEAD"]);
  const next = await f.advance();
  await operate("Проверить обновления", 0);
  expect(command(f.repo, ["rev-parse", "origin/main"])).toBe(original);
  expect((await page.evaluate(() => window.tools.jobs())).history).toHaveLength(
    0,
  );
  await operate("Проверить обновления");
  expect(command(f.repo, ["rev-parse", "HEAD"])).toBe(original);
  expect(command(f.repo, ["rev-parse", "origin/main"])).toBe(next);
  await expect(
    page.getByRole("button", { name: "Обновить файлы", exact: true }),
  ).toBeEnabled();
  await operate("Обновить файлы");
  expect(command(f.repo, ["rev-parse", "HEAD"])).toBe(next);
  await fs.writeFile(path.join(f.repo, "created.txt"), "created fixture");
  command(f.repo, ["add", "created.txt"]);
  command(f.repo, ["commit", "-m", "UI fixture"]);
  await scan();
  await expect(
    page.getByRole("button", { name: "Отправить коммиты", exact: true }),
  ).toBeEnabled();
  await operate("Отправить коммиты");
  expect(command(f.remote, ["rev-parse", "main"])).toBe(
    command(f.repo, ["rev-parse", "HEAD"]),
  );
  await stop();
  await launch();
  await expect(
    page.getByRole("heading", { name: "Aurora", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Операции/ }).click();
  await expect(page.locator(".git-history details")).toHaveCount(3);
});
test("dirty files and staged diff remain intact; stale plan cannot run", async () => {
  await add();
  await fs.writeFile(path.join(f.repo, "app.txt"), "staged fixture\n");
  command(f.repo, ["add", "app.txt"]);
  await fs.writeFile(path.join(f.repo, "app.txt"), "working fixture\n");
  await scan();
  await expect(
    page.getByRole("button", { name: "Обновить файлы", exact: true }),
  ).toBeDisabled();
  await page.locator(".git-file").filter({ hasText: "app.txt" }).click();
  await expect(page.locator(".git-diff")).toContainText("working fixture");
  await page
    .getByRole("button", { name: "Подготовлено к коммиту", exact: true })
    .click();
  await expect(page.locator(".git-diff")).toContainText("staged fixture");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Закрыть диалог" })
    .click();
  await page
    .getByRole("button", { name: "Проверить обновления", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await fs.writeFile(path.join(f.repo, "after-preview.txt"), "change state");
  await desktop.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1 });
  });
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Продолжить", exact: true })
    .click();
  await expect(page.locator(".git-banner.error")).toContainText(
    "Состояние изменилось",
  );
  expect(command(f.repo, ["show", ":app.txt"])).toBe("staged fixture");
  expect(await fs.readFile(path.join(f.repo, "app.txt"), "utf8")).toBe(
    "working fixture\n",
  );
});
test("branches, folder removal, keyboard and responsive light/dark layouts", async () => {
  await add();
  command(f.repo, ["branch", "feature/preview"]);
  await scan();
  await page.getByRole("button", { name: /Ветки/ }).click();
  await expect(page.locator(".git-branches")).toContainText("feature/preview");
  await page.keyboard.press("Control+f");
  await expect(
    page.getByRole("textbox", { name: "Поиск репозиториев" }),
  ).toBeFocused();
  const inputBox = await page
    .getByRole("textbox", { name: "Поиск репозиториев" })
    .boundingBox();
  const iconBox = await page.locator(".git-search > svg").boundingBox();
  expect(
    Math.abs(iconBox.y + iconBox.height / 2 - inputBox.y - inputBox.height / 2),
  ).toBeLessThan(2);
  const previews = path.join(project, "test-results", "git-previews");
  await fs.mkdir(previews, { recursive: true });
  for (const [width, height] of [
    [1280, 850],
    [1024, 760],
    [860, 700],
  ]) {
    await desktop.evaluate(
      ({ BrowserWindow }, size) =>
        BrowserWindow.getAllWindows()[0].setContentSize(...size),
      [width, height],
    );
    for (const theme of ["light", "dark"]) {
      await page
        .getByRole("button", {
          name: theme === "light" ? "Светлая" : "Тёмная",
          exact: true,
        })
        .click();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: path.join(previews, `${width}-${theme}.png`),
        animations: "disabled",
      });
    }
  }
  await desktop.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.5),
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await expect(
    page.getByRole("button", { name: "Добавить папку", exact: true }),
  ).toBeVisible();
  await desktop.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1),
  );
  await page.getByRole("button", { name: /папок для поиска/ }).click();
  await page
    .getByRole("button", { name: `Убрать папку ${f.projects}`, exact: true })
    .click();
  await expect(
    page.getByText("Соберём проекты в одном месте", { exact: true }),
  ).toBeVisible();
  expect(await fs.readFile(path.join(f.repo, "app.txt"), "utf8")).toBe(
    "first\n",
  );
});
test("corrupt settings stay preserved and script library still opens", async () => {
  await stop();
  const file = path.join(f.profile, "git-tools.json");
  await fs.writeFile(
    file,
    JSON.stringify({ version: 1, roots: [], history: [null] }),
  );
  await launch();
  await expect(page.getByRole("alert")).toContainText(
    "Исходный git-tools.json сохранён",
  );
  await page.getByRole("button", { name: /Все скрипты/ }).click();
  await expect(
    page.getByRole("heading", { name: "Все скрипты", exact: true }),
  ).toBeVisible();
  expect(JSON.parse(await fs.readFile(file, "utf8")).history).toEqual([null]);
});

test("second launch reuses the same profile and opens ScriptTools", async () => {
  await page.getByRole("button", { name: /Все скрипты/ }).click();
  const executable = await desktop.evaluate(() => process.execPath);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  await new Promise((resolve, reject) =>
    require("node:child_process").execFile(
      executable,
      [
        ...(process.env.SCRIPT_LAUNCHER_EXECUTABLE ? [] : [project]),
        `--profile-dir=${f.profile}`,
        "--section=git-tools",
      ],
      { env, windowsHide: true, timeout: 15000 },
      (error) => (error ? reject(error) : resolve()),
    ),
  );
  await expect(page.getByText("Git без суеты", { exact: true })).toBeVisible();
  expect(desktop.windows()).toHaveLength(1);
});
test("closing during a running Git operation leaves the window and job alive", async () => {
  await add();
  await fs.writeFile(path.join(f.repo, "push.txt"), "slow push fixture");
  command(f.repo, ["add", "push.txt"]);
  command(f.repo, ["commit", "-m", "Slow fixture"]);
  const hooks = path.join(f.root, "remote-hooks");
  await fs.mkdir(hooks);
  await fs.writeFile(path.join(hooks, "pre-receive"), "#!/bin/sh\nsleep 4\n");
  command(f.remote, ["config", "core.hooksPath", hooks]);
  await scan();
  await desktop.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1 });
  });
  await page
    .getByRole("button", { name: "Отправить коммиты", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Продолжить", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await page.evaluate(() => window.tools.jobs())).active.length,
    )
    .toBe(1);
  await desktop.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].close(),
  );
  expect(page.isClosed()).toBe(false);
  await expect(page.locator(".git-banner.success")).toBeVisible({
    timeout: 20000,
  });
  expect(command(f.remote, ["rev-parse", "main"])).toBe(
    command(f.repo, ["rev-parse", "HEAD"]),
  );
});
