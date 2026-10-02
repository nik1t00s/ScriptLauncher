const TYPE_ICON = {
  python: '🐍',
  node: '🟢',
  powershell: '🔷',
  batch: '⬛',
  exe: '⚙️',
  unknown: '📄',
};

const EXT_TYPE = {
  '.py': 'python', '.pyw': 'python',
  '.js': 'node', '.mjs': 'node', '.cjs': 'node',
  '.ps1': 'powershell',
  '.bat': 'batch', '.cmd': 'batch',
  '.exe': 'exe',
};

let library = { scripts: [], repos: [] };
let filter = { kind: 'all', value: null };
let searchTerm = '';
let selectedId = null;
let editingId = null;
let activeRunId = null;
let pendingScanRepoId = null;
let pendingScanFiles = [];

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function basename(p) {
  return p.split(/[\\/]/).pop();
}

function detectTypeFromPath(p) {
  const idx = p.lastIndexOf('.');
  if (idx === -1) return 'unknown';
  const ext = p.slice(idx).toLowerCase();
  return EXT_TYPE[ext] || 'unknown';
}

function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

async function loadAndRender() {
  library = await window.api.getLibrary();
  renderSidebar();
  refreshNavActive();
  renderGrid();
  document.getElementById("libraryCount").textContent = `${library.scripts.length} в библиотеке`;
  if (selectedId) {
    const s = library.scripts.find((x) => x.id === selectedId);
    if (s) renderDetails(s); else closeDetails();
  }
}

function scriptsForRepo(repoId) {
  return library.scripts.filter((s) => s.repoId === repoId);
}

function renderSidebar() {
  const catBox = document.getElementById('categoryList');
  const cats = new Map();
  for (const s of library.scripts) {
    const c = s.category || 'Без категории';
    cats.set(c, (cats.get(c) || 0) + 1);
  }
  catBox.innerHTML = '<div class="nav-title">Категории</div>' + [...cats.entries()].map(([name, count]) => `
    <div class="nav-item ${filter.kind === 'category' && filter.value === name ? 'active' : ''}" data-cat="${esc(name)}">
      <span>${esc(name)}</span><span class="count">${count}</span>
    </div>`).join('');

  catBox.querySelectorAll('[data-cat]').forEach((el) => {
    el.addEventListener('click', () => {
      filter = { kind: 'category', value: el.dataset.cat };
      refreshNavActive();
      renderGrid();
    });
  });

  const repoBox = document.getElementById('repoList');
  repoBox.innerHTML = '<div class="nav-title">Репозитории</div>' + (library.repos.length
    ? library.repos.map((r) => `
      <div class="nav-item ${filter.kind === 'repo' && filter.value === r.id ? 'active' : ''}" data-repo="${r.id}">
        <span title="${esc(r.url)}">${esc(r.name)}</span><span class="count">${scriptsForRepo(r.id).length}</span>
      </div>
      <div style="display:flex; gap:4px; padding:0 10px 8px;">
        <button class="btn small" data-repo-update="${r.id}" title="git pull">⟳</button>
        <button class="btn small" data-repo-scan="${r.id}" title="Сканировать скрипты">🔍</button>
        <button class="btn small danger" data-repo-remove="${r.id}" title="Удалить">🗑</button>
      </div>`).join('')
    : '<div class="nav-item" style="color:var(--text-dim); cursor:default;">Пока пусто</div>');

  repoBox.querySelectorAll('[data-repo]').forEach((el) => {
    el.addEventListener('click', () => {
      filter = { kind: 'repo', value: el.dataset.repo };
      refreshNavActive();
      renderGrid();
    });
  });
  repoBox.querySelectorAll('[data-repo-update]').forEach((el) => {
    el.addEventListener('click', (e) => { e.stopPropagation(); window.api.updateRepo(el.dataset.repoUpdate); });
  });
  repoBox.querySelectorAll('[data-repo-scan]').forEach((el) => {
    el.addEventListener('click', (e) => { e.stopPropagation(); openScanModal(el.dataset.repoScan); });
  });
  repoBox.querySelectorAll('[data-repo-remove]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!confirm('Удалить репозиторий из библиотеки?')) return;
      const deleteFiles = confirm('Также удалить клонированную папку с диска?');
      await window.api.removeRepo(el.dataset.repoRemove, deleteFiles);
      if (filter.kind === 'repo' && filter.value === el.dataset.repoRemove) filter = { kind: 'all', value: null };
      loadAndRender();
    });
  });
}

