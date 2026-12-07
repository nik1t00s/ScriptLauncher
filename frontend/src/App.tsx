import type { ReactNode } from "react";
import { GitPanel } from "./GitPanel";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  Circle,
  Clock3,
  Code2,
  Folder,
  FolderGit2,
  Grid2X2,
  List,
  Loader2,
  Moon,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Square,
  Star,
  Sun,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import type {
  Library,
  Repo,
  Run,
  ScannedFile,
  ScriptEntry,
  ScriptInput,
} from "./types";
import { date, filterScripts, message, typeLabels, unwrap } from "./utils";
import { Empty, FileMark, Modal, ScriptEditor } from "./components";

type Dialog =
  | { kind: "script"; entry?: ScriptEntry }
  | { kind: "repo" }
  | { kind: "args"; entry: ScriptEntry }
  | { kind: "scan"; repo: Repo; files: ScannedFile[] }
  | { kind: "delete-script"; entry: ScriptEntry }
  | { kind: "delete-repo"; repo: Repo };
const runLabels: Record<Run["status"], string> = {
  running: "Выполняется",
  stopping: "Останавливается",
  success: "Готово",
  error: "Ошибка",
  stopped: "Остановлен",
};
const running = (run: Run) =>
  run.status === "running" || run.status === "stopping";
