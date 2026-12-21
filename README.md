# Shift

An extensible, cross-platform AI operating environment: chat with multiple providers, research, build software, and watch the work presented live.

Two independent parts:

| Part | Path | Stack |
|---|---|---|
| **Shift Core Engine** | `core/` | .NET 8 / C#, loopback HTTP + WebSocket, public API `v1` |
| **Shift AI App** | `app/` | Tauri 2, React, TypeScript |

The app talks to the engine only through the documented API ([docs/api-v1.md](docs/api-v1.md)); the engine never depends on the app. Design decisions are in [docs/architecture.md](docs/architecture.md).

## Status: Milestone 4 (Knowledge and research)

Added in Milestone 4: knowledge collections (PDF, DOCX, HTML, Markdown, text, code, URLs, folders, Git repositories), keyword + embedding search with source references, persistent memory, chat answers with numbered references, and a research workflow (search, read, cross-check, cite). See [docs/api-v1.md](docs/api-v1.md).

Added in Milestone 3: projects and tasks; an agent that reads/writes/edits/searches files and runs commands in a project folder; live plan; approval prompts for commands and deletions; pause, resume, cancel and mid-task instructions; tasks saved after each step and resumable after a restart; operation log. See [docs/api-v1.md](docs/api-v1.md).

Added in Milestone 2: provider adapters for Anthropic, OpenAI, Google Gemini, Ollama, OpenRouter and custom OpenAI-compatible servers; encrypted API-key storage; model discovery; streaming chat with stop; Local/Online indicator; per-launch session token between app and engine. See [docs/api-v1.md](docs/api-v1.md).

From Milestone 1: engine process with versioned `/v1/health`, `/v1/version` and a live `/v1/events` WebSocket (real heartbeat events); origin-restricted local access; desktop app that bundles and launches the engine, shows connection state, engine version and the live event stream; CI that builds, tests and packages Windows and Linux installers; tag-triggered release workflow.

**Not implemented yet** (later milestones): memory and conversation persistence, Git/GitHub tools, research, presentation, voice, plugins, automatic model routing. The app says so on screen rather than faking them.

## Screenshots

Every CI run uploads a `screenshots` artifact (see `.github/workflows/ci.yml`, job *Screenshots*): the real app against the real engine, with a scripted fake model so no API key is needed. To regenerate locally: start the engine, `npm run build && npx vite preview --port 4173` in `app/`, then `cd e2e && npm ci && node screenshots.mjs`. Each milestone adds the screens it introduces to `e2e/screenshots.mjs`.

## Build

Everything is designed to be built by GitHub Actions (`.github/workflows/ci.yml`): push to a branch or open a PR, then download the `shift-windows` / `shift-linux` artifacts from the run. Push a tag like `v0.1.0` to create a draft release (`release.yml`).

## Local development (optional)

```bash
# terminal 1: engine
dotnet run --project core/src/Shift.Core.Host        # http://127.0.0.1:47821

# terminal 2: app (add the same SHIFT_CORE_TOKEN to both terminals to test authentication) (use the already-running engine instead of the bundled one)
cd app && npm install
SHIFT_CORE_EXTERNAL=1 npm run tauri -- dev           # first run needs: npm run core:build (creates the sidecar Tauri expects)
```

Tests: `dotnet test core/tests/Shift.Core.Tests` and `cd app && npm test`.

## License

MIT


**Milestone 4.5:** the app is a single chat; everything else (projects, library, memory, research, approvals) runs behind it. Settings are behind the gear. Screenshots are produced in light and dark (`e2e/screenshots.mjs`, CI artifact `screenshots`).


**Milestone 5 (rich output and voice):** charts, diagrams, sandboxed interactive pages and workspace images appear in the chat; a microphone button starts a spoken conversation. The terminal, build/run and Git milestone moves to Milestone 6.

**Milestone 7 (presentations):** when you ask for slides or a briefing, Shift shows a deck in the chat (charts, diagrams, tables, code, project screenshots). Present full screen, narrate it aloud, ask about the current slide, and save it as HTML or PDF into the project's `exports` folder. A Live view shows the plan, files, results and problems of work in progress.

**Milestone 8 (sandbox, checks, delivery):** optional Docker sandbox for commands and installs (Settings → Sandbox), a project check the assistant must run before editing an existing project, and file delivery: ask for a project and get a zip in the chat. Real Docker behavior is not yet verified on a real machine.

**Milestone 9 (model team):** for big tasks Shift can use several of your models: a planner suggests an approach first, a reviewer checks the finished work and sends real problems back, and a backup model takes over if your main provider fails. You choose the models in Settings → Model team; advisors only read and write text. Not yet tried with real models.

**Milestone 10 (installer, small local model):** a Windows setup `.exe` styled like the app (built by GitHub Actions on a version tag; it is not code-signed yet), and Settings → Local model, which downloads a small free model through Ollama. Small models check the web before answering questions about the world (Wikipedia needs no key). Not yet tried with a real download or a real build.

**Milestone 6 (build, run, publish):** a Terminal panel and background processes, a git chip, page screenshots through your installed browser, and approval-gated commit, push, repository and pull-request tools (Settings → GitHub). The terminal is not a full PTY.

**Milestone 5.1:** speech through your model provider (works on Linux), chosen in Settings → Voice, with built-in test buttons.

- **Milestone 11 (v0.11.0):** React setup wizard on first launch (local path installs Ollama on Windows with consent, cloud path connects Claude/GPT/Gemini/OpenRouter/custom servers), plus guides for every local model and connection method in Settings → Setup guides.

- **Milestone 12 (v0.12.0):** Company / Personal / Customize setup plans that choose models, a reviewer and an ordered chain of backups for you; Groq, Mistral, DeepSeek, xAI and Cerebras presets; qwen3 local models; one-click web search; a Guide in every Settings section.

## What is new in 0.13.0
Four plans (Company, Personal, Offline, Custom) with a setup wizard that also runs right after install; VPN and region warnings; chess in the chat; richer markdown and code blocks; a fuller welcome screen; Tavily search; a Windows installer edition with Ollama inside (built by the `windows-with-ollama` job in the Release workflow).
