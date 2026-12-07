import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { ChevronDown, File, FolderOpen, X } from "lucide-react";
import type {
  LauncherApi,
  ScriptEntry,
  ScriptInput,
  ScriptType,
} from "./types";
import { basename, detectType, typeLabels } from "./utils";

export function Modal({
  title,
  subtitle,
  children,
  onClose,
  busy = false,
  error,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
  error?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="modal-head">
        <div>
          <h2 id={id}>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button
          className="icon-button"
          aria-label="Закрыть диалог"
          onClick={onClose}
          disabled={busy}
        >
          <X size={19} />
        </button>
      </div>
      {error && (
        <div className="modal-error" role="alert">
          {error}
        </div>
      )}
      {children}
    </dialog>
  );
}
export function Empty({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <FolderOpen size={30} strokeWidth={1.4} />
      </div>
      <h2>{title}</h2>
      <p>{children}</p>
      {action}
    </div>
  );
}
const blank: ScriptInput = {
  name: "",
  path: "",
  category: "",
  type: "python",
  args: "",
  interpreter: "",
  cwd: "",
  description: "",
};
export function ScriptEditor({
  entry,
  api,
  busy,
  onSave,
  onClose,
  onError,
  error,
}: {
  entry?: ScriptEntry;
  api: LauncherApi;
  busy: boolean;
  onSave: (value: ScriptInput) => void;
  onClose: () => void;
  onError: (e: unknown) => void;
  error?: string;
}) {
  const [value, setValue] = useState<ScriptInput>(entry ? { ...entry } : blank);
  const [picking, setPicking] = useState(false);
  const field = <K extends keyof ScriptInput>(key: K, next: ScriptInput[K]) =>
    setValue((old) => ({ ...old, [key]: next }));
  async function pick() {
    setPicking(true);
    try {
      const path = await api.pickFile();
      if (path)
        setValue((v) => ({
          ...v,
          path,
          name: v.name || basename(path),
          type: detectType(path),
        }));
    } catch (e) {
      onError(e);
    } finally {
      setPicking(false);
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    onSave({
      ...value,
      path: value.path.trim(),
      name: value.name.trim() || basename(value.path),
      category: value.category.trim() || "Без категории",
    });
  }
  return (
    <Modal
      error={error}
      title={entry ? "Редактировать скрипт" : "Новый скрипт"}
      subtitle="Файл остаётся на своём месте. Здесь хранятся параметры запуска."
      busy={busy || picking}
      onClose={onClose}
    >
      <form onSubmit={submit} className="editor">
        <label>
          Файл
          <div className="input-action">
            <input
              aria-label="Файл"
              autoFocus
              required
              value={value.path}
              onChange={(e) => field("path", e.target.value)}
              placeholder="C:\Scripts\my-script.py"
            />
            <button
              type="button"
              onClick={pick}
              disabled={picking || busy}
              aria-label="Выбрать файл"
            >
              <FolderOpen size={18} />
            </button>
          </div>
        </label>
        <div className="form-columns">
          <label>
            Название
            <input
              required
              value={value.name}
              onChange={(e) => field("name", e.target.value)}
              placeholder="Название в библиотеке"
            />
          </label>
          <label>
            Категория
            <input
              value={value.category}
              onChange={(e) => field("category", e.target.value)}
              placeholder="Без категории"
            />
          </label>
        </div>
        <label>
          Описание <span className="muted">· необязательно</span>
          <textarea
            rows={2}
            value={value.description || ""}
            onChange={(e) => field("description", e.target.value)}
            placeholder="Для чего нужен этот скрипт"
          />
        </label>
        <div className="form-columns">
          <label>
            Тип
            <select
              aria-label="Тип"
              value={value.type}
              onChange={(e) => field("type", e.target.value as ScriptType)}
            >
              {Object.entries(typeLabels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Аргументы
            <input
              value={value.args}
              onChange={(e) => field("args", e.target.value)}
              placeholder={'--output "Моя папка"'}
            />
          </label>
        </div>
        <details>
          <summary>
            Дополнительные параметры <ChevronDown size={16} />
          </summary>
          <div className="advanced">
            <label>
              Интерпретатор
              <input
                value={value.interpreter}
                onChange={(e) => field("interpreter", e.target.value)}
                placeholder="По умолчанию из PATH"
              />
            </label>
            <label>
              Рабочая папка
              <input
                value={value.cwd}
                onChange={(e) => field("cwd", e.target.value)}
                placeholder="Папка самого скрипта"
              />
            </label>
          </div>
        </details>
        <div className="modal-footer">
          <button type="button" onClick={onClose} disabled={busy || picking}>
            Отмена
          </button>
          <button className="primary" disabled={busy || picking}>
            {busy ? "Сохраняем…" : entry ? "Сохранить" : "Добавить скрипт"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function FileMark({ type }: { type: ScriptType }) {
  const labels: Record<ScriptType, string> = {
    python: "Py",
    node: "JS",
    powershell: ">_",
    batch: "cmd",
    exe: "app",
    unknown: "",
  };
  return (
    <span className={`file-mark ${type}`} aria-hidden="true">
      {labels[type] || <File size={25} />}
    </span>
  );
}