function refreshNavActive() {
  document.querySelectorAll('.nav-item').forEach((el) => el.classList.remove('active'));
  if (filter.kind === 'all') document.querySelector('[data-filter="all"]').classList.add('active');
  else if (filter.kind === 'favorites') document.querySelector('[data-filter="favorites"]').classList.add('active');
  else if (filter.kind === 'category') {
    const el = document.querySelector(`[data-cat="${CSS.escape(filter.value)}"]`);
    if (el) el.classList.add('active');
  } else if (filter.kind === 'repo') {
    const el = document.querySelector(`[data-repo="${CSS.escape(filter.value)}"]`);
    if (el) el.classList.add('active');
  }
}

function visibleScripts() {
  let list = library.scripts.slice();
  if (filter.kind === 'favorites') list = list.filter((s) => s.favorite);
  else if (filter.kind === 'category') list = list.filter((s) => (s.category || 'Без категории') === filter.value);
  else if (filter.kind === 'repo') list = list.filter((s) => s.repoId === filter.value);

  if (searchTerm.trim()) {
    const q = searchTerm.trim().toLowerCase();
    list = list.filter((s) => s.name.toLowerCase().includes(q) || (s.category || '').toLowerCase().includes(q));
  }

  list.sort((a, b) => (b.favorite - a.favorite) || a.name.localeCompare(b.name, 'ru'));
  return list;
}

function renderGrid() {
  const grid = document.getElementById('grid');
  const empty = document.getElementById('emptyState');
  const list = visibleScripts();

  if (library.scripts.length === 0) {
    grid.innerHTML = '';
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  grid.innerHTML = list.map((s) => `
    <div class="card" data-id="${s.id}">
      <div class="icon">${TYPE_ICON[s.type] || '📄'}</div>
      <div class="name" title="${esc(s.name)}">${esc(s.name)}</div>
      <div class="meta">
        <span>${esc(s.category || 'Без категории')}</span>
        <span class="star ${s.favorite ? 'on' : ''}" data-star="${s.id}">★</span>
      </div>
      <div class="row-actions">
        <button class="btn small" data-run="${s.id}">▶ Запуск</button>
        <button class="btn small" data-open="${s.id}">Детали</button>
      </div>
    </div>`).join('');

  grid.querySelectorAll('[data-run]').forEach((el) => {
    el.addEventListener('click', (e) => { e.stopPropagation(); runNow(el.dataset.run); });
  });
  grid.querySelectorAll('[data-open]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const s = library.scripts.find((x) => x.id === el.dataset.open);
      if (s) { selectedId = s.id; renderDetails(s); }
    });
  });
  grid.querySelectorAll('[data-star]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      const s = library.scripts.find((x) => x.id === el.dataset.star);
      await window.api.updateScript(s.id, { favorite: !s.favorite });
      loadAndRender();
    });
  });
  grid.querySelectorAll('.card').forEach((el) => {
    el.addEventListener('dblclick', () => runNow(el.dataset.id));
  });
}

