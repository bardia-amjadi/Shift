// Typed client for the Shift Core Engine public API (v1). See docs/api-v1.md.
// This is the seed of the future TypeScript SDK: it must not import anything from the UI.
import { readSse } from "./sse";

export const DEFAULT_CORE_URL = "http://127.0.0.1:47821";

export interface Health {
  status: "ok";
  startedAt: string;
  uptimeSeconds: number;
}

export interface EngineVersion {
  name: string;
  version: string;
  apiVersion: string;
  os: string;
  architecture: string;
}

export interface EngineEvent {
  type: string;
  timestamp: string;
  data?: unknown;
}

export type ProviderKind = "anthropic" | "openAI" | "gemini" | "ollama" | "openRouter" | "openAICompatible";

export interface ProviderKindInfo {
  kind: ProviderKind;
  label: string;
  defaultBaseUrl: string;
  requiresApiKey: boolean;
  notes: string;
}

export interface ProviderStatus {
  id: string;
  kind: ProviderKind;
  displayName: string;
  baseUrl: string;
  enabled: boolean;
  hasKey: boolean;
  /** Requests stay on this machine / local network (works offline). */
  isLocal: boolean;
}

export interface ProvidersResponse {
  secretStorage: { description: string; osBacked: boolean };
  providers: ProviderStatus[];
}

/** Capability flags are null when the provider does not report them. */
export interface ModelInfo {
  id: string;
  displayName: string;
  contextWindow?: number | null;
  supportsVision?: boolean | null;
  supportsTools?: boolean | null;
}

export type ChatRole = "system" | "user" | "assistant";
export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ChatRequestBody {
  providerId: string;
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  /** Retrieve passages from these collections (empty = all) and answer with numbered references. */
  knowledge?: { collectionIds?: string[]; topK?: number };
}

export interface TokenUsage {
  inputTokens?: number | null;
  outputTokens?: number | null;
}

export interface Reliability { level: string; note: string }
export type SourceKind = "file" | "url" | "text" | "folder" | "repo";

export interface SearchHit {
  chunkId: string; sourceId: string; collectionId: string; collectionName: string;
  sourceTitle: string; sourceUri: string; kind: SourceKind;
  location?: string | null; heading?: string | null;
  excerpt: string; score: number; retrievedAt: string; reliability: Reliability;
}
export interface SearchResult { mode: "keyword" | "hybrid"; hits: SearchHit[]; warning?: string | null }
export interface ChatReference { n: number; hit: SearchHit }

export interface KnowledgeCollection {
  id: string; name: string; description?: string | null; createdAt: string;
  embeddingProviderId?: string | null; embeddingModel?: string | null;
}
export interface CollectionView { collection: KnowledgeCollection; sourceCount: number; chunkCount: number; embeddedChunks: number }
export interface KnowledgeSource {
  id: string; collectionId: string; kind: SourceKind; title: string; uri: string;
  addedAt: string; retrievedAt: string; chunkCount: number; charCount: number;
  reliability: Reliability; revision?: string | null; embeddedWith?: string | null; note?: string | null;
}
export type AddSourceBody =
  | { kind: "url" | "repo"; url: string }
  | { kind: "path"; path: string }
  | { kind: "text"; title: string; text: string };

export interface MemoryNote {
  id: string; scope: "user" | "project"; projectId?: string | null; text: string;
  origin: "user" | "agent"; status: "stated" | "cited" | "unverified";
  citations: { sourceId?: string | null; title: string; uri: string }[]; createdAt: string;
}
export interface ProcessInfo {
  id: string; projectId: string; command: string; source: string; status: string;
  exitCode?: number | null; startedAt: string; endedAt?: string | null;
}
export interface ProcessOutput { text: string; next: number; truncated: boolean }
export interface GitChange { path: string; status: string }
export interface GitStatus {
  available: boolean; isRepo: boolean; branch?: string | null; upstream?: string | null;
  ahead: number; behind: number; changed: GitChange[]; truncated: boolean;
}
export interface GitHubStatus { connected: boolean; login?: string | null }
export interface SandboxSettings { enabled: boolean; network: boolean; image?: string | null }
export interface SandboxStatus { dockerAvailable: boolean; dockerVersion?: string | null; problem?: string | null; settings: SandboxSettings; defaultImage: string }
export interface CheckStep { name: string; command: string; status: "passed" | "failed" | "skipped"; exitCode?: number | null; durationMs: number; output: string }
export interface CheckReport { projectType: string; sandboxed: boolean; where: string; passed?: boolean | null; summary: string; startedAt: string; steps: CheckStep[] }
export interface DeliveredFile { path: string; name: string; bytes: number; files?: number | null }
export interface ConversationSummary { id: string; title: string; status: TaskStatus; updatedAt: string; createdAt: string }
export interface SearchSettings { backend: "none" | "brave" | "tavily" | "searxng" | "wikipedia"; searxngUrl?: string | null; hasKey: boolean; configured: boolean }

