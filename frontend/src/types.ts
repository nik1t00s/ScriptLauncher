export type ScriptType =
  "python" | "node" | "powershell" | "batch" | "exe" | "unknown";
export interface ScriptEntry {
  id: string;
  name: string;
  path: string;
  type: ScriptType;
  category: string;
  args: string;
  interpreter: string;
  cwd: string;
  favorite: boolean;
  repoId: string | null;
  createdAt: string;
  lastRunAt: string | null;
  description?: string;
}
export interface Repo {
  id: string;
  name: string;
  url: string;
  localPath: string;
  addedAt: string;
}
export interface Library {
  scripts: ScriptEntry[];
  repos: Repo[];
}
export type ScriptInput = Pick<
  ScriptEntry,
  | "name"
  | "path"
  | "type"
  | "category"
  | "args"
  | "interpreter"
  | "cwd"
  | "description"
>;
export interface ScannedFile {
  relPath: string;
  fullPath: string;
  type: ScriptType;
}
export interface Run {
  revision: number;
  runId: string;
  scriptId: string | null;
  name: string;
  startedAt: string;
  endedAt?: string;
  code?: number | null;
  status: "running" | "stopping" | "success" | "error" | "stopped";
  output: string;
  repoAdded?: string | null;
}
export interface ApiError {
  error: string;
}
export interface LauncherApi {
  getLibrary(): Promise<Library>;
  addScript(entry: ScriptInput): Promise<ScriptEntry>;
  updateScript(
    id: string,
    patch: Partial<ScriptInput> & { favorite?: boolean },
  ): Promise<ScriptEntry | null>;
  removeScript(id: string): Promise<boolean>;
  runScript(
    id: string,
    args: string,
  ): Promise<{ runId?: string | null; opened?: boolean } | ApiError>;
  stopRun(id: string): Promise<boolean>;
  getRuns(): Promise<Run[]>;
  pickFile(): Promise<string | null>;
  showInFolder(path: string): Promise<boolean>;
  addRepo(url: string): Promise<{ runId: string; repoId: string } | ApiError>;
  updateRepo(id: string): Promise<{ runId: string } | ApiError>;
  removeRepo(id: string, deleteFiles: boolean): Promise<boolean>;
  scanRepo(
    id: string,
  ): Promise<
    { repo: Pick<Repo, "id" | "name">; files: ScannedFile[] } | ApiError
  >;
  addScannedScripts(id: string, files: ScannedFile[]): Promise<ScriptEntry[]>;
  onRunStarted(cb: (run: Run) => void): () => void;
  onRunOutput(
    cb: (event: {
      runId: string;
      stream: string;
      data: string;
      revision: number;
    }) => void,
  ): () => void;
  onRunExit(cb: (run: Run) => void): () => void;
}
declare global {
  interface Window {
    api?: LauncherApi;
  }
}