function renderDetails(s) {
  const details = document.getElementById('details');
  details.hidden = false;
  document.getElementById('detailsBody').innerHTML = `
    <div class="icon" style="font-size:36px;">${TYPE_ICON[s.type] || '📄'}</div>
    <h2>${esc(s.name)}</h2>
    <div class="field"><div class="label">Путь</div>${esc(s.path)}</div>
    <div class="field"><div class="label">Тип</div>${esc(s.type)}</div>
    <div class="field"><div class="label">Категория</div>${esc(s.category || 'Без категории')}</div>
    <div class="field"><div class="label">Аргументы по умолчанию</div>${esc(s.args) || '—'}</div>
    <div class="field"><div class="label">Последний запуск</div>${formatDate(s.lastRunAt)}</div>
    <div class="actions">
      <button class="btn primary" id="dRun">▶ Запустить</button>
      <button class="btn" id="dRunArgs">Запустить с аргументами...</button>
      <button class="btn" id="dEdit">✎ Редактировать</button>
      <button class="btn" id="dOpenFolder">📂 Открыть папку</button>
      <button class="btn danger" id="dRemove">🗑 Удалить</button>
    </div>
  `;
  document.getElementById('dRun').onclick = () => runNow(s.id);
  document.getElementById('dRunArgs').onclick = () => openRunArgsModal(s.id);
  document.getElementById('dEdit').onclick = () => openScriptModal(s);
  document.getElementById('dOpenFolder').onclick = () => window.api.showInFolder(s.path);
  document.getElementById('dRemove').onclick = async () => {
    if (!confirm(`Удалить «${s.name}» из библиотеки? Файл на диске не пострадает.`)) return;
    await window.api.removeScript(s.id);
    closeDetails();
    loadAndRender();
  };
}

function closeDetails() {
  selectedId = null;
  document.getElementById('details').hidden = true;
}

function runNow(id) {
  window.api.runScript(id, '');
}

// ---- Script add/edit modal ----

function openScriptModal(existing) {
  editingId = existing ? existing.id : null;
  document.getElementById('modalScriptTitle').textContent = existing ? 'Редактировать скрипт' : 'Добавить скрипт';
  document.getElementById('fPath').value = existing ? existing.path : '';
  document.getElementById('fName').value = existing ? existing.name : '';
  document.getElementById('fCategory').value = existing ? (existing.category || '') : '';
  document.getElementById('fType').value = existing ? existing.type : 'python';
  document.getElementById('fInterpreter').value = existing ? (existing.interpreter || '') : '';
  document.getElementById('fArgs').value = existing ? (existing.args || '') : '';
  document.getElementById('fCwd').value = existing ? (existing.cwd || '') : '';
  document.getElementById('modalScript').hidden = false;
}

document.getElementById('btnBrowse').addEventListener('click', async () => {
  const picked = await window.api.pickFile();
  if (!picked) return;
  document.getElementById('fPath').value = picked;
  if (!document.getElementById('fName').value) document.getElementById('fName').value = basename(picked);
  document.getElementById('fType').value = detectTypeFromPath(picked);
});

document.getElementById('btnCancelScript').addEventListener('click', () => {
  document.getElementById('modalScript').hidden = true;
});

document.getElementById('btnSaveScript').addEventListener('click', async () => {
  const path = document.getElementById('fPath').value.trim();
  if (!path) { alert('Укажи путь к файлу.'); return; }
  const entry = {
    path,
    name: document.getElementById('fName').value.trim() || basename(path),
    category: document.getElementById('fCategory').value.trim() || 'Без категории',
    type: document.getElementById('fType').value,
    interpreter: document.getElementById('fInterpreter').value.trim(),
    args: document.getElementById('fArgs').value.trim(),
    cwd: document.getElementById('fCwd').value.trim(),
  };
  if (editingId) await window.api.updateScript(editingId, entry);
  else await window.api.addScript(entry);
  document.getElementById('modalScript').hidden = true;
  loadAndRender();
});

document.getElementById('btnAddScript').addEventListener('click', () => openScriptModal(null));

// ---- Repo add modal ----

document.getElementById('btnAddRepo').addEventListener('click', () => {
  document.getElementById('fRepoUrl').value = '';
  document.getElementById('modalRepo').hidden = false;
});
document.getElementById('btnCancelRepo').addEventListener('click', () => {
  document.getElementById('modalRepo').hidden = true;
});
document.getElementById('btnSaveRepo').addEventListener('click', async () => {
  const url = document.getElementById('fRepoUrl').value.trim();
  if (!url) { alert('Укажи URL репозитория.'); return; }
  document.getElementById('modalRepo').hidden = true;
  const result = await window.api.addRepo(url);
  if (result.error) alert(result.error);
});

// ---- Run with args modal ----

