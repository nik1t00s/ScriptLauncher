export type GitAction = "fetch" | "update" | "push";
export interface GitChange {
  path: string;
  original: string | null;
  index: string;
  worktree: string;
  untracked: boolean;
  conflict: boolean;
}
export interface GitRepo {
  id: string;
  name: string;
  path: string;
  error?: string;
  branch: string | null;
  oid: string | null;
  upstream: string | null;
  remote: string | null;
  remoteRef: string | null;
  upstreamOid: string | null;
  ahead: number | null;
  behind: number | null;
  dirty: boolean;
  conflict: boolean;
  blocked: string[];
  changes: GitChange[];
  changeCount: number;
  changesTruncated: boolean;
  branches: { name: string; upstream: string }[];
  fetchUrl: string;
  pushUrl: string;
  actions: Record<GitAction, string | null>;
  checkedAt: string;
}
export interface GitJob {
  id: string;
  repoId: string;
  name: string;
  path: string;
  action: GitAction;
  status: "running" | "success" | "error";
  startedAt: string;
  endedAt?: string;
  output?: string;
  warning?: string;
}
export interface GitPlan {
  id: string;
  repoId: string;
  action: GitAction;
  name: string;
  path: string;
  branch: string;
  target: string;
  targetBranch: string;
  from: string;
  to: string;
  count: number | null;
  expiresAt: number;
}
export interface GitJobs {
  active: GitJob[];
  history: GitJob[];
}
export interface GitCatalog extends GitJobs {
  roots: { id: string; path: string }[];
  rootErrors: { id: string; message: string }[];
  repos: GitRepo[];
  truncated: boolean;
  checkedAt: string;
}
export interface GitApi {
  catalog(): Promise<GitCatalog>;
  jobs(): Promise<GitJobs>;
  initial(): Promise<boolean>;
  addRoot(): Promise<GitCatalog | null>;
  removeRoot(id: string): Promise<GitCatalog>;
  preview(id: string, action: GitAction): Promise<GitPlan>;
  execute(id: string): Promise<GitJob | { status: "cancelled" }>;
  discard(id: string): Promise<boolean>;
  diff(
    id: string,
    file: string,
    staged: boolean,
  ): Promise<{ text: string; file: string }>;
  onOpen(callback: () => void): () => void;
}
declare global {
  interface Window {
    tools?: GitApi;
  }
}