export interface CatalogModel { name: string; label: string; size: string; note: string; recommended: boolean }
export interface PullState { model: string; status: string; completed: number; total: number; done: boolean; error: string | null; startedAt: string }
export interface LocalModelStatus {
  ollamaRunning: boolean;
  ollamaVersion: string | null;
  ollamaUrl: string;
  installed: string[];
  pulls: PullState[];
  catalog: CatalogModel[];
  settings: { searchFirst: boolean; models: { providerId: string; model: string }[] };
}
export interface OllamaInstallState { phase: "idle" | "downloading" | "verifying" | "installing" | "starting" | "done" | "failed" | "cancelled"; downloaded: number; total: number; error: string | null; notice: string | null }
export interface OllamaSetupInfo { platform: "windows" | "linux" | "mac" | "other"; canAutoInstall: boolean; manualCommand: string | null; downloadUrl: string; installed: boolean; running: boolean; install: OllamaInstallState }
export interface SystemInfo { ramGb: number; cpus: number; os: string; arch: string; gpu: string | null; gpuMemoryGb: number | null; sharedMemory: boolean; tier: "light" | "mid" | "full" }
export interface LocalModelsResponse { status: LocalModelStatus; searchConfigured: boolean }

export type ChatEvent =
  | { type: "references"; mode: string; warning?: string | null; references: ChatReference[] }
  | { type: "delta"; text: string }
  | { type: "done"; finishReason?: string | null; usage?: TokenUsage | null }
  | { type: "error"; code: string; message: string; retryable?: boolean };

export interface Project {
  id: string;
  name: string;
  path: string;
  createdAt: string;
}

export interface TeamMember { providerId: string; model: string }
export interface TeamSettings {
  enabled: boolean;
  planner: TeamMember | null;
  reviewer: TeamMember | null;
  fallback: TeamMember | null;
  moreBackups?: TeamMember[] | null;
  when: "complex" | "always";
}

export type TaskStatus = "running" | "paused" | "waitingApproval" | "completed" | "failed" | "cancelled" | "interrupted";

export interface TaskStep {
  id: number;
  kind: "user" | "assistant" | "tool" | "system" | "team";
  text: string;
  tool?: string | null;
  status: string;
  result?: string | null;
  time: string;
}

export interface PlanItem {
  text: string;
  status: "pending" | "in_progress" | "done";
}

export interface FileChange {
  path: string;
  action: string;
  time: string;
}

export interface ApprovalRequest {
  id: string;
  tool: string;
  summary: string;
  risk: "normal" | "high";
  detail?: string | null;
}

export type ApprovalDecision = "deny" | "approve" | "approveForTask";

export interface TaskView {
  id: string;
  projectId: string;
  goal: string;
  providerId: string;
  model: string;
  status: TaskStatus;
  pauseRequested: boolean;
  createdAt: string;
  updatedAt: string;
  steps: TaskStep[];
  plan: PlanItem[];
  fileChanges: FileChange[];
  pendingApproval?: ApprovalRequest | null;
  error?: string | null;
  inputTokens: number;
  outputTokens: number;
  autoApproveCommands: boolean;
  kind?: "engineering" | "research" | "assistant";
}

/** An error reported by the engine (including failures of upstream providers). */
export class CoreError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable = false,
    public readonly retryAfterSeconds?: number | null,
  ) {
    super(message);
    this.name = "CoreError";
  }
}

