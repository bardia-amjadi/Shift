# Shift Core Engine API — v1

Base URL: `http://127.0.0.1:47821` (override with `--port <n>` or `SHIFT_CORE_PORT`). Loopback only.
All routes are under `/v1`. Breaking changes require a new prefix (`/v2`); `/v1` additions must be backward compatible.

## Access control

Requests carrying an `Origin` header are accepted only from the desktop app (`tauri://localhost`, `http(s)://tauri.localhost`) or local dev servers (`localhost`, `127.0.0.1`). Anything else gets `403`, including WebSocket handshakes. Requests without `Origin` (SDKs, editor plugins, curl) pass the origin check.

**Session token.** When the engine is started with `SHIFT_CORE_TOKEN` set (the desktop app does this with a fresh random token per launch), every request must send `Authorization: Bearer <token>`; the WebSocket may use `?token=<token>` instead. Missing or wrong token → `401`. Without the variable (manual development) auth is off and the engine logs that. External editors that start their own engine should do the same.

## Endpoints

### `GET /v1/health`
```json
{ "status": "ok", "startedAt": "2026-12-16T09:00:00Z", "uptimeSeconds": 42 }
```

### `GET /v1/version`
```json
{ "name": "shift-core", "version": "0.1.0", "apiVersion": "v1", "os": "…", "architecture": "X64" }
```

### `GET /v1/events` (WebSocket)
Server-to-client stream of JSON text frames:
```json
{ "type": "engine.heartbeat", "timestamp": "2026-12-16T09:00:05Z", "data": { "uptimeSeconds": 5 } }
```
| type | when | data |
|---|---|---|
| `engine.hello` | once, right after connect | `{ version, apiVersion }` |
| `engine.heartbeat` | every 5 s | `{ uptimeSeconds }` |

Per-client buffer is bounded (256); if a client falls behind, oldest events are dropped rather than blocking the engine. Event types are namespaced (`engine.*`, later `task.*`, `build.*`, `presentation.*`) and new types may be added within `v1`; clients must ignore unknown types.

## Providers (Milestone 2)

API keys are write-only: no endpoint ever returns one. Provider ids match `^[a-z0-9][a-z0-9-]{0,39}$`. `kind` is one of `anthropic`, `openAI`, `gemini`, `ollama`, `openRouter`, `openAICompatible`.

| Method & path | Purpose |
|---|---|
| `GET /v1/provider-kinds` | Catalog: label, default base URL, whether a key is required |
| `GET /v1/providers` | `{ secretStorage: {description, osBacked}, providers: [{id, kind, displayName, baseUrl, enabled, hasKey, isLocal}] }` |
| `PUT /v1/providers/{id}` | Create/update. Body `{kind, displayName?, baseUrl?, enabled?}`. Remote `http://` and URLs with credentials are rejected |
| `DELETE /v1/providers/{id}` | Remove provider and its key |
| `PUT /v1/providers/{id}/key` | Body `{apiKey}`. `DELETE` clears it |
| `GET /v1/providers/{id}/models` | `{ models: [{id, displayName, contextWindow, supportsVision, supportsTools}] }`. Capability fields are `null` when the provider does not report them |
| `POST /v1/providers/{id}/test` | Always 200: `{ok:true, modelCount}` or `{ok:false, error}` |

`isLocal` is true when the base URL is loopback / private network, so clients can show “Local” vs “Online”. Shift never falls back from one provider to another on its own.

### `POST /v1/chat/stream`
Body: `{ providerId, model, messages: [{role: "system"|"user"|"assistant", content}], temperature?, maxTokens? }`.

Response is `text/event-stream`; each event is `data: <json>`:
```
{"type":"delta","text":"Hel"}
{"type":"done","finishReason":"stop","usage":{"inputTokens":5,"outputTokens":2}}
{"type":"error","code":"rate_limited","message":"…","retryable":true}   // mid-stream failure
```
Closing the HTTP connection cancels the upstream request. Failures that happen before the first token return a normal HTTP error instead of a stream.

### Errors
`{ "error": { "code", "message", "retryable", "retryAfterSeconds" } }`
`400 invalid` · `404 provider_not_found` · `502` for upstream problems with code `key_missing`, `auth`, `rate_limited`, `unavailable`, `timeout`, `upstream_not_found`, `bad_request`, `blocked`, `upstream_error`, `invalid_response`.

## Projects, tasks and the agent (Milestone 3)

A **project** is a folder the agent may work in. A **task** is one goal the agent works on: it calls the model, runs tools, and repeats until the model stops asking for tools. Tools: `list_directory`, `read_file`, `write_file`, `edit_file`, `delete_path`, `search_files`, `run_command`, `update_plan` (`GET /v1/tools`).

