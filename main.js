const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const crypto = require('crypto');
const { parseArgs, validateRepoUrl } = require('./runtime');

const userDataDir = () => app.getPath('userData');
const libraryPath = () => path.join(userDataDir(), 'library.json');
const reposDir = () => path.join(userDataDir(), 'repos');

const EXT_TYPE = {
  '.py': 'python',
  '.pyw': 'python',
  '.js': 'node',
  '.mjs': 'node',
  '.cjs': 'node',
  '.ps1': 'powershell',
  '.bat': 'batch',
  '.cmd': 'batch',
  '.exe': 'exe',
};

const SCAN_EXTENSIONS = new Set(Object.keys(EXT_TYPE));
const SCAN_IGNORE_DIRS = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'venv', 'dist', 'build']);

function detectType(filePath) {
  return EXT_TYPE[path.extname(filePath).toLowerCase()] || 'unknown';
}

function ensureDirs() {
  fs.mkdirSync(userDataDir(), { recursive: true });
  fs.mkdirSync(reposDir(), { recursive: true });
}

function loadLibrary() {
  ensureDirs();
  if (!fs.existsSync(libraryPath())) {
    const initial = { scripts: [], repos: [] };
    fs.writeFileSync(libraryPath(), JSON.stringify(initial, null, 2));
    return initial;
  }
  try {
    const raw = fs.readFileSync(libraryPath(), 'utf-8');
    const data = JSON.parse(raw);
    if (!Array.isArray(data.scripts)) data.scripts = [];
    if (!Array.isArray(data.repos)) data.repos = [];
    return data;
  } catch (e) {
    throw new Error(`Не удалось прочитать библиотеку. Файл сохранён: ${libraryPath()}. ${e.message}`);
  }
}

