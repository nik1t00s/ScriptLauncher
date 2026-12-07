const { test, expect } = require("@playwright/test");
const { _electron: electron } = require("playwright");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
let desktop,
  page,
  directory,
  project = path.resolve(__dirname, "../..");
test.beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), "launcher-e2e-"));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  desktop = await electron.launch({
    executablePath: process.env.SCRIPT_LAUNCHER_EXECUTABLE || undefined,
    args: process.env.SCRIPT_LAUNCHER_EXECUTABLE
      ? [`--profile-dir=${directory}`]
      : [project, `--profile-dir=${directory}`],
    env,
  });
  page = await desktop.firstWindow();
  await expect(
    page.getByRole("heading", { name: "Все скрипты", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Загружаем библиотеку…")).toHaveCount(0);
});
test.afterEach(async () => {
  if (desktop) {
    await desktop
      .evaluate(async ({ BrowserWindow, dialog }) => {
        dialog.showMessageBox = async () => ({ response: 1 });
        for (const window of BrowserWindow.getAllWindows()) window.close();
      })
      .catch(() => {});
    await desktop.close().catch(() => {});
  }
  if (directory)
    await fs.rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
});
async function add(name, filename, source) {
  const file = path.join(directory, filename);
  await fs.writeFile(file, source);
  await page.getByRole("button", { name: "Новый скрипт", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Файл", { exact: true }).fill(file);
  await dialog.getByLabel("Название", { exact: true }).fill(name);
  await dialog.getByLabel("Тип", { exact: true }).selectOption("node");
  await dialog.locator("summary").click();
  await dialog
    .getByLabel("Интерпретатор", { exact: true })
    .fill(process.execPath);
  await dialog
    .getByRole("button", { name: "Добавить скрипт", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: `Открыть ${name}`, exact: true }),
  ).toBeVisible();
  return file;
}
test("add, edit, favorite, search, theme persistence and library-only removal", async () => {
  const file = await add("Demo script", "demo.js", 'console.log("demo")');
  await page
    .getByRole("button", { name: "В избранное: Demo script", exact: true })
    .click();
  await page.getByRole("button", { name: /^Избранное/ }).click();
  await expect(
    page.getByRole("button", { name: "Открыть Demo script", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Открыть Demo script", exact: true })
    .click();
  await page.getByRole("button", { name: "Редактировать параметры" }).click();
  await page
    .getByRole("dialog")
    .getByLabel("Название", { exact: true })
    .fill("Renamed script");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Сохранить", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Открыть Renamed script", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Поиск скриптов" })
    .fill("нет такого файла");
  await expect(
    page.getByRole("heading", { name: "Ничего не найдено" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Очистить поиск" }).click();
  await page.getByRole("button", { name: "Тёмная", exact: true }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page
    .getByRole("button", { name: "Открыть Renamed script", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Убрать из библиотеки", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Убрать из библиотеки", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Открыть Renamed script", exact: true }),
  ).toHaveCount(0);
  expect(await fs.readFile(file, "utf8")).toContain("demo");
});
test("real process output, failure, extra arguments and missing paths", async () => {
  await add(
    "Echo arguments",
    "echo.js",
    'console.log("Аргументы:",JSON.stringify(process.argv.slice(2)));process.exit(7)',
  );
  await page
    .getByRole("button", { name: "Запустить с дополнительными аргументами" })
    .click();
  await page
    .getByRole("dialog")
    .getByLabel("Дополнительные аргументы", { exact: true })
    .fill('--name "Тест с пробелом"');
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Запустить", exact: true })
    .click();
  await expect(page.locator(".log-body")).toContainText("Тест с пробелом");
  await expect(page.locator(".log-title")).toContainText("код 7");
  await page.getByRole("button", { name: "Скрыть журнал" }).click();
  await page.getByRole("button", { name: "Редактировать параметры" }).click();
  await page
    .getByRole("dialog")
    .getByLabel("Файл", { exact: true })
    .fill(path.join(directory, "missing.js"));
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Сохранить", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Запустить Echo arguments", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("Файл не найден");
});
test("stop, reload and independent journals for concurrent tasks", async () => {
  await add(
    "First",
    "first.js",
    'console.log("FIRST OUTPUT");setInterval(()=>{},100)',
  );
  await page
    .getByRole("button", { name: "Запустить First", exact: true })
    .click();
  await expect(page.locator(".log-body")).toContainText("FIRST OUTPUT");
  await page.getByRole("button", { name: "Скрыть журнал" }).click();
  await add("Second", "second.js", 'console.log("SECOND OUTPUT")');
  await page
    .getByRole("button", { name: "Запустить Second", exact: true })
    .click();
  await expect(page.locator(".log-body")).toContainText("SECOND OUTPUT");
  await expect(page.locator(".log-body")).not.toContainText("FIRST OUTPUT");
  await page.reload();
  await page.getByRole("button", { name: /^Выполнение/ }).click();
  await page.locator(".run-row").filter({ hasText: "First" }).click();
  await expect(page.locator(".log-body")).toContainText("FIRST OUTPUT");
  await expect(page.locator(".log-body")).not.toContainText("SECOND OUTPUT");
  await page.getByRole("button", { name: "Остановить", exact: true }).click();
  await expect(page.locator(".log-title")).toContainText("Остановлен");
});
test("repo scanning, selected import and deduplication use actual files", async () => {
  const repoPath = path.join(directory, "repos", "fixture");
  await fs.mkdir(repoPath, { recursive: true });
  await fs.writeFile(path.join(repoPath, "task.py"), 'print("fixture")');
  await fs.writeFile(
    path.join(repoPath, "worker.js"),
    'console.log("fixture")',
  );
  const library = {
    scripts: [],
    repos: [
      {
        id: "repo-fixture",
        name: "Fixture",
        url: "https://github.com/example/fixture",
        localPath: repoPath,
        addedAt: new Date().toISOString(),
      },
    ],
  };
  await fs.writeFile(
    path.join(directory, "library.json"),
    JSON.stringify(library),
  );
  await page.reload();
  await page.getByRole("button", { name: /^Репозитории/ }).click();
  await page.getByRole("button", { name: "Найти", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("checkbox")).toHaveCount(2);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Добавить выбранные" })
    .click();
  await expect(page.locator(".script-card")).toHaveCount(2);
  await page.getByRole("button", { name: "Найти скрипты" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Добавить выбранные" })
    .click();
  await expect(page.locator(".script-card")).toHaveCount(2);
  await page.getByRole("button", { name: /^Репозитории/ }).click();
  await page
    .getByRole("button", { name: "Удалить репозиторий Fixture" })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Убрать из библиотеки" })
    .click();
  expect(await fs.readFile(path.join(repoPath, "task.py"), "utf8")).toContain(
    "fixture",
  );
});
test("invalid GitHub URL stays in dialog with a visible error", async () => {
  await page.getByRole("button", { name: /^Репозитории/ }).click();
  await page.getByRole("button", { name: "Добавить", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByLabel("Ссылка на репозиторий")
    .fill("https://example.com/not-github");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Клонировать" })
    .click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "HTTPS-ссылку",
  );
});
test("corrupt library is shown as an error and never overwritten", async () => {
  const original = "{ corrupted content";
  await fs.writeFile(path.join(directory, "library.json"), original);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Библиотека недоступна" }),
  ).toBeVisible();
  expect(await fs.readFile(path.join(directory, "library.json"), "utf8")).toBe(
    original,
  );
});
test("both themes and resized layouts have no horizontal overflow", async () => {
  await add(
    "Очень длинное название тестового скрипта для проверки компоновки",
    "long.js",
    'console.log("ok")',
  );
  const previews = path.join(project, "test-results", "previews");
  await fs.mkdir(previews, { recursive: true });
  for (const [width, height] of [
    [1280, 800],
    [1024, 720],
    [860, 600],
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
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      );
      expect(overflow).toBe(false);
      await expect(
        page.getByRole("button", { name: "Редактировать параметры" }),
      ).toBeVisible();
      await page.screenshot({
        path: path.join(previews, `${width}-${theme}.png`),
        animations: "disabled",
      });
    }
  }
});

test("closing an active task can be cancelled, then safely stops the process", async () => {
  await add(
    "Close test",
    "close.js",
    'console.log("PID:"+process.pid);setInterval(()=>{},100)',
  );
  await page
    .getByRole("button", { name: "Запустить Close test", exact: true })
    .click();
  await expect(page.locator(".log-body")).toContainText("PID:");
  const pid = Number(
    (await page.locator(".log-body").innerText()).match(/PID:(\d+)/)[1],
  );
  await desktop.evaluate(({ BrowserWindow, dialog }) => {
    dialog.showMessageBox = async () => ({ response: 0 });
    BrowserWindow.getAllWindows()[0].close();
  });
  await expect(page.locator(".log-title")).toContainText("Выполняется");
  expect(
    await desktop.evaluate(
      ({ BrowserWindow }) => BrowserWindow.getAllWindows().length,
    ),
  ).toBe(1);
  await desktop.evaluate(({ BrowserWindow, dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1 });
    BrowserWindow.getAllWindows()[0].close();
  });
  await expect
    .poll(() => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    })
    .toBe(false);
});
test("zoomed UI and keyboard dialog navigation remain usable", async () => {
  for (const zoom of [1.25, 1.5]) {
    await desktop.evaluate(
      ({ BrowserWindow }, factor) =>
        BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(factor),
      zoom,
    );
    await page
      .getByRole("button", { name: "Новый скрипт", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
    ).toBe(false);
  }
});