| Method & path | Purpose |
|---|---|
| `GET /v1/projects` · `POST /v1/projects` `{name, path?}` · `DELETE /v1/projects/{id}` | Without `path` Shift creates a folder under its data directory. System roots, the home folder and Shift's own data folder are refused. Removing never deletes files |
| `POST /v1/projects/{id}/tasks` `{goal, providerId, model}` | Starts a task and returns its view |
| `GET /v1/tasks?projectId=` · `GET /v1/tasks/{id}` | Task view: `status`, `steps`, `plan`, `fileChanges`, `pendingApproval`, token totals |
| `POST /v1/tasks/{id}/message` `{text}` | Extra instruction. A running task reads it before its next model call; a finished/cancelled/failed task continues from it |
| `POST /v1/tasks/{id}/pause` · `/resume` · `/cancel` | Pause takes effect at the next step boundary (`pauseRequested`). Resume also restarts `interrupted`/`failed` tasks |
| `POST /v1/tasks/{id}/approvals/{approvalId}` `{decision}` | `approve`, `approveForTask` (normal-risk commands only) or `deny` |

Status: `running`, `paused`, `waitingApproval`, `completed`, `failed`, `cancelled`, `interrupted` (the engine stopped while the task was active; resume continues from the saved transcript).

Events on `/v1/events`: `task.created`, `task.changed {taskId, status}`, `task.delta {taskId, stepId, text}` (assistant text as it streams), `approval.requested {taskId, approvalId}`. Fetch `GET /v1/tasks/{id}` for the full state after `task.changed`.

Errors from these routes use the same envelope; extra codes `not_found` (404), `conflict` (409), `invalid` (400).

### Permissions
- Reads, listing, search, `write_file`, `edit_file` and `update_plan` inside the project run without asking. Writing inside `.git` is refused.
- `delete_path` and `run_command` need approval, except a short list of read-only commands (`git status/diff/log/show`, `ls`, `dir`, `pwd`, `<tool> --version`) with no shell operators and no paths leaving the project.
- Commands matching dangerous patterns (recursive delete, `sudo`, package-manager installs, `curl | sh`, `git push`, registry/service changes …) are **high risk**: always asked, never covered by "approve for this task".
- Paths are resolved against the project root; `..`, absolute paths elsewhere and symbolic links/junctions are refused.
- Commands run in the project folder with `SHIFT_*` and secret-looking environment variables (`*TOKEN*`, `*SECRET*`, `*PASSWORD*`, `*API_KEY*` …) removed, with a timeout (default 120 s, max 900 s), output cap and process-tree kill on cancel. This is **not** a sandbox: an approved command has the user's full rights.
- Every tool run is recorded in `operations.log` (JSON lines, secrets redacted) in the data directory.

## Knowledge, memory and research (Milestone 4)

A **collection** holds **sources** (uploaded files, web pages, files/folders on this computer, Git repositories, pasted text). Sources are split into passages, indexed with BM25 keyword search and, if the collection has an embedding model, embeddings (hybrid search).

| Method & path | Purpose |
|---|---|
| `GET/POST /v1/knowledge/collections` · `PATCH/DELETE /v1/knowledge/collections/{id}` | `POST` body: `{name, description?, embeddingProviderId?, embeddingModel?}`. The provider must be OpenAI, Ollama or OpenAI-compatible |
| `POST /v1/knowledge/collections/{id}/embed` | Compute embeddings for sources that lack vectors from the current model |
| `GET /v1/knowledge/collections/{id}/sources` | List sources with kind, URI, retrieval time, passage count, reliability hint |
| `POST /v1/knowledge/collections/{id}/sources` | `{kind:"url"\|"repo", url}`, `{kind:"path", path}` or `{kind:"text", title, text}` |
| `POST /v1/knowledge/collections/{id}/sources/file?name=` | Raw file bytes in the body (max 25 MB): PDF, DOCX, HTML, Markdown, text, source code |
| `POST /v1/knowledge/sources/{id}/refresh` · `DELETE /v1/knowledge/sources/{id}` | Re-read (unchanged content is detected by hash) / remove |
| `GET /v1/knowledge/search?q=&collectionId=&limit=` | `{mode, hits[], warning?}`; each hit has source title/URI, location, heading, excerpt, score (0-1, relative to the best hit), retrieval time, reliability |
| `GET/POST /v1/memory` · `DELETE /v1/memory/{id}` | Notes the agent sees in every task. `status`: `stated` (you), `cited` (agent, with real sources), `unverified` (agent, no usable source) |
| `GET/PUT /v1/research/search` · `DELETE /v1/research/search/key` | Web search backend: `brave` (API key, write-only) or `searxng` (your server) |
| `POST /v1/research` `{question, providerId, model, collection?}` | Starts a **research task** (a normal task with `kind: "research"`) in a built-in "Research" project |