function readSetting(key: string, fallback: string) {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

export function App() {
  const api = window.api;
  const [library, setLibrary] = useState<Library>({ scripts: [], repos: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [filter, setFilter] = useState("all");
  const [gitTarget, setGitTarget] = useState<string | undefined>();
  useEffect(() => {
    if (!window.tools) return;
    void window.tools.initial().then((open) => {
      if (open) setFilter("git-tools");
    });
    return window.tools.onOpen(() => setFilter("git-tools"));
  }, []);
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [theme, setTheme] = useState(() => readSetting("sl-theme", "light"));
  const [layout, setLayout] = useState(() => readSetting("sl-layout", "grid"));
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [activeLog, setActiveLog] = useState<string | null>(null);
  const [repoUrl, setRepoUrl] = useState("");
  const [args, setArgs] = useState("");
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [follow, setFollow] = useState(true);
  const logRef = useRef<HTMLPreElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const taskLock = useRef(false);
  const refresh = useCallback(async () => {
    if (!api) return;
    setLibrary(await api.getLibrary());
  }, [api]);
  const report = useCallback((e: unknown) => setError(message(e)), []);
  const reload = useCallback(async () => {
    if (!api) {
      setLoadError(
        "Откройте ScriptLauncher через приложение. В браузере нет доступа к локальной библиотеке.",
      );
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      await refresh();
      setLoadError("");
    } catch (e) {
      setLoadError(message(e));
    } finally {
      setLoading(false);
    }
  }, [api, refresh]);
  useEffect(() => {
    void reload();
  }, [reload]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("sl-theme", theme);
    } catch {
      /* storage may be unavailable */
    }
  }, [theme]);
  useEffect(() => {
    try {
      localStorage.setItem("sl-layout", layout);
    } catch {
      /* optional preference */
    }
  }, [layout]);
  useEffect(() => {
    if (!api) return;
    let disposed = false;
    let hydrated = false;
    const buffered: Array<() => void> = [];
    const dispatch = (update: () => void) => {
      if (hydrated) update();
      else buffered.push(update);
    };
    const offStart = api.onRunStarted((run) =>
      dispatch(() => {
        setRuns((old) =>
          (old[run.runId]?.revision || 0) >= run.revision
            ? old
            : { ...old, [run.runId]: run },
        );
        setActiveLog(run.runId);
        setFollow(true);
      }),
    );
    const offOutput = api.onRunOutput((event) =>
      dispatch(() =>
        setRuns((old) => {
          const run = old[event.runId];
          return run && event.revision > run.revision
            ? {
                ...old,
                [event.runId]: {
                  ...run,
                  revision: event.revision,
                  output: (run.output + event.data).slice(-120000),
                },
              }
            : old;
        }),
      ),
    );
    const offExit = api.onRunExit((run) =>
      dispatch(() => {
        setRuns((old) =>
          (old[run.runId]?.revision || 0) >= run.revision
            ? old
            : { ...old, [run.runId]: run },
        );
        void refresh().catch(report);
      }),
    );
    void api
      .getRuns()
      .then((snapshot) => {
        if (disposed) return;
        setRuns(Object.fromEntries(snapshot.map((r) => [r.runId, r])));
        hydrated = true;
        buffered.forEach((update) => update());
        buffered.length = 0;
      })
      .catch((e) => {
        hydrated = true;
        buffered.forEach((update) => update());
        buffered.length = 0;
        report(e);
      });
    return () => {
      disposed = true;
      offStart();
      offOutput();
      offExit();
    };
  }, [api, refresh, report]);
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (e.key === "Escape" && !dialog) setSelection(null);
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [dialog]);
  const runList = Object.values(runs).sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt),
  );
  const liveRuns = runList.filter(running);
  const log = activeLog ? runs[activeLog] : undefined;
  useEffect(() => {
    if (follow && logRef.current)
      logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log?.output, follow]);
  const visible = useMemo(
    () => filterScripts(library.scripts, filter, search),
    [library.scripts, filter, search],
  );
  const categories = [
    ...new Set(library.scripts.map((s) => s.category || "Без категории")),
  ].sort((a, b) => a.localeCompare(b, "ru"));
  const selected = library.scripts.find((s) => s.id === selection);
  const currentRepo = filter.startsWith("repo:")
    ? library.repos.find((r) => `repo:${r.id}` === filter)
    : undefined;
  const titles: Record<string, string> = {
    all: "Все скрипты",
    favorites: "Избранное",
    recent: "Недавние",
    repos: "Репозитории",
    "git-tools": "ScriptTools",
    runs: "Выполнение",
  };
  const title =
    titles[filter] ||
    currentRepo?.name ||
    (filter.startsWith("category:") ? filter.slice(9) : "Библиотека");
  async function perform(label: string, task: () => Promise<void>) {
    if (taskLock.current) return;
    taskLock.current = true;
    setBusy(label);
    setError("");
    try {
      await task();
    } catch (e) {
      report(e);
    } finally {
      taskLock.current = false;
      setBusy("");
    }
  }
  function navigate(value: string) {
    setFilter(value);
    setSelection(null);
    setSearch("");
  }
  function open(next: Dialog) {
    setError("");
    setArgs("");
    setRepoUrl("");
    setDeleteFiles(false);
    setDialog(next);
  }
  function start(entry: ScriptEntry, extra = "") {
    void perform("run", async () => {
      unwrap(await api!.runScript(entry.id, extra));
      await refresh();
      setDialog(null);
    });
  }
  async function save(value: ScriptInput) {
    await perform("save", async () => {
      if (dialog?.kind === "script" && dialog.entry) {
        const result = await api!.updateScript(dialog.entry.id, value);
        if (!result) throw new Error("Скрипт больше не найден");
        setSelection(result.id);
      } else {
        const added = await api!.addScript(value);
        setSelection(added.id);
        setFilter("all");
      }
      await refresh();
      setDialog(null);
    });
  }
  function favorite(entry: ScriptEntry) {
    void perform("favorite", async () => {
      await api!.updateScript(entry.id, { favorite: !entry.favorite });
      await refresh();
    });
  }
  function scan(repo: Repo) {
    void perform("scan", async () => {
      const result = unwrap(await api!.scanRepo(repo.id));
      setChecked(new Set(result.files.map((f) => f.fullPath)));
      open({ kind: "scan", repo, files: result.files });
    });
  }
  function update(repo: Repo) {
    setGitTarget(repo.localPath);
    navigate("git-tools");
  }

  function stop(run: Run) {
    void perform("stop", async () => {
      if (!(await api!.stopRun(run.runId)))
        throw new Error(
          "Не удалось остановить процесс. Он мог уже завершиться.",
        );
      setRuns((old) =>
        old[run.runId] && running(old[run.runId])
          ? { ...old, [run.runId]: { ...old[run.runId], status: "stopping" } }
          : old,
      );
    });
  }
  async function confirmDelete() {
    await perform("delete", async () => {
      if (dialog?.kind === "delete-script") {
        await api!.removeScript(dialog.entry.id);
        setSelection(null);
      } else if (dialog?.kind === "delete-repo") {
        await api!.removeRepo(dialog.repo.id, deleteFiles);
        if (currentRepo?.id === dialog.repo.id) navigate("all");
      }
      await refresh();
      setDialog(null);
    });
  }

  function nav(label: string, value: string, icon: ReactNode, count?: number) {
    return (
      <button
        className={`nav-item ${filter === value ? "active" : ""}`}
        onClick={() => navigate(value)}
        aria-current={filter === value ? "page" : undefined}
      >
        {icon}
        <span>{label}</span>
        {count !== undefined && <span className="nav-count">{count}</span>}
      </button>
    );
  }
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-symbol">
            <Terminal size={21} />
          </span>
          <div>
            ScriptLauncher<small>Ваши инструменты</small>
          </div>
        </div>
        <button
          className="primary new-script"
          disabled={!api || loading || !!loadError}
          onClick={() => open({ kind: "script" })}
        >
          <Plus size={17} />
          Новый скрипт
        </button>
        <nav aria-label="Навигация">
          <p className="nav-caption">Библиотека</p>
          {nav(
            "Все скрипты",
            "all",
            <Grid2X2 size={17} />,
            library.scripts.length,
          )}
          {nav(
            "Избранное",
            "favorites",
            <Star size={17} />,
            library.scripts.filter((s) => s.favorite).length,
          )}
          {nav("Недавние", "recent", <Clock3 size={17} />)}
          {nav(
            "Выполнение",
            "runs",
            <Terminal size={17} />,
            liveRuns.length || undefined,
          )}
          <p className="nav-caption">Организация</p>
          {nav(
            "Репозитории",
            "repos",
            <FolderGit2 size={17} />,
            library.repos.length,
          )}
          {nav("ScriptTools", "git-tools", <FolderGit2 size={17} />)}
          {categories.length > 0 && (
            <>
              <p className="nav-caption">Категории</p>
              {categories.map((cat) => (
                <div key={cat}>
                  {nav(
                    cat,
                    `category:${cat}`,
                    <Folder size={16} />,
                    library.scripts.filter(
                      (s) => (s.category || "Без категории") === cat,
                    ).length,
                  )}
                </div>
              ))}
            </>
          )}
        </nav>
        <div className="sidebar-bottom">
          <div
            className="theme-switch"
            role="group"
            aria-label="Тема оформления"
          >
            <button
              aria-pressed={theme === "light"}
              onClick={() => setTheme("light")}
            >
              <Sun size={16} />
              Светлая
            </button>
            <button
              aria-pressed={theme === "dark"}
              onClick={() => setTheme("dark")}
            >
              <Moon size={16} />
              Тёмная
            </button>
          </div>
          <p>
            <span className="local-dot" />
            Библиотека на этом компьютере
          </p>
        </div>
      </aside>
      <div className="workspace">
        <header className="toolbar">
          <div className="breadcrumb">
            Библиотека <ChevronRight size={13} />
            <span>{title}</span>
          </div>
          <div className="toolbar-actions">
            <button
              className="icon-button"
              aria-label="Обновить библиотеку"
              disabled={loading || !!busy || !api}
              onClick={() => void reload()}
            >
              <RefreshCw size={17} className={loading ? "spin" : ""} />
            </button>
            <span className="shortcut">Ctrl F</span>
          </div>
        </header>
        {error && !dialog && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button
              aria-label="Закрыть сообщение"
              className="icon-button"
              onClick={() => setError("")}
            >
              <X size={17} />
            </button>
          </div>
        )}
        <div
          className={`content-shell ${selected && filter !== "repos" && filter !== "runs" && filter !== "git-tools" ? "with-inspector" : ""}`}
        >
          <main className="main-content">
            <div className="page-heading">
              <div>
                <h1>{title}</h1>
                <p>
                  {filter === "runs"
                    ? "Журнал каждого запуска — отдельно."
                    : filter === "git-tools"
                      ? "Репозитории, изменения и синхронизация — под вашим контролем."
                      : filter === "repos"
                        ? "Код из GitHub, удобно собранный в библиотеку."
                        : "Всё нужное для работы, в одном месте."}
                </p>
              </div>
              {filter === "repos" ? (
                <button
                  className="primary"
                  disabled={!api || !!busy || !!loadError}
                  onClick={() => open({ kind: "repo" })}
                >
                  <Plus size={16} />
                  Добавить
                </button>
              ) : (
                filter !== "runs" &&
                filter !== "git-tools" && (
                  <span className="total-count">
                    {visible.length} / {library.scripts.length}
                  </span>
                )
              )}
            </div>
            {loading ? (
              <div className="loading" role="status">
                <Loader2 className="spin" size={24} />
                Загружаем библиотеку…
              </div>
            ) : loadError ? (
              <Empty
                title="Библиотека недоступна"
                action={
                  <button onClick={() => void reload()}>Повторить</button>
                }
              >
                {loadError}
              </Empty>
            ) : filter === "git-tools" ? (
              <GitPanel targetPath={gitTarget} />
            ) : filter === "repos" ? (
              <>
                {library.repos.length === 0 ? (
                  <Empty
                    title="Ваш первый репозиторий"
                    action={
                      <button
                        className="primary"
                        onClick={() => open({ kind: "repo" })}
                      >
                        <Plus size={16} />
                        Добавить из GitHub
                      </button>
                    }
                  >
                    Подключите репозиторий, найдите скрипты и добавьте нужные в
                    библиотеку.
                  </Empty>
                ) : (
                  <div className="repo-list">
                    {library.repos.map((repo) => (
                      <article className="repo-card" key={repo.id}>
                        <span className="repo-icon">
                          <FolderGit2 size={25} />
                        </span>
                        <div className="repo-info">
                          <h2>{repo.name}</h2>
                          <p title={repo.url}>{repo.url}</p>
                          <span>
                            {
                              library.scripts.filter(
                                (s) => s.repoId === repo.id,
                              ).length
                            }{" "}
                            скриптов в библиотеке
                          </span>
                        </div>
                        <div className="repo-actions">
                          <button onClick={() => navigate(`repo:${repo.id}`)}>
                            Скрипты <ArrowUpRight size={15} />
                          </button>
                          <button disabled={!!busy} onClick={() => scan(repo)}>
                            <Search size={15} />
                            Найти
                          </button>
                          <button
                            disabled={!!busy}
                            onClick={() => update(repo)}
                          >
                            <RefreshCw size={15} />
                            Обновить
                          </button>
                          <button
                            className="icon-button danger"
                            aria-label={`Удалить репозиторий ${repo.name}`}
                            onClick={() => open({ kind: "delete-repo", repo })}
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </>
            ) : filter === "runs" ? (
              <>
                {!runList.length ? (
                  <Empty title="Пока без запусков">
                    Запустите скрипт из библиотеки — здесь появятся его статус и
                    вывод.
                  </Empty>
                ) : (
                  <div className="run-list">
                    {runList.map((run) => (
                      <button
                        className="run-row"
                        key={run.runId}
                        onClick={() => {
                          setActiveLog(run.runId);
                          setFollow(true);
                        }}
                      >
                        <span className={`status-dot ${run.status}`} />
                        <span className="run-name">
                          <strong>{run.name}</strong>
                          <small>{date(run.startedAt)}</small>
                        </span>
                        <span className={`status-text ${run.status}`}>
                          {runLabels[run.status]}
                        </span>
                        <ChevronRight size={16} />
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="library-controls">
                  <label className="search-field">
                    <Search size={17} />
                    <input
                      ref={searchRef}
                      aria-label="Поиск скриптов"
                      placeholder="Поиск по названию, категории или пути"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    {search && (
                      <button
                        className="icon-button"
                        aria-label="Очистить поиск"
                        onClick={() => setSearch("")}
                      >
                        <X size={15} />
                      </button>
                    )}
                  </label>
                  <div
                    className="view-switch"
                    role="group"
                    aria-label="Вид библиотеки"
                  >
                    <button
                      aria-label="Карточки"
                      aria-pressed={layout === "grid"}
                      onClick={() => setLayout("grid")}
                    >
                      <Grid2X2 size={17} />
                    </button>
                    <button
                      aria-label="Список"
                      aria-pressed={layout === "list"}
                      onClick={() => setLayout("list")}
                    >
                      <List size={18} />
                    </button>
                  </div>
                </div>
                {currentRepo && (
                  <div className="repo-strip">
                    <FolderGit2 size={16} />
                    <span>{currentRepo.url}</span>
                    <button disabled={!!busy} onClick={() => scan(currentRepo)}>
                      Найти скрипты
                    </button>
                    <button
                      disabled={!!busy}
                      onClick={() => update(currentRepo)}
                    >
                      Обновить
                    </button>
                  </div>
                )}
                {!visible.length ? (
                  <Empty
                    title={
                      library.scripts.length
                        ? "Ничего не найдено"
                        : "Место для ваших скриптов"
                    }
                    action={
                      library.scripts.length ? (
                        <button
                          onClick={() => {
                            setSearch("");
                            navigate("all");
                          }}
                        >
                          Показать все скрипты
                        </button>
                      ) : (
                        <button
                          className="primary"
                          onClick={() => open({ kind: "script" })}
                        >
                          <Plus size={16} />
                          Добавить первый скрипт
                        </button>
                      )
                    }
                  >
                    {library.scripts.length
                      ? "Попробуйте другой запрос или откройте всю библиотеку."
                      : "Добавьте файл, выберите параметры — и запускайте привычные задачи одним нажатием."}
                  </Empty>
                ) : (
                  <div
                    className={`script-collection ${layout === "list" ? "list-view" : ""}`}
                  >
                    {visible.map((entry) => {
                      const active = liveRuns.some(
                        (r) => r.scriptId === entry.id,
                      );
                      return (
                        <article
                          key={entry.id}
                          className={`script-card ${selection === entry.id ? "selected" : ""}`}
                          onDoubleClick={(e) => {
                            if (!(e.target as HTMLElement).closest("button"))
                              start(entry);
                          }}
                        >
                          <button
                            className="card-select"
                            aria-label={`Открыть ${entry.name}`}
                            onClick={() => setSelection(entry.id)}
                            aria-pressed={selection === entry.id}
                          >
                            <FileMark type={entry.type} />
                            <div className="card-copy">
                              <h2 title={entry.name}>{entry.name}</h2>
                              <p>{entry.category || "Без категории"}</p>
                            </div>
                          </button>
                          <button
                            className={`favorite-button ${entry.favorite ? "is-favorite" : ""}`}
                            aria-label={`${entry.favorite ? "Убрать из избранного" : "В избранное"}: ${entry.name}`}
                            aria-pressed={entry.favorite}
                            disabled={!!busy}
                            onClick={() => favorite(entry)}
                          >
                            <Star
                              size={16}
                              fill={entry.favorite ? "currentColor" : "none"}
                            />
                          </button>
                          {entry.description && (
                            <p className="card-description">
                              {entry.description}
                            </p>
                          )}
                          <div className="card-footer">
                            <span>
                              {active ? (
                                <>
                                  <span className="status-dot running" />В
                                  работе
                                </>
                              ) : (
                                typeLabels[entry.type] || "Файл"
                              )}
                            </span>
                            <button
                              className="run-button"
                              aria-label={`Запустить ${entry.name}`}
                              disabled={!!busy || active}
                              onClick={() => start(entry)}
                            >
                              {active ? (
                                <Loader2 size={15} className="spin" />
                              ) : (
                                <Play size={14} fill="currentColor" />
                              )}
                              Запуск
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </main>
          {selected &&
            filter !== "repos" &&
            filter !== "runs" &&
            filter !== "git-tools" && (
              <aside className="inspector" aria-label="Сведения о скрипте">
                <div className="inspector-top">
                  <span>Сведения</span>
                  <button
                    className="icon-button"
                    aria-label="Закрыть сведения"
                    onClick={() => setSelection(null)}
                  >
                    <X size={18} />
                  </button>
                </div>
                <FileMark type={selected.type} />
                <h2>{selected.name}</h2>
                <p className="inspector-description">
                  {selected.description ||
                    "Настройте запуск и держите важное под рукой."}
                </p>
                <div className="detail-actions">
                  <button
                    className="primary"
                    disabled={
                      !!busy || liveRuns.some((r) => r.scriptId === selected.id)
                    }
                    onClick={() => start(selected)}
                  >
                    <Play size={15} fill="currentColor" />
                    Запустить
                  </button>
                  <button
                    className="icon-button"
                    aria-label="Запустить с дополнительными аргументами"
                    onClick={() => open({ kind: "args", entry: selected })}
                  >
                    <Settings2 size={18} />
                  </button>
                </div>
                <dl>
                  <dt>Тип</dt>
                  <dd>{typeLabels[selected.type]}</dd>
                  <dt>Категория</dt>
                  <dd>{selected.category || "Без категории"}</dd>
                  <dt>Последний запуск</dt>
                  <dd>{date(selected.lastRunAt)}</dd>
                  <dt>Путь к файлу</dt>
                  <dd className="mono">{selected.path}</dd>
                  {selected.args && (
                    <>
                      <dt>Аргументы</dt>
                      <dd className="mono">{selected.args}</dd>
                    </>
                  )}
                  {selected.interpreter && (
                    <>
                      <dt>Интерпретатор</dt>
                      <dd className="mono">{selected.interpreter}</dd>
                    </>
                  )}
                  {selected.cwd && (
                    <>
                      <dt>Рабочая папка</dt>
                      <dd className="mono">{selected.cwd}</dd>
                    </>
                  )}
                </dl>
                <div className="inspector-links">
                  <button
                    onClick={() => open({ kind: "script", entry: selected })}
                  >
                    <Settings2 size={16} />
                    Редактировать параметры
                  </button>
                  <button
                    onClick={() =>
                      void perform("folder", async () => {
                        await api!.showInFolder(selected.path);
                      })
                    }
                  >
                    <Folder size={16} />
                    Показать в папке
                  </button>
                  <button
                    className="danger"
                    onClick={() =>
                      open({ kind: "delete-script", entry: selected })
                    }
                  >
                    <Trash2 size={16} />
                    Убрать из библиотеки
                  </button>
                </div>
              </aside>
            )}
        </div>
        <footer className="statusbar">
          <span>
            <Circle size={7} fill="currentColor" />
            {liveRuns.length
              ? `Выполняется: ${liveRuns.length}`
              : "Готов к работе"}
          </span>
          <span>
            {busy ? (
              <>
                <Loader2 size={12} className="spin" />
                Обрабатываем…
              </>
            ) : (
              "Все изменения сохраняются локально"
            )}
          </span>
        </footer>
      </div>
      {log && (
        <section className="log-panel" aria-label="Журнал выполнения">
          <div className="log-header">
            <Terminal size={18} />
            <div className="log-title">
              <strong>{log.name}</strong>
              <span className={`status-text ${log.status}`}>
                {runLabels[log.status]}
                {log.endedAt && log.code != null ? ` · код ${log.code}` : ""}
              </span>
            </div>
            <select
              aria-label="Выбрать запуск"
              value={log.runId}
              onChange={(e) => {
                setActiveLog(e.target.value);
                setFollow(true);
              }}
            >
              {runList.map((r) => (
                <option value={r.runId} key={r.runId}>
                  {r.name} · {date(r.startedAt)}
                </option>
              ))}
            </select>
            <button
              className="icon-button"
              aria-label="Следовать за выводом"
              aria-pressed={follow}
              onClick={() => setFollow((v) => !v)}
            >
              <ArrowDownToLine size={17} />
            </button>
            {running(log) && (
              <button
                className="stop-button"
                disabled={!!busy || log.status === "stopping"}
                onClick={() => stop(log)}
              >
                <Square size={12} fill="currentColor" />
                Остановить
              </button>
            )}
            <button
              className="icon-button"
              aria-label="Скрыть журнал"
              onClick={() => setActiveLog(null)}
            >
              <X size={18} />
            </button>
          </div>
          <pre ref={logRef} className="log-body" tabIndex={0}>
            {log.output || "Ожидание вывода процесса…"}
          </pre>
        </section>
      )}
      {dialog?.kind === "script" && api && (
        <ScriptEditor
          error={error}
          entry={dialog.entry}
          api={api}
          busy={!!busy}
          onSave={(v) => void save(v)}
          onClose={() => setDialog(null)}
          onError={report}
        />
      )}
      {dialog?.kind === "repo" && (
        <Modal
          error={error}
          title="Добавить из GitHub"
          subtitle="Репозиторий будет склонирован в локальную папку приложения."
          busy={!!busy}
          onClose={() => setDialog(null)}
        >
          <form
            className="editor"
            onSubmit={(e) => {
              e.preventDefault();
              void perform("repo", async () => {
                unwrap(await api!.addRepo(repoUrl.trim()));
                setDialog(null);
              });
            }}
          >
            <label>
              Ссылка на репозиторий
              <input
                autoFocus
                required
                type="url"
                placeholder="https://github.com/owner/repository"
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
              />
            </label>
            <div className="modal-footer">
              <button
                type="button"
                onClick={() => setDialog(null)}
                disabled={!!busy}
              >
                Отмена
              </button>
              <button className="primary" disabled={!!busy}>
                Клонировать
              </button>
            </div>
          </form>
        </Modal>
      )}
      {dialog?.kind === "args" && (
        <Modal
          error={error}
          title="Запуск с аргументами"
          subtitle={dialog.entry.name}
          busy={!!busy}
          onClose={() => setDialog(null)}
        >
          <form
            className="editor"
            onSubmit={(e) => {
              e.preventDefault();
              start(dialog.entry, args);
            }}
          >
            <label>
              Дополнительные аргументы
              <input
                autoFocus
                value={args}
                onChange={(e) => setArgs(e.target.value)}
                placeholder={'--input "Имя с пробелами"'}
              />
            </label>
            <p className="form-hint">
              Добавятся к сохранённым аргументам. Значения с пробелами
              заключайте в кавычки.
            </p>
            <div className="modal-footer">
              <button
                type="button"
                disabled={!!busy}
                onClick={() => setDialog(null)}
              >
                Отмена
              </button>
              <button className="primary" disabled={!!busy}>
                Запустить
              </button>
            </div>
          </form>
        </Modal>
      )}
      {dialog?.kind === "scan" && (
        <Modal
          error={error}
          title="Скрипты в репозитории"
          subtitle={dialog.repo.name}
          busy={!!busy}
          onClose={() => setDialog(null)}
        >
          <div className="editor">
            <div className="scan-toolbar">
              <span>
                Выбрано: {checked.size} из {dialog.files.length}
              </span>
              <button
                onClick={() =>
                  setChecked(
                    checked.size === dialog.files.length
                      ? new Set()
                      : new Set(dialog.files.map((f) => f.fullPath)),
                  )
                }
              >
                {checked.size === dialog.files.length
                  ? "Снять выбор"
                  : "Выбрать все"}
              </button>
            </div>
            <div className="scan-list">
              {dialog.files.length ? (
                dialog.files.map((file) => (
                  <label className="scan-row" key={file.fullPath}>
                    <input
                      type="checkbox"
                      checked={checked.has(file.fullPath)}
                      onChange={(e) =>
                        setChecked((old) => {
                          const next = new Set(old);
                          if (e.target.checked) next.add(file.fullPath);
                          else next.delete(file.fullPath);
                          return next;
                        })
                      }
                    />
                    <FileMark type={file.type} />
                    <span>{file.relPath}</span>
                  </label>
                ))
              ) : (
                <p>Поддерживаемые скрипты не найдены.</p>
              )}
            </div>
            <div className="modal-footer">
              <button disabled={!!busy} onClick={() => setDialog(null)}>
                Отмена
              </button>
              <button
                className="primary"
                disabled={!!busy || !checked.size}
                onClick={() =>
                  void perform("import", async () => {
                    await api!.addScannedScripts(
                      dialog.repo.id,
                      dialog.files.filter((f) => checked.has(f.fullPath)),
                    );
                    await refresh();
                    navigate(`repo:${dialog.repo.id}`);
                    setDialog(null);
                  })
                }
              >
                Добавить выбранные
              </button>
            </div>
          </div>
        </Modal>
      )}
      {(dialog?.kind === "delete-script" || dialog?.kind === "delete-repo") && (
        <Modal
          error={error}
          title={
            dialog.kind === "delete-script"
              ? "Убрать скрипт?"
              : "Удалить репозиторий?"
          }
          busy={!!busy}
          onClose={() => setDialog(null)}
        >
          <div className="editor">
            <p className="delete-description">
              {dialog.kind === "delete-script"
                ? `«${dialog.entry.name}» будет убран из библиотеки. Сам файл останется на диске.`
                : `«${dialog.repo.name}» и его скрипты будут убраны из библиотеки.`}
            </p>
            {dialog.kind === "delete-repo" && (
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={deleteFiles}
                  onChange={(e) => setDeleteFiles(e.target.checked)}
                />
                Также переместить клонированную папку в корзину
              </label>
            )}
            <div className="modal-footer">
              <button disabled={!!busy} onClick={() => setDialog(null)}>
                Отмена
              </button>
              <button
                className="danger-fill"
                disabled={!!busy}
                onClick={() => void confirmDelete()}
              >
                {dialog.kind === "delete-repo" && deleteFiles
                  ? "Переместить в корзину"
                  : "Убрать из библиотеки"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