let runArgsTargetId = null;
function openRunArgsModal(id) {
  runArgsTargetId = id;
  document.getElementById('fRunArgs').value = '';
  document.getElementById('modalRunArgs').hidden = false;
}
document.getElementById('btnCancelRunArgs').addEventListener('click', () => {
  document.getElementById('modalRunArgs').hidden = true;
});
document.getElementById('btnConfirmRunArgs').addEventListener('click', () => {
  const args = document.getElementById('fRunArgs').value.trim();
  document.getElementById('modalRunArgs').hidden = true;
  window.api.runScript(runArgsTargetId, args).then((result) => { if (result.error) alert(result.error); });
});

// ---- Scan modal ----

async function openScanModal(repoId) {
  const res = await window.api.scanRepo(repoId);
  if (res.error) { alert(res.error); return; }
  pendingScanRepoId = repoId;
  pendingScanFiles = res.files;
  const list = document.getElementById('scanList');
  if (res.files.length === 0) {
    list.innerHTML = '<div class="scan-item">Скрипты не найдены.</div>';
  } else {
    list.innerHTML = res.files.map((f, i) => `
      <label class="scan-item">
        <input type="checkbox" data-scan-idx="${i}" checked />
        <span>${TYPE_ICON[f.type] || '📄'} ${esc(basename(f.fullPath))}</span>
        <span class="path">${esc(f.relPath)}</span>
      </label>`).join('');
  }
  document.getElementById('modalScan').hidden = false;
}
document.getElementById('btnCancelScan').addEventListener('click', () => {
  document.getElementById('modalScan').hidden = true;
});
document.getElementById('btnAddSelectedScan').addEventListener('click', async () => {
  const checked = [...document.querySelectorAll('#scanList [data-scan-idx]')]
    .filter((el) => el.checked)
    .map((el) => pendingScanFiles[Number(el.dataset.scanIdx)]);
  document.getElementById('modalScan').hidden = true;
  if (checked.length === 0) return;
  await window.api.addScannedScripts(pendingScanRepoId, checked);
  loadAndRender();
});

// ---- Nav: all / favorites ----

document.querySelector('[data-filter="all"]').addEventListener('click', () => {
  filter = { kind: 'all', value: null };
  refreshNavActive();
  renderGrid();
});
document.querySelector('[data-filter="favorites"]').addEventListener('click', () => {
  filter = { kind: 'favorites', value: null };
  refreshNavActive();
  renderGrid();
});

document.getElementById('search').addEventListener('input', (e) => {
  searchTerm = e.target.value;
  renderGrid();
});

document.getElementById('closeDetails').addEventListener('click', closeDetails);

// ---- Run log drawer ----

const logDrawer = document.getElementById('logDrawer');
const logBody = document.getElementById('logBody');
const logTitle = document.getElementById('logTitle');

window.api.onRunStarted(({ runId, name }) => {
  activeRunId = runId;
  logDrawer.hidden = false;
  logTitle.textContent = name || 'Выполнение...';
  logBody.textContent = '';
});

window.api.onRunOutput(({ runId, stream, data }) => {
  if (runId !== activeRunId) return;
  const span = document.createElement('span');
  if (stream === 'stderr') span.className = 'err';
  span.textContent = data;
  logBody.appendChild(span);
  logBody.scrollTop = logBody.scrollHeight;
});

window.api.onRunExit(({ runId, code }) => {
  if (runId !== activeRunId) { loadAndRender(); return; }
  const span = document.createElement('span');
  span.className = code === 0 ? '' : 'err';
  span.textContent = `\n[Завершено, код выхода: ${code}]\n`;
  logBody.appendChild(span);
  logBody.scrollTop = logBody.scrollHeight;
  if (activeRunId === runId) activeRunId = null;
  loadAndRender();
});

document.getElementById('btnStopRun').addEventListener('click', () => {
  if (activeRunId) window.api.stopRun(activeRunId);
});
document.getElementById('btnCloseLog').addEventListener('click', () => {
  logDrawer.hidden = true;
});

loadAndRender();

window.addEventListener("unhandledrejection", (event) => { event.preventDefault(); alert(event.reason?.message || String(event.reason)); });