`POST /v1/chat/stream` accepts `knowledge: {collectionIds?, topK?}`. The first SSE event is then `{type:"references", mode, references:[{n, hit}]}` and the model is told to cite `[n]`.

Events: `knowledge.changed {collectionId}`, `memory.changed {scope, projectId}`.
Errors add the codes `not_found`, `conflict`, `unsupported`, `no_text`, `too_large` (413), `blocked` (403), `fetch_failed`/`search_failed`/`embedding_failed` (502), `search_unconfigured`.

### What the engine will and will not fetch
- Only `http(s)` addresses without credentials. Connections to loopback, private, link-local, carrier-grade NAT and multicast addresses are refused **at connect time** (redirects and DNS rebinding included). `SHIFT_ALLOW_PRIVATE_FETCH=1` lifts this for local testing (the CI screenshot job uses it).
- Git repositories: `https://` only, public hosts only, shallow clone, symlinks off. Needs `git` on PATH.
- Files named like credentials (`.env*`, `*.pem`, `*.key`, `id_rsa*`, anything with "secret"/"credential" in the name) are never indexed, because indexed text is later sent to AI models.
- Agent tools: `web_fetch` / `add_to_knowledge` with a URL run without asking only for URLs you wrote or a search returned (exact match); any other URL asks for approval. Research tasks cannot run commands or delete files.

## Conversations (Milestone 4.5)

The app shows one chat. A conversation is an `assistant`-kind task (all tools: files, commands with approval, web, knowledge, memory) inside an automatically created project.

- `GET /v1/conversations` → `{conversations:[{id,title,status,updatedAt,createdAt}]}` (assistant tasks only).
- `POST /v1/conversations {text, providerId, model}` → task view. Creates the project (named from the first line of `text`, skipping an `[Attached…]` line) and starts the task.
- `DELETE /v1/conversations/{id}` → cancels the run if active, removes the task, and removes its project if empty. Files the task created are kept.
- `POST /v1/library/files?name=<file>` (raw body) → adds the file to the automatic "Library" collection, replacing a same-name upload.
- Later messages use `POST /v1/tasks/{id}/message`; approvals are unchanged.
- `remember` accepts `user_stated: true`; such notes are stored with status `stated`, otherwise `unverified`/`cited`.
- Task `kind` is one of `engineering`, `research`, `assistant`.

### Task images (Milestone 5)

`GET /v1/tasks/{id}/image?path=<relative path>` returns a PNG, JPEG, GIF or WebP from the task's project folder so the chat can show screenshots the assistant produced. Paths are confined to the project (no `..`, no symbolic links), SVG is refused, files over 8 MB return 413, other paths 403/404.

### Speech through a provider (Milestone 5.1)

- `POST /v1/audio/transcriptions?providerId=&model=&language=` — raw audio body (`Content-Type: audio/webm`, `audio/ogg`, `audio/wav`, `audio/mp4`, `audio/mpeg`), max 25 MB → `{ "text": "…" }`. Forwarded as multipart to the provider's `/audio/transcriptions`.
- `POST /v1/audio/speech` `{ providerId, model, voice, input }` (input ≤ 4000 characters) → audio bytes (`audio/mpeg` from OpenAI). Forwarded to the provider's `/audio/speech`.
- Supported provider kinds: `openAI` and `openAICompatible`. Others answer `invalid` ("cannot be used for speech"). The key never leaves the engine; provider errors are mapped (`auth`, `rate_limited`, …) with the key redacted.

## Terminal, Git and GitHub (Milestone 6)

Processes run in the project folder with a scrubbed environment (no `SHIFT_*` or secret-looking variables). They are started without a TTY: output is captured (last 200 000 characters kept), input is sent a line at a time, full-screen programs do not work. At most 6 run at once per project.