export class CoreClient {
  constructor(
    private readonly baseUrl: string = DEFAULT_CORE_URL,
    private readonly token?: string | null,
  ) {}

  private headers(json = false): Record<string, string> {
    const h: Record<string, string> = {};
    if (this.token) h["Authorization"] = `Bearer ${this.token}`;
    if (json) h["Content-Type"] = "application/json";
    return h;
  }

  private async request(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    const res = await fetch(`${this.baseUrl}/v1${path}`, {
      method,
      headers: this.headers(body !== undefined),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
    if (!res.ok) throw await toError(res, path);
    return res;
  }

  private async json<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    return (await (await this.request(method, path, body, signal)).json()) as T;
  }

  health(signal?: AbortSignal): Promise<Health> {
    return this.json("GET", "/health", undefined, signal);
  }

  version(signal?: AbortSignal): Promise<EngineVersion> {
    return this.json("GET", "/version", undefined, signal);
  }

  providerKinds(): Promise<ProviderKindInfo[]> {
    return this.json("GET", "/provider-kinds");
  }

  providers(): Promise<ProvidersResponse> {
    return this.json("GET", "/providers");
  }

  saveProvider(
    id: string,
    body: { kind: ProviderKind; displayName?: string; baseUrl?: string; enabled?: boolean },
  ): Promise<ProviderStatus> {
    return this.json("PUT", `/providers/${encodeURIComponent(id)}`, body);
  }

  async deleteProvider(id: string): Promise<void> {
    await this.request("DELETE", `/providers/${encodeURIComponent(id)}`);
  }

  async setApiKey(id: string, apiKey: string): Promise<void> {
    await this.request("PUT", `/providers/${encodeURIComponent(id)}/key`, { apiKey });
  }

  async clearApiKey(id: string): Promise<void> {
    await this.request("DELETE", `/providers/${encodeURIComponent(id)}/key`);
  }

  async models(id: string, signal?: AbortSignal): Promise<ModelInfo[]> {
    const r = await this.json<{ models: ModelInfo[] }>("GET", `/providers/${encodeURIComponent(id)}/models`, undefined, signal);
    return r.models;
  }

  testProvider(id: string): Promise<{ ok: true; modelCount: number } | { ok: false; error: { code: string; message: string } }> {
    return this.json("POST", `/providers/${encodeURIComponent(id)}/test`);
  }

  async projects(): Promise<Project[]> {
    return (await this.json<{ projects: Project[] }>("GET", "/projects")).projects;
  }

  createProject(name: string, path?: string): Promise<Project> {
    return this.json("POST", "/projects", { name, path: path || undefined });
  }

  async deleteProject(id: string): Promise<void> {
    await this.request("DELETE", `/projects/${encodeURIComponent(id)}`);
  }

  async tasks(projectId?: string): Promise<TaskView[]> {
    const q = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    return (await this.json<{ tasks: TaskView[] }>("GET", `/tasks${q}`)).tasks;
  }

  task(id: string, signal?: AbortSignal): Promise<TaskView> {
    return this.json("GET", `/tasks/${encodeURIComponent(id)}`, undefined, signal);
  }

  startTask(projectId: string, body: { goal: string; providerId: string; model: string }): Promise<TaskView> {
    return this.json("POST", `/projects/${encodeURIComponent(projectId)}/tasks`, body);
  }

  sendTaskMessage(id: string, text: string): Promise<TaskView> {
    return this.json("POST", `/tasks/${encodeURIComponent(id)}/message`, { text });
  }

  taskAction(id: string, action: "pause" | "resume" | "cancel"): Promise<TaskView> {
    return this.json("POST", `/tasks/${encodeURIComponent(id)}/${action}`);
  }

  decideApproval(taskId: string, approvalId: string, decision: ApprovalDecision): Promise<TaskView> {
    return this.json("POST", `/tasks/${encodeURIComponent(taskId)}/approvals/${encodeURIComponent(approvalId)}`, { decision });
  }

  /**
   * Stream a chat completion. Pass an AbortSignal to stop generation; the engine cancels the upstream request.
   * Failures before the first token throw CoreError; failures mid-stream arrive as an `error` event.
   */
  async *streamChat(body: ChatRequestBody, signal?: AbortSignal): AsyncGenerator<ChatEvent> {
    const res = await this.request("POST", "/chat/stream", body, signal);
    if (!res.body) throw new CoreError("invalid_response", "The engine returned no stream.");
    for await (const data of readSse(res.body)) {
      yield JSON.parse(data) as ChatEvent;
    }
  }

  // ---- conversations (the app's single chat) ----
  async conversations(): Promise<ConversationSummary[]> {
    return (await this.json<{ conversations: ConversationSummary[] }>("GET", "/conversations")).conversations;
  }
  startConversation(body: { text: string; providerId: string; model: string }): Promise<TaskView> {
    return this.json("POST", "/conversations", body);
  }
  async deleteConversation(id: string): Promise<void> { await this.request("DELETE", `/conversations/${encodeURIComponent(id)}`); }
  async uploadToLibrary(file: File): Promise<KnowledgeSource> {
    const res = await fetch(`${this.baseUrl}/v1/library/files?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { ...this.headers(false), "Content-Type": "application/octet-stream" },
      body: file,
    });
    if (!res.ok) throw await toError(res, "/library/files");
    return (await res.json()) as KnowledgeSource;
  }

  /** Speech to text through the user's provider. The key stays in the engine. */
  async transcribe(audio: Blob, opts: { providerId: string; model: string; language?: string }, signal?: AbortSignal): Promise<string> {
    const q = new URLSearchParams({ providerId: opts.providerId, model: opts.model });
    if (opts.language) q.set("language", opts.language);
    const res = await fetch(`${this.baseUrl}/v1/audio/transcriptions?${q}`, {
      method: "POST", headers: { ...this.headers(false), "Content-Type": audio.type || "audio/webm" }, body: audio, signal,
    });
    if (!res.ok) throw await toError(res, "/audio/transcriptions");
    return ((await res.json()) as { text: string }).text;
  }

  /** Text to speech through the user's provider; returns the audio. */
  async speak(opts: { providerId: string; model: string; voice: string; input: string }, signal?: AbortSignal): Promise<Blob> {
    const res = await fetch(`${this.baseUrl}/v1/audio/speech`, {
      method: "POST", headers: this.headers(true),
      body: JSON.stringify({ providerId: opts.providerId, model: opts.model, voice: opts.voice, input: opts.input }), signal,
    });
    if (!res.ok) throw await toError(res, "/audio/speech");
    return await res.blob();
  }

  /** Fetches an image from the task's project folder as a blob URL (the endpoint needs the auth header, so <img src> alone cannot). */
  async taskImage(id: string, path: string): Promise<string> {
    const res = await fetch(`${this.baseUrl}/v1/tasks/${encodeURIComponent(id)}/image?path=${encodeURIComponent(path)}`, { headers: this.headers(false) });
    if (!res.ok) throw await toError(res, "/tasks/image");
    return URL.createObjectURL(await res.blob());
  }

  // ---- sandbox, project check, files ----
  systemInfo(): Promise<SystemInfo> { return this.json("GET", "/system"); }
  localModels(): Promise<LocalModelsResponse> { return this.json("GET", "/local-models"); }
  pullModel(model: string): Promise<PullState> { return this.json("POST", "/local-models/pulls", { model }); }
  async cancelPull(model: string): Promise<void> { await this.request("DELETE", `/local-models/pulls/${encodeURIComponent(model)}`); }
  setLightweight(body: { searchFirst: boolean }): Promise<unknown> { return this.json("PUT", "/local-models/settings", body); }
  ollamaSetup(): Promise<OllamaSetupInfo> { return this.json("GET", "/local-models/ollama"); }
  installOllama(): Promise<OllamaInstallState> { return this.json("POST", "/local-models/ollama/install", {}); }
  async cancelOllamaInstall(): Promise<void> { await this.request("DELETE", "/local-models/ollama/install"); }
  startOllama(): Promise<OllamaSetupInfo> { return this.json("POST", "/local-models/ollama/start", {}); }
  teamSettings(): Promise<TeamSettings> { return this.json("GET", "/models/team"); }
  setTeamSettings(t: TeamSettings): Promise<TeamSettings> { return this.json("PUT", "/models/team", t); }
  sandboxStatus(): Promise<SandboxStatus> { return this.json("GET", "/integrations/sandbox"); }
  setSandbox(p: { enabled?: boolean; network?: boolean; image?: string; clearImage?: boolean }): Promise<SandboxStatus> { return this.json("PUT", "/integrations/sandbox", p); }
  runCheck(projectId: string): Promise<CheckReport> { return this.json("POST", `/projects/${encodeURIComponent(projectId)}/check`); }
  latestCheck(projectId: string): Promise<{ report: CheckReport | null; canCheck: boolean }> { return this.json("GET", `/projects/${encodeURIComponent(projectId)}/check`); }
  fileInfo(taskId: string, path: string): Promise<DeliveredFile> {
    return this.json("GET", `/tasks/${encodeURIComponent(taskId)}/file/info?path=${encodeURIComponent(path)}`);
  }
  /** Fetches a file the assistant handed over (authenticated) as a blob the caller can save. */
  async downloadFile(taskId: string, path: string): Promise<Blob> {
    const p = `/tasks/${encodeURIComponent(taskId)}/file?path=${encodeURIComponent(path)}`;
    const res = await fetch(`${this.baseUrl}/v1${p}`, { headers: this.headers(false) });
    if (!res.ok) throw await toError(res, p);
    return res.blob();
  }

  // ---- presentations ----
  /** Saves a self-contained HTML document, or a PDF printed from it, into the conversation's project (exports folder). */
  async exportDocument(taskId: string, name: string, format: "html" | "pdf", html: string): Promise<{ path: string; format: string; bytes: number }> {
    const path = `/tasks/${encodeURIComponent(taskId)}/exports?name=${encodeURIComponent(name)}&format=${format}`;
    const res = await fetch(`${this.baseUrl}/v1${path}`, { method: "POST", headers: { ...this.headers(false), "Content-Type": "text/html; charset=utf-8" }, body: html });
    if (!res.ok) throw await toError(res, path);
    return (await res.json()) as { path: string; format: string; bytes: number };
  }

  // ---- terminal, git, GitHub ----
  async processes(projectId: string): Promise<ProcessInfo[]> {
    return (await this.json<{ processes: ProcessInfo[] }>("GET", `/projects/${encodeURIComponent(projectId)}/processes`)).processes;
  }
  startProcess(projectId: string, command: string): Promise<ProcessInfo> {
    return this.json("POST", `/projects/${encodeURIComponent(projectId)}/processes`, { command });
  }
  processOutput(id: string, since = 0): Promise<{ info: ProcessInfo; output: ProcessOutput }> {
    return this.json("GET", `/processes/${encodeURIComponent(id)}/output?since=${since}`);
  }
  async sendProcessInput(id: string, text: string): Promise<void> { await this.request("POST", `/processes/${encodeURIComponent(id)}/input`, { text }); }
  stopProcess(id: string): Promise<ProcessInfo> { return this.json("DELETE", `/processes/${encodeURIComponent(id)}`); }
  gitStatus(projectId: string): Promise<GitStatus> { return this.json("GET", `/projects/${encodeURIComponent(projectId)}/git`); }
  githubStatus(): Promise<GitHubStatus> { return this.json("GET", "/integrations/github"); }
  setGithubToken(token: string): Promise<GitHubStatus> { return this.json("PUT", "/integrations/github/token", { token }); }
  async clearGithubToken(): Promise<void> { await this.request("DELETE", "/integrations/github/token"); }

  // ---- knowledge, memory, research ----
  collections(): Promise<{ collections: CollectionView[] }> { return this.json("GET", "/knowledge/collections"); }
  createCollection(body: { name: string; description?: string; embeddingProviderId?: string; embeddingModel?: string }): Promise<KnowledgeCollection> {
    return this.json("POST", "/knowledge/collections", body);
  }
  updateCollection(id: string, body: { name?: string; embeddingProviderId?: string; embeddingModel?: string; clearEmbedding?: boolean }): Promise<KnowledgeCollection> {
    return this.json("PATCH", `/knowledge/collections/${encodeURIComponent(id)}`, body);
  }
  async deleteCollection(id: string): Promise<void> { await this.request("DELETE", `/knowledge/collections/${encodeURIComponent(id)}`); }
  embedCollection(id: string): Promise<{ updatedSources: number }> { return this.json("POST", `/knowledge/collections/${encodeURIComponent(id)}/embed`); }
  sources(collectionId: string): Promise<{ sources: KnowledgeSource[] }> { return this.json("GET", `/knowledge/collections/${encodeURIComponent(collectionId)}/sources`); }
  addSource(collectionId: string, body: AddSourceBody): Promise<KnowledgeSource> {
    return this.json("POST", `/knowledge/collections/${encodeURIComponent(collectionId)}/sources`, body);
  }
  async uploadSource(collectionId: string, file: File): Promise<KnowledgeSource> {
    const res = await fetch(`${this.baseUrl}/v1/knowledge/collections/${encodeURIComponent(collectionId)}/sources/file?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { ...this.headers(false), "Content-Type": "application/octet-stream" },
      body: file,
    });
    if (!res.ok) throw await toError(res, "/knowledge/sources/file");
    return (await res.json()) as KnowledgeSource;
  }
  refreshSource(id: string): Promise<KnowledgeSource> { return this.json("POST", `/knowledge/sources/${encodeURIComponent(id)}/refresh`); }
  async deleteSource(id: string): Promise<void> { await this.request("DELETE", `/knowledge/sources/${encodeURIComponent(id)}`); }
  searchKnowledge(q: string, collectionId?: string, limit = 8): Promise<SearchResult> {
    const params = new URLSearchParams({ q, limit: String(limit) });
    if (collectionId) params.set("collectionId", collectionId);
    return this.json("GET", `/knowledge/search?${params}`);
  }
  memory(): Promise<{ notes: MemoryNote[] }> { return this.json("GET", "/memory"); }
  addMemory(body: { text: string; scope: "user" | "project"; projectId?: string }): Promise<MemoryNote> { return this.json("POST", "/memory", body); }
  async deleteMemory(id: string): Promise<void> { await this.request("DELETE", `/memory/${encodeURIComponent(id)}`); }
  searchSettings(): Promise<SearchSettings> { return this.json("GET", "/research/search"); }
  setSearchSettings(body: { backend: string; searxngUrl?: string; apiKey?: string }): Promise<SearchSettings> { return this.json("PUT", "/research/search", body); }
  startResearch(body: { question: string; providerId: string; model: string; collection?: string }): Promise<TaskView> { return this.json("POST", "/research", body); }

