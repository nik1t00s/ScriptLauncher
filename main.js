"use strict";
const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { parseArgs, validateRepoUrl } = require("./runtime");
const { LibraryStore, detectType, scriptFields, TYPES } = require("./library");
const { ProcessManager } = require("./process-manager");
const { GitWorkspace } = require("./git-tools");

// Test instances use a separate profile. The normal profile path remains unchanged.
const profile = process.argv.find((arg) => arg.startsWith("--profile-dir="));
if (profile)
  app.setPath("userData", path.resolve(profile.slice("--profile-dir=".length)));
const rendererFile = path.join(__dirname, "renderer-react", "index.html");
let store;
let gitWorkspace;
const initialTools = process.argv.includes("--section=git-tools");
const ownsInstance = app.requestSingleInstanceLock();
if (!ownsInstance) app.quit();
let mainWindow;
const manager = new ProcessManager((channel, payload) => {
  if (mainWindow && !mainWindow.isDestroyed())
    mainWindow.webContents.send(channel, payload);
});
const reposDirectory = () => path.join(app.getPath("userData"), "repos");

function buildCommand(entry, extra) {
  const args = [...parseArgs(entry.args), ...parseArgs(extra)];
  const cwd = entry.cwd?.trim() || path.dirname(entry.path);
  switch (entry.type || detectType(entry.path)) {
    case "python":
      return {
        command: entry.interpreter || "python",
        args: [entry.path, ...args],
        cwd,
        shell: false,
      };
    case "node":
      return {
        command: entry.interpreter || "node",
        args: [entry.path, ...args],
        cwd,
        shell: false,
      };
    case "powershell":
      return {
        command: entry.interpreter || "powershell.exe",
        args: [
          "-NoProfile",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          entry.path,
          ...args,
        ],
        cwd,
        shell: false,
      };
    case "batch":
      return { command: entry.path, args, cwd, shell: true };
    case "exe":
      return { command: entry.path, args, cwd, shell: false };
    default:
      return null;
  }
}
function scanFiles(repo) {
  const files = [];
  const ignored = new Set([
    ".git",
    "node_modules",
    "__pycache__",
    ".venv",
    "venv",
    "dist",
    "build",
  ]);
  function walk(directory, depth) {
    if (depth > 6 || files.length >= 500) return;
    let entries;
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= 500) break;
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory() && !ignored.has(entry.name))
        walk(fullPath, depth + 1);
      else if (entry.isFile() && TYPES[path.extname(entry.name).toLowerCase()])
        files.push({
          relPath: path.relative(repo.localPath, fullPath),
          fullPath,
          type: detectType(fullPath),
        });
    }
  }
  walk(repo.localPath, 0);
  return files;
}
function handle(channel, callback) {
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, (event, ...args) => {
    if (
      event.sender !== mainWindow?.webContents ||
      event.senderFrame?.url !== pathToFileURL(rendererFile).href
    )
      throw new Error("Недопустимый источник команды");
    return callback(...args);
  });
}
function registerIpc() {
  handle("library:get", () => store.read());
  handle("run:list", () => manager.snapshot());
  handle("script:add", (input) => {
    const fields = scriptFields(input);
    const library = store.read();
    const entry = {
      id: crypto.randomUUID(),
      name: fields.name || path.basename(fields.path),
      path: fields.path,
      type: fields.type || detectType(fields.path),
      args: fields.args || "",
      interpreter: fields.interpreter || "",
      cwd: fields.cwd || "",
      category: fields.category || "Без категории",
      description: fields.description || "",
      favorite: fields.favorite || false,
      repoId: null,
      createdAt: new Date().toISOString(),
      lastRunAt: null,
    };
    library.scripts.push(entry);
    store.write(library);
    return entry;
  });
  handle("script:update", (id, input) => {
    const fields = scriptFields(input, true);
    const library = store.read();
    const index = library.scripts.findIndex((item) => item.id === id);
    if (index < 0) return null;
    library.scripts[index] = { ...library.scripts[index], ...fields };
    store.write(library);
    return library.scripts[index];
  });
  handle("script:remove", (id) => {
    const library = store.read();
    library.scripts = library.scripts.filter((item) => item.id !== id);
    store.write(library);
    return true;
  });
  handle("dialog:pickFile", async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ["openFile"],
      filters: [
        {
          name: "Скрипты и приложения",
          extensions: [
            "py",
            "pyw",
            "js",
            "mjs",
            "cjs",
            "ps1",
            "bat",
            "cmd",
            "exe",
          ],
        },
        { name: "Все файлы", extensions: ["*"] },
      ],
    });
    return result.canceled ? null : result.filePaths[0] || null;
  });
  handle("script:run", async (id, extra) => {
    const library = store.read();
    const entry = library.scripts.find((item) => item.id === id);
    if (!entry) return { error: "Скрипт не найден" };
    if (
      manager
        .snapshot()
        .some(
          (run) =>
            run.scriptId === id && ["running", "stopping"].includes(run.status),
        )
    )
      return { error: "Этот скрипт уже выполняется" };
    if (!fs.existsSync(entry.path) || !fs.statSync(entry.path).isFile())
      return { error: `Файл не найден: ${entry.path}` };
    try {
      const built = buildCommand(entry, extra);
      if (!built) {
        const error = await shell.openPath(entry.path);
        if (error) return { error };
        entry.lastRunAt = new Date().toISOString();
        store.write(library);
        return { runId: null, opened: true };
      }
      if (!fs.existsSync(built.cwd) || !fs.statSync(built.cwd).isDirectory())
        return { error: `Рабочая папка не найдена: ${built.cwd}` };
      // Persist first, so a failed save cannot launch an unreported process.
      entry.lastRunAt = new Date().toISOString();
      store.write(library);
      return manager.start(
        built.command,
        built.args,
        { cwd: built.cwd, shell: built.shell },
        { name: entry.name, scriptId: id, repoId: entry.repoId },
      );
    } catch (error) {
      return { error: error.message };
    }
  });
  handle("run:stop", (id) => manager.stop(id));
  handle("repo:add", (raw) => {
    let url;
    try {
      url = validateRepoUrl(raw);
    } catch (error) {
      return { error: error.message };
    }
    const id = crypto.randomUUID();
    const name = new URL(url).pathname
      .split("/")
      .filter(Boolean)
      .pop()
      .replace(/\.git$/, "");
    fs.mkdirSync(reposDirectory(), { recursive: true });
    const localPath = path.join(reposDirectory(), `${name}_${id.slice(0, 8)}`);
    try {
      const result = manager.start(
        "git",
        ["clone", "--depth", "1", url, localPath],
        {},
        { name: `Клонирование ${name}`, repoId: id },
        () => {
          const library = store.read();
          library.repos.push({
            id,
            name,
            url,
            localPath,
            addedAt: new Date().toISOString(),
          });
          store.write(library);
          return id;
        },
      );
      return { ...result, repoId: id };
    } catch (error) {
      return { error: error.message };
    }
  });
  handle("repo:update", () => ({
    error:
      "Обновление доступно в разделе ScriptTools с проверкой состояния и предпросмотром.",
  }));
  handle("tools:catalog", () => gitWorkspace.catalog());
  handle("tools:jobs", () => gitWorkspace.jobs());
  handle("tools:initial", () => initialTools);
  handle("tools:addRoot", async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Папка с Git-репозиториями",
      properties: ["openDirectory"],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return gitWorkspace.addRoot(result.filePaths[0]);
  });
  handle("tools:removeRoot", async (id) => {
    gitWorkspace.removeRoot(id);
    return gitWorkspace.catalog();
  });
  handle("tools:preview", (id, action) => gitWorkspace.preview(id, action));
  handle("tools:discard", (id) => {
    gitWorkspace.discardPlan(id);
    return true;
  });
  handle("tools:diff", (id, file, staged) =>
    gitWorkspace.diff(id, file, staged),
  );
  handle("tools:execute", async (id) => {
    const plan = gitWorkspace.describePlan(id);
    const verbs = {
      fetch: "Проверить обновления",
      update: "Обновить файлы",
      push: "Отправить коммиты",
    };
    const result = await dialog.showMessageBox(mainWindow, {
      type: "question",
      buttons: ["Отмена", verbs[plan.action]],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      title: "ScriptTools — подтверждение операции",
      message: verbs[plan.action] + ": " + plan.name,
      detail: `Папка: ${plan.path}\nВетка: ${plan.branch}\nНазначение: ${plan.target}\n${plan.targetBranch || ""}\n${plan.action === "fetch" ? "Локальные файлы не изменяются." : `Коммитов: ${plan.count}; до ${plan.to?.slice(0, 12)}`}`,
    });
    if (result.response !== 1) {
      gitWorkspace.discardPlan(id);
      return { status: "cancelled" };
    }
    return gitWorkspace.execute(id);
  });
  handle("repo:remove", async (id, deleteFiles) => {
    const library = store.read();
    const repo = library.repos.find((item) => item.id === id);
    if (!repo) return false;
    if (
      manager
        .snapshot()
        .some(
          (run) =>
            run.repoId === id && ["running", "stopping"].includes(run.status),
        )
    )
      throw new Error("Сначала завершите задачи этого репозитория");
    if (deleteFiles && fs.existsSync(repo.localPath)) {
      const base = fs.realpathSync(reposDirectory());
      const target = fs.realpathSync(repo.localPath);
      if (path.dirname(target) !== base)
        throw new Error(
          "Можно удалить только папку внутри репозиториев приложения",
        );
      await shell.trashItem(target);
    }
    library.repos = library.repos.filter((item) => item.id !== id);
    library.scripts = library.scripts.filter((item) => item.repoId !== id);
    store.write(library);
    return true;
  });
  handle("repo:scan", (id) => {
    const repo = store.read().repos.find((item) => item.id === id);
    return repo
      ? { repo: { id: repo.id, name: repo.name }, files: scanFiles(repo) }
      : { error: "Репозиторий не найден" };
  });
  handle("repo:addScanned", (id, selected) => {
    const library = store.read();
    const repo = library.repos.find((item) => item.id === id);
    if (!repo) throw new Error("Репозиторий не найден");
    if (!Array.isArray(selected)) throw new Error("Некорректный список файлов");
    const available = new Map(
      scanFiles(repo).map((file) => [path.resolve(file.fullPath), file]),
    );
    const added = [];
    for (const selectedFile of selected) {
      if (typeof selectedFile.fullPath !== "string") continue;
      const file = available.get(path.resolve(selectedFile.fullPath));
      if (!file)
        throw new Error(
          "Файл не найден при повторном сканировании репозитория",
        );
      const canonical = (value) =>
        process.platform === "win32"
          ? path.resolve(value).toLowerCase()
          : path.resolve(value);
      if (
        library.scripts.some(
          (item) => canonical(item.path) === canonical(file.fullPath),
        )
      )
        continue;
      const entry = {
        id: crypto.randomUUID(),
        name: path.basename(file.fullPath),
        path: file.fullPath,
        type: file.type,
        args: "",
        interpreter: "",
        cwd: "",
        category: repo.name,
        favorite: false,
        repoId: id,
        createdAt: new Date().toISOString(),
        lastRunAt: null,
      };
      library.scripts.push(entry);
      added.push(entry);
    }
    store.write(library);
    return added;
  });
  handle("shell:showInFolder", (file) => {
    if (typeof file !== "string" || !path.isAbsolute(file))
      throw new Error("Укажите полный путь");
    shell.showItemInFolder(file);
    return true;
  });
}
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 860,
    minHeight: 600,
    backgroundColor: "#f7f8fa",
    title: "ScriptLauncher",
    icon: path.join(__dirname, "assets", "icon.ico"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());
  registerIpc();
  let closing = false;
  mainWindow.on("close", async (event) => {
    if (gitWorkspace?.activeCount) {
      event.preventDefault();
      if (!mainWindow.gitPrompt) {
        mainWindow.gitPrompt = true;
        await dialog.showMessageBox(mainWindow, {
          type: "info",
          message:
            "Git завершает операцию. Дождитесь результата перед выходом.",
          buttons: ["Продолжить работу"],
        });
        mainWindow.gitPrompt = false;
      }
      return;
    }
    if (!manager.activeCount || closing) return;
    event.preventDefault();
    if (mainWindow.closingPrompt) return;
    mainWindow.closingPrompt = true;
    const result = await dialog.showMessageBox(mainWindow, {
      type: "question",
      buttons: ["Продолжить работу", "Остановить и закрыть"],
      defaultId: 0,
      cancelId: 0,
      title: "Есть выполняющиеся задачи",
      message: `Сейчас выполняется задач: ${manager.activeCount}`,
      detail:
        "При закрытии процессы будут остановлены. Несохранённые результаты выполняемых скриптов могут быть потеряны.",
    });
    mainWindow.closingPrompt = false;
    if (result.response === 1) {
      if (await manager.stopAll()) {
        closing = true;
        mainWindow.close();
      } else
        await dialog.showMessageBox(mainWindow, {
          type: "error",
          message:
            "Не все процессы удалось остановить. Окно осталось открытым.",
        });
    }
  });
  mainWindow
    .loadFile(rendererFile)
    .catch((error) =>
      dialog.showErrorBox(
        "Интерфейс не собран",
        "Выполните npm run build перед запуском.\n" + error.message,
      ),
    );
}
app.whenReady().then(() => {
  if (!ownsInstance) return;
  store = new LibraryStore(app.getPath("userData"));
  const scriptsRoot = app.isPackaged
    ? path.resolve(path.dirname(process.execPath), "../../..")
    : path.resolve(__dirname, "..");
  const roots = [];
  if (!profile) {
    if (
      fs.existsSync(path.join(scriptsRoot, "ScriptTools")) &&
      fs.existsSync(path.join(scriptsRoot, "FRONTEND_ROADMAP.md"))
    )
      roots.push(scriptsRoot);
    roots.push(reposDirectory());
  }
  gitWorkspace = new GitWorkspace({
    profile: app.getPath("userData"),
    initialRoots: roots,
  });
  createWindow();
  app.on("activate", () => {
    if (!BrowserWindow.getAllWindows().length) createWindow();
  });
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
// OS quit must follow the same confirmation path as closing the window.
app.on("before-quit", (event) => {
  if (
    (manager.activeCount || gitWorkspace?.activeCount) &&
    mainWindow &&
    !mainWindow.isDestroyed()
  ) {
    event.preventDefault();
    mainWindow.close();
  }
});

app.on("second-instance", (_event, argv) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  if (argv.includes("--section=git-tools"))
    mainWindow.webContents.send("tools:open");
});
