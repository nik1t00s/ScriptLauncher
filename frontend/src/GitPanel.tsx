import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpFromLine,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileCode2,
  FolderGit2,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  History,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import type {
  GitAction,
  GitCatalog,
  GitJob,
  GitPlan,
  GitRepo,
} from "./git-types";
import { Modal } from "./components";
import "./git-tools.css";
const labels: Record<GitAction, string> = {
  fetch: "Проверить обновления",
  update: "Обновить файлы",
  push: "Отправить коммиты",
};
const short = (oid: string | null | undefined) => oid?.slice(0, 8) ?? "—";
function tone(repo: GitRepo) {
  return repo.error ||
    repo.conflict ||
    repo.blocked?.length ||
    !repo.branch ||
    !repo.upstream
    ? "attention"
    : repo.dirty
      ? "dirty"
      : "clean";
}
function summary(repo: GitRepo) {
  return repo.error
    ? "Недоступен"
    : repo.conflict
      ? "Конфликты"
      : repo.blocked?.length
        ? "Git занят"
        : !repo.oid
          ? "Нет коммитов"
          : !repo.branch
            ? "Detached HEAD"
            : !repo.upstream
              ? "Без upstream"
              : repo.dirty
                ? `${repo.changeCount} изменений`
                : "Рабочая папка чиста";
}
function failure(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
function time(value: string) {
  return new Date(value).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
export function GitPanel({ targetPath }: { targetPath?: string }) {
  const api = window.tools;
  const [catalog, setCatalog] = useState<GitCatalog | null>(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const [selected, setSelected] = useState(""),
    [query, setQuery] = useState(""),
    [category, setCategory] = useState("all"),
    [tab, setTab] = useState<"files" | "branches" | "history">("files");
  const [jobs, setJobs] = useState<{ active: GitJob[]; history: GitJob[] }>({
    active: [],
    history: [],
  });
  const [plan, setPlan] = useState<GitPlan | null>(null),
    [preparing, setPreparing] = useState(""),
    [executing, setExecuting] = useState(false),
    [diff, setDiff] = useState<{
      repo: string;
      file: string;
      text: string;
      staged: boolean;
      loading: boolean;
    } | null>(null);
  const [rootsOpen, setRootsOpen] = useState(false),
    [outcome, setOutcome] = useState<GitJob | null>(null);
  const searchRef = useRef<HTMLInputElement>(null),
    mounted = useRef(true),
    scanLock = useRef(false),
    previousJobs = useRef(false),
    diffSequence = useRef(0);
  const accept = useCallback(
    (next: GitCatalog) => {
      if (!mounted.current) return;
      setCatalog(next);
      setJobs({ active: next.active, history: next.history });
      setSelected((old) =>
        next.repos.some((r) => r.id === old)
          ? old
          : (next.repos.find((r) => r.path === targetPath)?.id ??
            (targetPath ? "" : next.repos[0]?.id) ??
            ""),
      );
    },
    [targetPath],
  );
  const refresh = useCallback(async () => {
    if (!api || scanLock.current) return;
    scanLock.current = true;
    setLoading(true);
    setError("");
    try {
      accept(await api.catalog());
    } catch (e) {
      if (mounted.current) setError(failure(e));
    } finally {
      scanLock.current = false;
      if (mounted.current) setLoading(false);
    }
  }, [api, accept]);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
    };
  }, [refresh]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (!api) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const next = await api.jobs();
        if (cancelled) return;
        setJobs(next);
        if (previousJobs.current && !next.active.length) void refresh();
        previousJobs.current = next.active.length > 0;
      } catch {}
    };
    const timer = setInterval(() => void poll(), 1000);
    void poll();
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [api, refresh]);
  useEffect(() => {
    if (targetPath && catalog) {
      const found = catalog.repos.find((r) => r.path === targetPath);
      if (found) setSelected(found.id);
    }
  }, [targetPath]);
  const repos = catalog?.repos ?? [];
  const selectedRepo = repos.find((r) => r.id === selected);
  const visible = repos.filter(
    (r) =>
      (category === "all" || tone(r) === category) &&
      (r.name + " " + r.path + " " + r.branch)
        .toLocaleLowerCase()
        .includes(query.toLocaleLowerCase()),
  );
  const busy = loading || !!preparing || executing || jobs.active.length > 0;
  async function addRoot() {
    if (!api || busy) return;
    setLoading(true);
    setError("");
    try {
      const result = await api.addRoot();
      if (result) accept(result);
    } catch (e) {
      setError(failure(e));
    } finally {
      setLoading(false);
    }
  }
  async function removeRoot(id: string) {
    if (!api || busy) return;
    setLoading(true);
    setError("");
    try {
      accept(await api.removeRoot(id));
    } catch (e) {
      setError(failure(e));
    } finally {
      setLoading(false);
    }
  }
  async function prepare(action: GitAction) {
    if (!api || !selectedRepo || busy) return;
    setPreparing(action);
    setError("");
    setOutcome(null);
    try {
      setPlan(await api.preview(selectedRepo.id, action));
    } catch (e) {
      await refresh();
      setError(failure(e));
    } finally {
      setPreparing("");
    }
  }
  async function execute() {
    if (!api || !plan || executing) return;
    setExecuting(true);
    setError("");
    try {
      const result = await api.execute(plan.id);
      setPlan(null);
      if (result.status !== "cancelled") setOutcome(result);
      await refresh();
    } catch (e) {
      setPlan(null);
      await refresh();
      setError(failure(e));
    } finally {
      setExecuting(false);
    }
  }
  function closePlan() {
    if (plan) void api?.discard(plan.id);
    setPlan(null);
  }
  async function readDiff(file: string, staged = false) {
    if (!api || !selectedRepo) return;
    const seq = ++diffSequence.current;
    setDiff({ repo: selectedRepo.id, file, staged, text: "", loading: true });
    try {
      const result = await api.diff(selectedRepo.id, file, staged);
      if (seq === diffSequence.current && mounted.current)
        setDiff({
          repo: selectedRepo.id,
          file,
          staged,
          text: result.text,
          loading: false,
        });
    } catch (e) {
      if (seq === diffSequence.current)
        setDiff({
          repo: selectedRepo.id,
          file,
          staged,
          text: failure(e),
          loading: false,
        });
    }
  }
  function closeDiff() {
    diffSequence.current++;
    setDiff(null);
  }
  const activeJob = jobs.active.find((j) => j.repoId === selected),
    history = jobs.history.filter((j) => j.repoId === selected);
  return (
    <div className="git-workspace">
      <div className="git-topline">
        <div className="git-identity">
          <img src="../assets/scripttools.svg" alt="" />
          <span>
            <strong>Git без суеты</strong>
            <small>Просмотр локальный. Сеть — по вашему действию.</small>
          </span>
        </div>
        <div className="git-top-actions">
          <button
            disabled={!api || busy}
            onClick={() => void refresh()}
            aria-label="Проверить состояние репозиториев"
          >
            <RefreshCw size={16} className={loading ? "spin" : ""} />
          </button>
          <button
            className="primary"
            disabled={!api || busy}
            onClick={() => void addRoot()}
          >
            <Plus size={16} /> Добавить папку
          </button>
        </div>
      </div>
      {error && (
        <div className="git-banner error" role="alert">
          <ShieldCheck size={18} />
          <span>{error}</span>
          <button
            className="icon-button"
            aria-label="Закрыть ошибку Git"
            onClick={() => setError("")}
          >
            <X size={16} />
          </button>
        </div>
      )}
      {outcome && (
        <div
          className={`git-banner ${outcome.status === "success" ? "success" : "error"}`}
          role="status"
        >
          <span>
            <strong>
              {labels[outcome.action]} ·{" "}
              {outcome.status === "success" ? "Готово" : "Не выполнено"}
            </strong>
            {outcome.output && <pre>{outcome.output}</pre>}
            {outcome.warning && <small>{outcome.warning}</small>}
          </span>
          <button
            className="icon-button"
            aria-label="Скрыть результат Git"
            onClick={() => setOutcome(null)}
          >
            <X size={16} />
          </button>
        </div>
      )}
      {!api ? (
        <div className="git-empty">
          <FolderGit2 size={34} />
          <h2>Откройте ScriptLauncher</h2>
          <p>Управление Git доступно в настольном приложении.</p>
        </div>
      ) : (
        <>
          <div className="git-stats">
            {[
              ["all", "Все проекты", repos.length],
              [
                "clean",
                "Без локальных правок",
                repos.filter((r) => tone(r) === "clean").length,
              ],
              [
                "dirty",
                "Есть изменения",
                repos.filter((r) => tone(r) === "dirty").length,
              ],
              [
                "attention",
                "Требуют внимания",
                repos.filter((r) => tone(r) === "attention").length,
              ],
            ].map(([key, label, count]) => (
              <button
                key={key}
                className={category === key ? "active" : ""}
                onClick={() => setCategory(String(key))}
                aria-pressed={category === key}
              >
                <span>{label}</span>
                <strong>{count}</strong>
              </button>
            ))}
          </div>
          <div className="git-roots-head">
            <button
              className="git-text-button"
              onClick={() => setRootsOpen(!rootsOpen)}
            >
              <FolderOpen size={14} />
              {catalog?.roots.length ?? 0} папок для поиска{" "}
              {rootsOpen ? (
                <ChevronDown size={13} />
              ) : (
                <ChevronRight size={13} />
              )}
            </button>
            <span>
              {loading
                ? "Проверяем Git…"
                : catalog
                  ? `Локальная проверка: ${time(catalog.checkedAt)}`
                  : "Ожидаем список"}
            </span>
          </div>
          {rootsOpen && (
            <div className="git-roots">
              {catalog?.roots.map((root) => (
                <div key={root.id}>
                  <FolderOpen size={15} />
                  <span title={root.path}>{root.path}</span>
                  <button
                    className="icon-button"
                    disabled={busy}
                    aria-label={`Убрать папку ${root.path}`}
                    onClick={() => void removeRoot(root.id)}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
              <p>Удаление папки из списка сохраняет её файлы и репозитории.</p>
            </div>
          )}
          {!!catalog?.rootErrors.length && (
            <div className="git-banner error" role="alert">
              Некоторые папки недоступны. Раскройте список папок и выберите
              актуальные пути.
            </div>
          )}
          {catalog?.truncated && (
            <div className="git-banner" role="status">
              Показана часть репозиториев: предел — 120 проектов, глубина поиска
              — 4 уровня. Добавьте нужную вложенную папку отдельно.
            </div>
          )}
          {loading && !catalog ? (
            <div className="git-loading" role="status">
              <Loader2 className="spin" size={23} />
              <span>
                Проверяем репозитории…
                <small>Файлы и ветки остаются на месте.</small>
              </span>
            </div>
          ) : !repos.length ? (
            <div className="git-empty">
              <FolderGit2 size={39} />
              <h2>
                {catalog?.roots.length
                  ? "Репозитории пока не найдены"
                  : "Соберём проекты в одном месте"}
              </h2>
              <p>
                Добавьте папку с проектами или отдельный Git-репозиторий.
                <br />
                Вы увидите ветки, изменения и доступные действия.
              </p>
              <button
                className="primary"
                disabled={busy}
                onClick={() => void addRoot()}
              >
                <Plus size={16} /> Выбрать папку
              </button>
            </div>
          ) : (
            <div className="git-columns">
              <section
                className="git-repositories"
                aria-label="Git-репозитории"
              >
                <label className="git-search">
                  <Search size={16} />
                  <input
                    ref={searchRef}
                    aria-label="Поиск репозиториев"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Найти проект…"
                  />
                </label>
                <div className="git-repo-list">
                  {visible.map((repo) => (
                    <button
                      className={`git-repo ${selected === repo.id ? "selected" : ""}`}
                      key={repo.id}
                      onClick={() => {
                        setSelected(repo.id);
                        setTab("files");
                        setOutcome(null);
                      }}
                      aria-label={`Выбрать репозиторий ${repo.name}`}
                      aria-pressed={selected === repo.id}
                    >
                      <span className={`git-repo-symbol ${tone(repo)}`}>
                        <FolderGit2 size={21} />
                      </span>
                      <span className="git-repo-title">
                        <strong>{repo.name}</strong>
                        <small>
                          <GitBranch size={11} />
                          {repo.branch ?? "Без ветки"}
                        </small>
                        <span className={`git-repo-state ${tone(repo)}`}>
                          {summary(repo)}
                        </span>
                      </span>
                      <ChevronRight size={13} />
                    </button>
                  ))}
                  {!visible.length && (
                    <p className="git-no-matches">Подходящих проектов нет.</p>
                  )}
                </div>
              </section>
              <section
                className="git-inspector"
                aria-label="Состояние Git-репозитория"
              >
                {selectedRepo ? (
                  <>
                    <div className="git-repo-heading">
                      <div>
                        <span className="git-caption">ВЫБРАННЫЙ ПРОЕКТ</span>
                        <h2>{selectedRepo.name}</h2>
                        <p title={selectedRepo.path}>{selectedRepo.path}</p>
                      </div>
                      <button
                        className="icon-button"
                        aria-label="Показать папку репозитория"
                        onClick={() =>
                          void window.api?.showInFolder(selectedRepo.path)
                        }
                      >
                        <FolderOpen size={19} />
                      </button>
                    </div>
                    <div className="git-branch-row">
                      <span>
                        <GitBranch size={15} />
                        {selectedRepo.branch ?? "Detached HEAD"}
                      </span>
                      <code>{short(selectedRepo.oid)}</code>
                      <span className={`git-repo-state ${tone(selectedRepo)}`}>
                        {summary(selectedRepo)}
                      </span>
                    </div>
                    {selectedRepo.error ? (
                      <div className="git-policy" role="alert">
                        {selectedRepo.error}
                      </div>
                    ) : (
                      <>
                        <div className="git-tracking">
                          <div>
                            <span>Отслеживаемая ветка</span>
                            <strong>
                              {selectedRepo.upstream?.replace(
                                /^refs\/remotes\//,
                                "",
                              ) ?? "Не настроена"}
                            </strong>
                          </div>
                          <div>
                            <span>Впереди</span>
                            <strong>
                              <ArrowUpFromLine size={14} />
                              {selectedRepo.ahead ?? "—"}
                            </strong>
                          </div>
                          <div>
                            <span>Позади</span>
                            <strong>
                              <ArrowDownToLine size={14} />
                              {selectedRepo.behind ?? "—"}
                            </strong>
                          </div>
                        </div>
                        <p className="git-tracking-note">
                          Сведения об удалённой ветке — по последней загрузке из
                          Git.
                        </p>
                        <div className="git-operation-buttons">
                          {(["fetch", "update", "push"] as GitAction[]).map(
                            (action) => (
                              <button
                                key={action}
                                className={action === "fetch" ? "primary" : ""}
                                disabled={
                                  busy || !!selectedRepo.actions[action]
                                }
                                title={
                                  selectedRepo.actions[action] ?? labels[action]
                                }
                                onClick={() => void prepare(action)}
                              >
                                {preparing === action ? (
                                  <Loader2 className="spin" size={15} />
                                ) : action === "fetch" ? (
                                  <RefreshCw size={15} />
                                ) : action === "update" ? (
                                  <ArrowDownToLine size={15} />
                                ) : (
                                  <ArrowUpFromLine size={15} />
                                )}
                                <span>{labels[action]}</span>
                              </button>
                            ),
                          )}
                        </div>
                        {(selectedRepo.dirty ||
                          selectedRepo.blocked.length > 0 ||
                          !selectedRepo.upstream ||
                          !selectedRepo.branch) && (
                          <p className="git-policy">
                            {selectedRepo.actions.update}
                          </p>
                        )}
                        {activeJob && (
                          <div className="git-active" role="status">
                            <Loader2 className="spin" size={16} />
                            {labels[activeJob.action]}… Дождитесь завершения.
                          </div>
                        )}
                        <div
                          className="git-tabs"
                          role="group"
                          aria-label="Сведения о репозитории"
                        >
                          <button
                            aria-pressed={tab === "files"}
                            onClick={() => setTab("files")}
                          >
                            <FileCode2 size={14} /> Изменения{" "}
                            <span>{selectedRepo.changeCount}</span>
                          </button>
                          <button
                            aria-pressed={tab === "branches"}
                            onClick={() => setTab("branches")}
                          >
                            <GitBranch size={14} /> Ветки{" "}
                            <span>{selectedRepo.branches.length}</span>
                          </button>
                          <button
                            aria-pressed={tab === "history"}
                            onClick={() => setTab("history")}
                          >
                            <History size={14} /> Операции{" "}
                            <span>{history.length}</span>
                          </button>
                        </div>
                        {tab === "files" ? (
                          <div className="git-files">
                            {selectedRepo.changes.length ? (
                              selectedRepo.changes.map((file, i) => (
                                <button
                                  className="git-file"
                                  key={file.path + i}
                                  onClick={() => void readDiff(file.path)}
                                >
                                  <span
                                    className={
                                      file.conflict
                                        ? "git-file-conflict"
                                        : "git-file-code"
                                    }
                                  >
                                    {file.untracked
                                      ? "??"
                                      : file.index + file.worktree}
                                  </span>
                                  <span title={file.path}>
                                    {file.path}
                                    {file.original && (
                                      <small>из {file.original}</small>
                                    )}
                                  </span>
                                  <ChevronRight size={13} />
                                </button>
                              ))
                            ) : (
                              <div className="git-clean-state">
                                <Check size={25} />
                                <strong>Всё на своих местах</strong>
                                <p>В рабочей папке нет локальных изменений.</p>
                              </div>
                            )}
                            {selectedRepo.changesTruncated && (
                              <p className="git-tracking-note">
                                Показаны первые 1 000 файлов.
                              </p>
                            )}
                          </div>
                        ) : tab === "branches" ? (
                          <div className="git-branches">
                            {selectedRepo.branches.map((branch) => (
                              <div key={branch.name}>
                                <GitBranch size={15} />
                                <span>
                                  <strong>{branch.name}</strong>
                                  <small>
                                    {branch.upstream || "Без upstream"}
                                  </small>
                                </span>
                                {branch.name === selectedRepo.branch && (
                                  <span className="git-branch-current">
                                    Текущая
                                  </span>
                                )}
                              </div>
                            ))}
                            <p className="git-tracking-note">
                              Здесь показаны локальные ветки. Переключение
                              выполняется в вашем редакторе.
                            </p>
                          </div>
                        ) : (
                          <div className="git-history">
                            {history.map((job) => (
                              <details key={job.id}>
                                <summary>
                                  <span
                                    className={
                                      job.status === "success"
                                        ? "git-job-success"
                                        : "git-job-error"
                                    }
                                  >
                                    {job.status === "success" ? (
                                      <Check size={15} />
                                    ) : (
                                      <X size={15} />
                                    )}
                                  </span>
                                  <span>{labels[job.action]}</span>
                                  <time>{time(job.startedAt)}</time>
                                  <ChevronDown size={13} />
                                </summary>
                                <pre>
                                  {job.output ||
                                    "Git завершился без дополнительного вывода."}
                                </pre>
                                {job.warning && <p>{job.warning}</p>}
                              </details>
                            ))}
                            {!history.length && (
                              <div className="git-clean-state">
                                <Clock3 size={24} />
                                <strong>Пока без операций</strong>
                                <p>
                                  Результаты ваших действий сохранятся здесь.
                                </p>
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </>
                ) : (
                  <div className="git-empty">
                    <FolderGit2 size={30} />
                    <h2>Выберите проект</h2>
                    <p>
                      {targetPath && !repos.some((r) => r.path === targetPath)
                        ? "Добавьте папку нужного проекта, чтобы увидеть его состояние."
                        : "Его состояние появится здесь."}
                    </p>
                  </div>
                )}
              </section>
            </div>
          )}
          <div className="git-footer">
            <span>
              <ShieldCheck size={14} /> Перед изменениями — проверка состояния и
              конкретный план
            </span>
            <span>ScriptTools · Рабочие файлы сохраняются на месте</span>
          </div>
        </>
      )}
      {plan && (
        <Modal
          title={labels[plan.action]}
          subtitle="Проверьте проект и назначение. Перед выполнением появится системное подтверждение."
          onClose={closePlan}
          busy={executing}
        >
          <div className="git-plan">
            <div className="git-plan-project">
              <FolderGit2 size={27} />
              <span>
                <strong>{plan.name}</strong>
                <small>{plan.path}</small>
              </span>
            </div>
            <dl>
              <dt>Ветка</dt>
              <dd>{plan.branch}</dd>
              <dt>Назначение</dt>
              <dd>{plan.target}</dd>
              <dt>Удалённая ветка</dt>
              <dd>{plan.targetBranch}</dd>
              {plan.action !== "fetch" && (
                <>
                  <dt>Коммитов</dt>
                  <dd>{plan.count}</dd>
                  <dt>
                    {plan.action === "update"
                      ? "Обновление"
                      : "Отправляемый коммит"}
                  </dt>
                  <dd>
                    <code>{short(plan.from)}</code>
                    {plan.action === "update" && (
                      <>
                        {" "}
                        <ArrowRight size={13} /> <code>{short(plan.to)}</code>
                      </>
                    )}
                  </dd>
                </>
              )}
            </dl>
            <p>
              {plan.action === "fetch"
                ? "Будут получены объекты и сведения об upstream. Рабочие файлы остаются на месте."
                : plan.action === "update"
                  ? "Рабочая ветка будет продвинута до указанного коммита только fast-forward."
                  : "Будут отправлены уже созданные коммиты текущей ветки в указанную ветку назначения."}
            </p>
          </div>
          <div className="modal-actions">
            <button disabled={executing} onClick={closePlan}>
              Отмена
            </button>
            <button
              className="primary"
              disabled={executing}
              onClick={() => void execute()}
            >
              {executing ? (
                <>
                  <Loader2 className="spin" size={16} /> Выполняется…
                </>
              ) : (
                "Продолжить"
              )}
            </button>
          </div>
        </Modal>
      )}
      {diff && (
        <Modal title="Изменения файла" subtitle={diff.file} onClose={closeDiff}>
          <div className="git-diff-tabs">
            <button
              aria-pressed={!diff.staged}
              disabled={diff.loading}
              onClick={() => void readDiff(diff.file, false)}
            >
              Рабочая папка
            </button>
            <button
              aria-pressed={diff.staged}
              disabled={diff.loading}
              onClick={() => void readDiff(diff.file, true)}
            >
              Подготовлено к коммиту
            </button>
          </div>
          <pre className="git-diff">
            {diff.loading ? "Читаем изменения…" : diff.text}
          </pre>
        </Modal>
      )}
    </div>
  );
}