  /** Subscribe to live engine events. Reconnects with backoff until the returned function is called. */
  subscribe(handlers: {
    onEvent: (e: EngineEvent) => void;
    onOpen?: () => void;
    onClose?: () => void;
  }): () => void {
    const wsBase = this.baseUrl.replace(/^http/, "ws") + "/v1/events";
    const wsUrl = this.token ? `${wsBase}?token=${encodeURIComponent(this.token)}` : wsBase;
    let socket: WebSocket | null = null;
    let stopped = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      if (stopped) return;
      socket = new WebSocket(wsUrl);
      socket.onopen = () => {
        attempt = 0;
        handlers.onOpen?.();
      };
      socket.onmessage = (m) => {
        try {
          handlers.onEvent(JSON.parse(String(m.data)) as EngineEvent);
        } catch {
          /* ignore malformed frame */
        }
      };
      socket.onclose = () => {
        handlers.onClose?.();
        if (stopped) return;
        const delay = Math.min(10_000, 500 * 2 ** attempt++);
        timer = setTimeout(connect, delay);
      };
      socket.onerror = () => socket?.close();
    };

    connect();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      socket?.close();
    };
  }
}

async function toError(res: Response, path: string): Promise<CoreError> {
  try {
    const j = (await res.json()) as {
      error?: { code?: string; message?: string; retryable?: boolean; retryAfterSeconds?: number | null };
    };
    if (j.error?.message) {
      return new CoreError(j.error.code ?? "error", j.error.message, j.error.retryable ?? false, j.error.retryAfterSeconds);
    }
  } catch {
    /* fall through */
  }
  if (res.status === 401) return new CoreError("engine_auth", "The engine rejected this session. Restart Shift.");
  return new CoreError("http", `Core returned HTTP ${res.status} for ${path}`);
}
