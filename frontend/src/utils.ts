import type { ApiError, ScriptEntry, ScriptType } from "./types";
export const typeLabels: Record<ScriptType, string> = {
  python: "Python",
  node: "JavaScript",
  powershell: "PowerShell",
  batch: "Batch",
  exe: "Приложение",
  unknown: "Файл",
};
export const typeMarks: Record<ScriptType, string> = {
  python: "Py",
  node: "JS",
  powershell: ">_",
  batch: "cmd",
  exe: "app",
  unknown: "file",
};
export const basename = (path: string) => path.split(/[\\/]/).pop() || path;
export function detectType(path: string): ScriptType {
  const ext = path.split(".").pop()?.toLowerCase() || "";
  return (
    (
      {
        py: "python",
        pyw: "python",
        js: "node",
        mjs: "node",
        cjs: "node",
        ps1: "powershell",
        bat: "batch",
        cmd: "batch",
        exe: "exe",
      } as Record<string, ScriptType>
    )[ext] || "unknown"
  );
}
export function unwrap<T>(result: T | ApiError): T {
  if (result && typeof result === "object" && "error" in result)
    throw new Error(String(result.error));
  return result as T;
}
export function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
export function date(value?: string | null) {
  if (!value) return "Ещё не запускался";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? "Дата неизвестна"
    : parsed.toLocaleString("ru-RU", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
}
export function filterScripts(
  scripts: ScriptEntry[],
  filter: string,
  search: string,
) {
  const q = search.trim().toLocaleLowerCase("ru");
  return scripts
    .filter((s) => {
      const matches =
        filter === "all" ||
        (filter === "favorites" && s.favorite) ||
        (filter === "recent" && s.lastRunAt) ||
        filter === `category:${s.category || "Без категории"}` ||
        filter === `repo:${s.repoId}`;
      return (
        matches &&
        (!q ||
          [s.name, s.category, s.path, s.description || ""]
            .join(" ")
            .toLocaleLowerCase("ru")
            .includes(q))
      );
    })
    .sort((a, b) =>
      filter === "recent"
        ? (b.lastRunAt || "").localeCompare(a.lastRunAt || "")
        : Number(b.favorite) - Number(a.favorite) ||
          a.name.localeCompare(b.name, "ru"),
    );
}