| Method and path | Purpose |
| --- | --- |
| `POST /projects/{id}/processes` `{command}` | Start a command as the user (no approval step; the user typed it). Returns `ProcessInfo`. |
| `GET /projects/{id}/processes` | List processes (user and assistant started). |
| `GET /processes/{pid}/output?since=N` | `{info, output:{text,next,truncated}}`; pass `next` as `since` to read on. |
| `POST /processes/{pid}/input` `{text}` | Write one line to stdin. |
| `DELETE /processes/{pid}` | Stop the process tree. |
| `GET /projects/{id}/git` | `{available,isRepo,branch,upstream,ahead,behind,changed[],truncated}`. |
| `GET /integrations/github` | `{connected, login}`. Verifies the saved token with GitHub. |
| `PUT /integrations/github/token` `{token}` | Save a personal access token (write-only; never returned). |
| `DELETE /integrations/github/token` | Forget the token. |

Agent tools added: `start_process`, `process_output`, `stop_process`, `list_processes`, `screenshot_page`, `git_commit`, `git_push`, `github_create_repo`, `github_create_pull_request`. Everything except reading output, listing and localhost screenshots asks for approval. Screenshots are saved to `.shift/screenshots/` in the project and shown through `GET /tasks/{id}/image`.

## Presentations (Milestone 7)

| Method and path | Purpose |
| --- | --- |
| `POST /tasks/{id}/exports?name=&format=html\|pdf` | Body: the HTML text (≤ 8 MB). Saves it, or a PDF printed from it, to `<project>/exports/<name>-<timestamp>.<ext>`. Returns `{path, format, bytes}`. |

Errors: `invalid` (400; for example a PDF request whose HTML contains scripts, frames or links), `too_large` (413), `unavailable` (no Edge/Chrome/Chromium for PDF, or the browser failed or timed out).

The assistant writes decks as a fenced `deck` block of JSON (see `AssistantPrompt`): up to 40 slides; each slide has a title and optionally subtitle, bullets (≤ 12), text, notes, and at most one of chart, diagram (Mermaid), image (project-relative path), code or table.

## Sandbox, project check and file delivery (Milestone 8)

- `GET /v1/integrations/sandbox` → `{settings:{enabled,network,image}, dockerAvailable, version, error, defaultImage}`; `PUT /v1/integrations/sandbox` body `{enabled?, network?, image?}`.
- `POST /v1/projects/{id}/check` runs the project check and returns the report; `GET /v1/projects/{id}/check` → `{report, canCheck}`. Event `check.completed`.
- `GET /v1/tasks/{id}/file/info?path=` → `{path,name,size}`; `GET /v1/tasks/{id}/file?path=` downloads (confined to the project; see ADR 53).
- New agent tools: `check_project`, `bundle_project`, `deliver_file`; `start_process` accepts `ports`.

## Model team (Milestone 9)

- `GET /v1/models/team` → `{enabled, planner, reviewer, fallback, when}` where each role is `null` or `{providerId, model}` and `when` is `"complex"` or `"always"`.
- `PUT /v1/models/team` with the same shape. Providers must exist, be enabled and have a key (or be local). Errors use the usual `invalid` code.
- Tasks gain steps with `kind: "team"`: `tool` is `planner`, `reviewer` or `fallback`; `result` is the provider and model label; for the reviewer `status` is `approved` or `issues`.

## Local models and search (Milestone 10)

- `GET /v1/local-models` → `{status:{ollamaRunning, ollamaVersion, ollamaUrl, installed[], pulls[], catalog[], settings:{searchFirst, models[]}}, searchConfigured}`.
- `POST /v1/local-models/pulls` `{model}` → 202 with a pull state; progress is read from `GET /v1/local-models`. `DELETE /v1/local-models/pulls/{model}` cancels. `PUT /v1/local-models/settings` `{searchFirst}`.
- `PUT /v1/research/search` accepts `backend: "wikipedia"` (no key).

## Ollama setup (Milestone 11)

- `GET /v1/local-models/ollama` → `{platform, canAutoInstall, manualCommand, downloadUrl, installed, running, install:{phase, downloaded, total, error, notice}}`. `phase` is idle, downloading, verifying, installing, starting, done, failed or cancelled.
- `POST /v1/local-models/ollama/install` → 202 (Windows only; 400 `unsupported` elsewhere, 409 if already running). `DELETE …/install` cancels. `POST /v1/local-models/ollama/start` starts an installed Ollama.

## Backup chain (Milestone 12)

`GET/PUT /v1/models/team` accept an optional `moreBackups: [{providerId, model}]` (at most 5) after `fallback`. Backups are tried in that order.

## GET /v1/system
Returns `{ramGb, cpus, os, arch, gpu, gpuMemoryGb, sharedMemory, tier}` where `tier` is `light`, `mid` or `full`. Only NVIDIA cards are detected.

## Web search backend `tavily`
`PUT /v1/research/search` accepts `backend: "tavily"`; the key is stored under `search.tavily` (write-only).