function saveLibrary(data) {
  ensureDirs();
  const temp = `${libraryPath()}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(temp, libraryPath());
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function buildCommand(entry, extraArgs) {
  const type = entry.type || detectType(entry.path);
  const baseArgs = parseArgs(entry.args);
  const args = [...baseArgs, ...(extraArgs || [])];
  const cwd = entry.cwd && entry.cwd.trim() ? entry.cwd : path.dirname(entry.path);

  switch (type) {
    case 'python':
      return { cmd: entry.interpreter || 'python', args: [entry.path, ...args], cwd, shell: false };
    case 'node':
      return { cmd: entry.interpreter || 'node', args: [entry.path, ...args], cwd, shell: false };
    case 'powershell':
      return {
        cmd: entry.interpreter || 'powershell.exe',
        args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', entry.path, ...args],
        cwd,
        shell: false,
      };
    case 'batch':
      return { cmd: entry.path, args, cwd, shell: true };
    case 'exe':
      return { cmd: entry.path, args, cwd, shell: false };
    default:
      return null; // unknown type -> caller falls back to shell.openPath
  }
}

const activeRuns = new Map(); // runId -> ChildProcess

function registerIpc(mainWindow) {
  const send = (channel, payload) => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
  };

  ipcMain.handle('library:get', () => loadLibrary());

  ipcMain.handle('script:add', (_evt, entry) => {
    const lib = loadLibrary();
    const now = new Date().toISOString();
    const newEntry = {
      id: crypto.randomUUID(),
      name: entry.name || path.basename(entry.path),
      path: entry.path,
      type: entry.type || detectType(entry.path),
      args: entry.args || '',
      interpreter: entry.interpreter || '',
      cwd: entry.cwd || '',
      category: entry.category || 'Без категории',
      favorite: false,
      repoId: entry.repoId || null,
      createdAt: now,
      lastRunAt: null,
    };
    lib.scripts.push(newEntry);
    saveLibrary(lib);
    return newEntry;
  });

  ipcMain.handle('script:update', (_evt, id, patch) => {
    const lib = loadLibrary();
    const idx = lib.scripts.findIndex((s) => s.id === id);
    if (idx === -1) return null;
    lib.scripts[idx] = { ...lib.scripts[idx], ...patch };
    saveLibrary(lib);
    return lib.scripts[idx];
  });

  ipcMain.handle('script:remove', (_evt, id) => {
    const lib = loadLibrary();
    lib.scripts = lib.scripts.filter((s) => s.id !== id);
    saveLibrary(lib);
    return true;
  });

  ipcMain.handle('dialog:pickFile', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [
        { name: 'Скрипты и программы', extensions: ['py', 'pyw', 'js', 'mjs', 'cjs', 'ps1', 'bat', 'cmd', 'exe'] },
        { name: 'Все файлы', extensions: ['*'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('script:run', async (_evt, id, extraArgsStr) => {
    const lib = loadLibrary();
    const entry = lib.scripts.find((s) => s.id === id);
    if (!entry) return { error: 'Скрипт не найден' };

    if (!fs.existsSync(entry.path)) return { error: `Файл не найден: ${entry.path}` };
    let built;
    try { built = buildCommand(entry, parseArgs(extraArgsStr)); }
    catch (e) { return { error: e.message }; }

    if (!built) {
      // Unknown type: just open with default OS association.
      const error = await shell.openPath(entry.path);
      if (error) return { error };
      entry.lastRunAt = new Date().toISOString();
      saveLibrary(lib);
      return { runId: null, opened: true };
    }

    if (!fs.existsSync(built.cwd)) {
      return { error: `Рабочая папка не найдена: ${built.cwd}` };
    }

    const runId = crypto.randomUUID();
    let child;
    try {
      child = spawn(built.cmd, built.args, { cwd: built.cwd, shell: built.shell, windowsHide: true });
    } catch (e) {
      return { error: String(e.message || e) };
    }

    activeRuns.set(runId, child);
    entry.lastRunAt = new Date().toISOString();
    saveLibrary(lib);

    send('run:started', { runId, scriptId: id, name: entry.name });
    child.stdout && child.stdout.on('data', (d) => send('run:output', { runId, stream: 'stdout', data: d.toString() }));
    child.stderr && child.stderr.on('data', (d) => send('run:output', { runId, stream: 'stderr', data: d.toString() }));
    child.on('error', (err) => {
      send('run:output', { runId, stream: 'stderr', data: `\n[Ошибка запуска] ${err.message}\n` });
    });
    child.on('close', (code) => {
      activeRuns.delete(runId);
      send('run:exit', { runId, code });
    });

    return { runId };
  });

  ipcMain.handle('run:stop', (_evt, runId) => {
    const child = activeRuns.get(runId);
    if (!child || !child.pid) return false;
    try {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', (err) => send('run:output', { runId, stream: 'stderr', data: `Остановка: ${err.message}\n` }));
      } else {
        child.kill('SIGTERM');
      }
    } catch (e) {
      // ignore
    }
    return true;
  });

  // ---- Repos (GitHub) ----

  function repoLocalName(url, id) {
    const base = url.replace(/\.git$/, '').split(/[/\\]/).filter(Boolean).pop() || 'repo';
    return `${base}_${id.slice(0, 8)}`;
  }

  ipcMain.handle('repo:add', (_evt, url) => {
    try { url = validateRepoUrl(url); } catch (e) { return { error: e.message }; }
    ensureDirs();
    const lib = loadLibrary();
    const id = crypto.randomUUID();
    const localPath = path.join(reposDir(), repoLocalName(url, id));
    const runId = crypto.randomUUID();

    const child = spawn('git', ['clone', '--depth', '1', url, localPath], { windowsHide: true });
    child.on('error', (err) => send('run:output', { runId, stream: 'stderr', data: `Git: ${err.message}\n` }));
    activeRuns.set(runId, child);
    send('run:started', { runId, scriptId: null, name: `git clone ${url}` });
    child.stdout && child.stdout.on('data', (d) => send('run:output', { runId, stream: 'stdout', data: d.toString() }));
    child.stderr && child.stderr.on('data', (d) => send('run:output', { runId, stream: 'stderr', data: d.toString() }));
    child.on('close', (code) => {
      activeRuns.delete(runId);
      if (code === 0) {
        const lib2 = loadLibrary();
        lib2.repos.push({
          id,
          name: path.basename(localPath).replace(/_[0-9a-f]{8}$/, ''),
          url,
          localPath,
          addedAt: new Date().toISOString(),
        });
        saveLibrary(lib2);
      }
      send('run:exit', { runId, code, repoAdded: code === 0 ? id : null });
    });

    return { runId, repoId: id };
  });

  ipcMain.handle('repo:update', (_evt, repoId) => {
    const lib = loadLibrary();
    const repo = lib.repos.find((r) => r.id === repoId);
    if (!repo) return { error: 'Репозиторий не найден' };

    const runId = crypto.randomUUID();
    const child = spawn('git', ['-C', repo.localPath, 'pull'], { windowsHide: true });
    child.on('error', (err) => send('run:output', { runId, stream: 'stderr', data: `Git: ${err.message}\n` }));
    activeRuns.set(runId, child);
    send('run:started', { runId, scriptId: null, name: `git pull (${repo.name})` });
    child.stdout && child.stdout.on('data', (d) => send('run:output', { runId, stream: 'stdout', data: d.toString() }));
    child.stderr && child.stderr.on('data', (d) => send('run:output', { runId, stream: 'stderr', data: d.toString() }));
    child.on('close', (code) => {
      activeRuns.delete(runId);
      send('run:exit', { runId, code });
    });

    return { runId };
  });

  ipcMain.handle('repo:remove', (_evt, repoId, deleteFiles) => {
    const lib = loadLibrary();
    const repo = lib.repos.find((r) => r.id === repoId);
    if (!repo) return false;
    if (deleteFiles && fs.existsSync(repo.localPath)) {
      const base = fs.realpathSync(reposDir());
      const target = fs.realpathSync(repo.localPath);
      if (path.dirname(target) !== base) throw new Error('Удаление разрешено только внутри папки репозиториев приложения.');
    }
    lib.repos = lib.repos.filter((r) => r.id !== repoId);
    lib.scripts = lib.scripts.filter((s) => s.repoId !== repoId);
    saveLibrary(lib);
    if (deleteFiles && repo.localPath && fs.existsSync(repo.localPath)) {
      fs.rmSync(repo.localPath, { recursive: true, force: true });
    }
    return true;
  });

  ipcMain.handle('repo:scan', (_evt, repoId) => {
    const lib = loadLibrary();
    const repo = lib.repos.find((r) => r.id === repoId);
    if (!repo) return { error: 'Репозиторий не найден' };

    const results = [];
    const MAX_FILES = 500;
    const MAX_DEPTH = 6;

    function walk(dir, depth) {
      if (depth > MAX_DEPTH || results.length >= MAX_FILES) return;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (e) {
        return;
      }
      for (const ent of entries) {
        if (results.length >= MAX_FILES) return;
        if (ent.isDirectory()) {
          if (SCAN_IGNORE_DIRS.has(ent.name)) continue;
          walk(path.join(dir, ent.name), depth + 1);
        } else if (ent.isFile()) {
          const ext = path.extname(ent.name).toLowerCase();
          if (SCAN_EXTENSIONS.has(ext)) {
            const full = path.join(dir, ent.name);
            results.push({
              relPath: path.relative(repo.localPath, full),
              fullPath: full,
              type: EXT_TYPE[ext],
            });
          }
        }
      }
    }

    walk(repo.localPath, 0);
    return { repo: { id: repo.id, name: repo.name }, files: results };
  });

  ipcMain.handle('shell:showInFolder', (_evt, filePath) => {
    shell.showItemInFolder(filePath);
    return true;
  });

  ipcMain.handle('repo:addScanned', (_evt, repoId, files) => {
    const lib = loadLibrary();
    const repo = lib.repos.find((r) => r.id === repoId);
    if (!repo) return [];
    const now = new Date().toISOString();
    const added = [];
    for (const f of files) {
      if (lib.scripts.some((s) => path.resolve(s.path).toLowerCase() === path.resolve(f.fullPath).toLowerCase())) continue;
      const entry = {
        id: crypto.randomUUID(),
        name: path.basename(f.fullPath),
        path: f.fullPath,
        type: f.type || detectType(f.fullPath),
        args: '',
        interpreter: '',
        cwd: '',
        category: repo.name,
        favorite: false,
        repoId: repo.id,
        createdAt: now,
        lastRunAt: null,
      };
      lib.scripts.push(entry);
      added.push(entry);
    }
    saveLibrary(lib);
    return added;
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 860,
    minHeight: 560,
    backgroundColor: '#0f1115',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  for (const channel of ['library:get','script:add','script:update','script:remove','dialog:pickFile','script:run','run:stop','repo:add','repo:update','repo:remove','repo:scan','shell:showInFolder','repo:addScanned']) ipcMain.removeHandler(channel);
  registerIpc(win);
}

app.whenReady().then(() => {
  ensureDirs();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
