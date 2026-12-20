// Drives the real app against a real engine and saves screenshots.
// The only scripted part is the model (fake-model.mjs); everything else is the real product.
//   APP_URL   default http://localhost:4173
//   OUT_DIR   default ./screenshots
//   CHROME_PATH  optional path to a Chrome/Chromium binary (otherwise the installed "chrome" channel is used)
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { startFakeModel } from "./fake-model.mjs";

const APP = process.env.APP_URL ?? "http://localhost:4173";
const OUT = resolve(process.env.OUT_DIR ?? "screenshots");
const MODEL_PORT = 47900;
mkdirSync(OUT, { recursive: true });

const modelServer = await startFakeModel(MODEL_PORT);
const browser = await chromium.launch({
  headless: true,
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }),
});
const context = await browser.newContext({ permissions: ["microphone"], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: "light" });
// Stand-ins for the platform speech engines so the voice flow can be shown without a microphone or speakers.
await context.addInitScript(() => {
  window.__speakMs = 2500;
  class FakeRec {
    start() {
      this.live = true; window.__rec = this;
      setTimeout(() => this.live && this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "Hello, what can you do" }], { isFinal: false })] }), 150);
    }
    finish() { if (!this.live) return; this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "Hello, what can you do?" }], { isFinal: true })] }); this.live = false; this.onend?.(); }
    abort() { this.live = false; } stop() { this.live = false; }
  }
  window.SpeechRecognition = FakeRec;
  const fakeSynth = { speaking: false, pending: false, _t: [], getVoices: () => [], addEventListener() {}, removeEventListener() {},
    speak(u) { this.speaking = true; setTimeout(() => u.onstart?.(), 50); const t = setTimeout(() => { this.speaking = false; u.onend?.(); }, window.__speakMs); this._t.push(t); },
    cancel() { this._t.forEach(clearTimeout); this._t = []; this.speaking = false; } };
  Object.defineProperty(window, "speechSynthesis", { value: fakeSynth, configurable: true });
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
});
const page = await context.newPage();
page.setDefaultTimeout(30_000);

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "fixtures", "guide.md");

// Every screen is saved twice, in the light and the dark theme: NAME-light.png and NAME-dark.png.
const shot = async (name) => {
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(300); // let animations settle
    await page.screenshot({ path: join(OUT, `${name}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
  console.log("saved", name);
};
const send = async (text) => {
  await page.getByLabel("Message", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
};
const newChat = async () => {
  await page.getByRole("button", { name: "New chat" }).click();
  await page.locator('select[aria-label="Model"] option[value="demo-model"]').waitFor({ state: "attached" });
};
const openSettings = async (section) => {
  await page.getByRole("button", { name: "Settings" }).click();
  if (section) await page.getByRole("button", { name: section, exact: true }).click();
};
const closeSettings = () => page.getByRole("button", { name: /Back to chat/ }).click();

try {
  await page.goto(APP);
  // 1. First run: the full-screen setup wizard.
  await page.getByRole("heading", { name: "Let's get Shift ready" }).waitFor();
  await shot("01-welcome-setup");

  // 1b. Customize → local path: Ollama check (on a machine without Ollama this shows the install step or the command to run).
  await page.getByRole("button", { name: /^Customize/ }).click();
  await page.getByRole("button", { name: /Run a model on this computer/ }).click();
  await page.getByRole("heading", { name: "Install Ollama" }).waitFor();
  await page.getByRole("button", { name: "Back", exact: true }).waitFor();
  await shot("01b-setup-ollama");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "Back", exact: true }).click();

  // 1c. The Company plan: what it sets up and what it costs.
  await page.getByRole("button", { name: /^Company/ }).click();
  await page.getByRole("heading", { name: "Company plan" }).waitFor();
  await shot("01c-setup-plan-company");
  await page.getByRole("button", { name: "Back", exact: true }).click();

  // 1d. The Personal plan: first step, then the guide for its provider.
  await page.getByRole("button", { name: /^Personal/ }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByRole("heading", { name: "Main model" }).waitFor();
  await shot("01d-setup-plan-personal-step");
  await page.getByRole("button", { name: /Google Gemini/ }).click();
  await page.getByRole("heading", { name: "Connect Google Gemini" }).waitFor();
  await shot("01e-setup-connect-guide");

  // Skip: the app opens, with the guides one click away.
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.getByText("Ready", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Read the guides" }).click();
  await page.getByRole("button", { name: /Qwen 2.5 · 1.5B/ }).click();
  await page.getByRole("button", { name: /Anthropic \(Claude\)/ }).click();
  await shot("01f-setup-guides");

  // 2. Settings → Models: add a provider (here the scripted demo server).
  await page.getByRole("button", { name: "Models", exact: true }).click();
  await page.getByLabel("Type").selectOption({ label: "OpenAI-compatible endpoint" });
  await page.getByLabel("Name").fill("Demo model server");
  await page.getByLabel("Base URL").fill(`http://127.0.0.1:${MODEL_PORT}/v1`);
  await page.getByRole("button", { name: "Add provider" }).click();
  await page.getByText("Demo model server").first().waitFor();
  await page.getByRole("button", { name: "Test", exact: true }).click();
  await page.getByText(/models? available/).waitFor();
  await shot("02-settings-models");

  // 3. Settings → Web search, and the theme switch.
  await page.getByRole("button", { name: "Web search", exact: true }).click();
  await page.getByLabel("Search backend").selectOption("searxng");
  await page.getByLabel("SearXNG address").fill(`http://127.0.0.1:${MODEL_PORT}`);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("SearXNG", { exact: true }).waitFor();
  await shot("03-settings-search");
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await page.getByRole("radio", { name: "Dark" }).click();
  if ((await page.locator("html").getAttribute("data-theme")) !== "dark") throw new Error("Theme switch did not apply");
  await page.getByRole("radio", { name: "Match system" }).click();
  await closeSettings();

  // 4. Ready to chat.
  await page.locator('select[aria-label="Model"] option[value="demo-model"]').waitFor({ state: "attached" });
  await page.getByText("What can I help with?").waitFor();
  await shot("04-welcome");

  // 5. A simple question: just an answer.
  await send("Hello! What can you do?");
  await page.getByText(/scripted demo model/).waitFor();
  await shot("05-chat");

  // 6. Attach a file; the assistant reads it from the library by itself and cites it.
  await newChat();
  await page.locator('input[aria-label="Attach files"]').setInputFiles(FIXTURE);
  await page.getByText("guide.md").waitFor();
  await page.getByLabel("Message", { exact: true }).fill("What does the attached guide say about approvals?");
  await shot("06-attachment-ready");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText(/The attached guide says/).waitFor();
  await page.locator("details.activity > summary").first().click();
  await page.getByText("Searched your library").first().waitFor();
  await shot("07-attachment-answer");

  // 7. Building something: the assistant plans, writes, and asks before running a command.
  await newChat();
  await send("Create hello.py that prints a greeting, run it, and report what it printed.");
  await page.locator('[role="alertdialog"]').waitFor();
  await shot("08-approval");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByText(/I created hello.py and ran it/).waitFor();
  await page.locator("details.activity > summary").first().click();
  await shot("09-build-done");

  // 8. Research: searches the web, reads the page, saves it, and reports with sources and caveats.
  await newChat();
  await send("Research when Shift asks for approval, and what I can do about it.");
  await page.getByText(/Confidence and gaps/).waitFor({ timeout: 60000 });
  await shot("10-research");

  // 9. Library and memory live in settings, managed automatically; you can still inspect and delete.
  await openSettings("Library & memory");
  await page.getByRole("heading", { name: "Library" }).first().waitFor();
  await shot("11-settings-library");
  await page.getByRole("button", { name: /^Memory/ }).click();
  await page.getByText("cited", { exact: true }).first().waitFor();
  await shot("12-settings-memory");
  await page.getByRole("button", { name: "Engine", exact: true }).click();
  await page.getByText("Live events").waitFor();
  await shot("13-settings-engine");

  await page.getByRole("button", { name: "Voice", exact: true }).click();
  await page.getByText("Speech recognition is available.").waitFor();
  await shot("18-settings-voice");

  // Voice through the model provider: the engine proxies speech-to-text and text-to-speech to the (scripted) provider.
  await page.getByRole("radio", { name: /Through my model provider/ }).check();
  await page.getByRole("button", { name: "Test speaking" }).click();
  await page.getByText(/Speaking works: received/).waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Test listening" }).click();
  // Wait for whatever the page says when listening ends, so a failure shows its real reason instead of just a timeout.
  const listened = page.getByText(/Heard: “|Speech-to-text failed|The provider returned no text|The microphone gave no audio/).first();
  await listened.waitFor({ timeout: 30000 });
  const heard = await listened.textContent();
  if (!/Heard: “Hello, what can you do\?”/.test(heard ?? "")) throw new Error(`Test listening did not hear the scripted phrase. The page said: ${heard}`);
  await shot("19-settings-voice-provider");
  await page.getByRole("radio", { name: /This computer/ }).check();

  // 10. Visuals in the conversation: a diagram, a chart and a sandboxed interactive, drawn from the model's reply.
  await closeSettings();
  await newChat();
  await send("Show me how a request flows, with a chart and something interactive.");
  await page.locator("figure.chart svg").waitFor({ timeout: 60000 });
  await page.locator("figure.diagram svg").waitFor({ timeout: 60000 });
  const frame = page.frameLocator('iframe[title="Interactive visualization"]');
  await frame.locator("#r").waitFor();
  await frame.locator("#r").fill("45");
  await page.locator("figure.diagram").scrollIntoViewIfNeeded();
  await shot("14-visuals-diagram");
  await page.locator("figure.chart").scrollIntoViewIfNeeded();
  await page.locator("figure.chart rect").nth(3).hover();
  await shot("14-visuals-chart");
  await page.locator("figure.interactive").scrollIntoViewIfNeeded();
  await shot("15-visuals-interactive");
  // The sandbox must not reach the app: the frame has an opaque origin.
  const sandboxed = await page.locator("figure.interactive iframe").evaluate((f) => { try { return f.contentDocument === null; } catch { return true; } });
  if (!sandboxed) throw new Error("interactive iframe is not isolated from the app");

  // 11. Real-time voice: talk, hear the answer, listen again (speech engines are stand-ins here).
  await newChat();
  await page.getByRole("button", { name: "Voice conversation" }).click();
  await page.getByText(/“Hello, what can you do”/).waitFor();
  await shot("16-voice-listening");
  await page.evaluate(() => window.__rec.finish());
  await page.getByText("Speaking…").waitFor({ timeout: 30000 });
  await shot("17-voice-speaking");
  await page.locator(".voicebar.listening").waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: "End voice" }).click();

  // Scenes 12-16 (milestones 6 to 10) need scripted tool runs or outside programs (a served page, Chrome page capture, git, Docker, Ollama).
  // The scripted model in fake-model.mjs does not play those yet, so they run only against the preview stub (PREVIEW_STUB=1), not in CI.
  if (process.env.PREVIEW_STUB === "1") {
  // 12. Milestone 6: build, serve, screenshot, commit; the terminal drawer, git chip and GitHub settings.
  await newChat();
  await send("Build a landing page for a tide-table app, serve it and show me how it looks.");
  await page.locator(".msg.assistant img").waitFor({ timeout: 60000 });
  await page.locator(".chip.git").waitFor();
  await page.locator(".msg.assistant img").scrollIntoViewIfNeeded();
  await shot("20-page-screenshot");
  await page.getByRole("button", { name: "Terminal", exact: true }).click();
  await page.getByText("Serving HTTP on 0.0.0.0 port 3000").waitFor();
  await page.getByLabel("Command", { exact: true }).fill("npm test");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByText("Tests: 41 passed (41)").waitFor();
  await shot("21-terminal");
  await page.getByRole("button", { name: "Close terminal" }).click();
  await openSettings("GitHub");
  await page.getByLabel("Personal access token").fill("ghp_demoTokenNotRealDemoTokenNotReal");
  await shot("22-settings-github");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByText("Connected", { exact: true }).waitFor();
  await shot("23-settings-github-connected");
  await closeSettings();

  // 13. Milestone 7: a presentation in the chat, Present mode, export, asking about a slide, and the live view.
  await newChat();
  await send("Make a presentation about how approvals work.");
  await page.locator(".deck .slide").waitFor({ timeout: 60000 });
  await page.locator(".deck").scrollIntoViewIfNeeded();
  await shot("24-deck");
  await page.getByRole("tab", { name: /Go to slide 3/ }).click();
  await page.locator(".deck .chart-svg").waitFor();
  await shot("25-deck-chart");
  await page.getByRole("tab", { name: /Go to slide 4/ }).click();
  await page.locator(".deck .diagram svg").waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await page.locator(".deck.presenting").waitFor();
  await shot("26-deck-present");
  await page.keyboard.press("Escape");
  await page.locator(".deck:not(.presenting)").waitFor();
  await page.getByRole("button", { name: "Save as HTML" }).click();
  await page.getByText(/Saved to/).waitFor();
  await shot("27-deck-saved");
  await page.getByRole("button", { name: "Ask about this slide" }).click();
  const asked = await page.getByLabel("Message").inputValue();
  if (!asked.startsWith("About Slide 4 (The approval flow): ")) throw new Error("Ask did not prefill the composer: " + asked);

  await newChat();
  await send("Walk me through building a small API, step by step.");
  await page.getByRole("button", { name: "Live view" }).click();
  await page.locator(".liveview .live-plan").waitFor();
  await shot("28-live-view");

  // 14. Milestone 8: Docker sandbox settings, project check in the live view, and a file delivered as a download card.
  await openSettings("Sandbox");
  await page.getByText("Docker 27.0.1").waitFor();
  await page.getByLabel("Run commands in the Docker sandbox").click();
  await page.waitForFunction(() => [...document.querySelectorAll("label.check")].some((l) => l.textContent.includes("Run commands in the Docker sandbox") && l.querySelector("input").checked));
  await shot("29-settings-sandbox");
  await closeSettings();

  await newChat();
  await send("Create a React to-do app, check it, and give me the project as a zip.");
  await page.locator(".filecard").waitFor({ timeout: 60000 });
  await page.getByText("47 KB", { exact: false }).waitFor();
  await page.locator(".filecard").scrollIntoViewIfNeeded();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download", exact: true }).click()]);
  if (download.suggestedFilename() !== "todo-app-20261219-013000.zip") throw new Error("unexpected download name " + download.suggestedFilename());
  await page.getByRole("button", { name: "Download again" }).waitFor();
  await shot("30-file-delivered");
  await page.getByRole("button", { name: "Live view" }).click();
  await page.getByRole("button", { name: "Check now" }).click();
  await page.getByText("All 4 checks passed", { exact: false }).waitFor().catch(() => undefined);
  await page.locator(".live-steps").waitFor();
  await shot("31-project-check");

  // 15. Milestone 9: a model team (planner, reviewer) for complex tasks.
  await openSettings("Models");
  await page.getByLabel("Type").selectOption({ label: "Ollama (local)" });
  await page.getByLabel("Name").fill("Local Ollama");
  await page.getByRole("button", { name: "Add provider" }).click();
  await page.getByText("Local Ollama").first().waitFor();
  await page.getByRole("button", { name: "Model team", exact: true }).click();
  await page.getByLabel("Use my model team").click();
  await page.getByLabel("Planner provider").selectOption({ label: "Local Ollama" });
  await page.locator('select[aria-label="Planner model"]').waitFor();
  await page.getByLabel("Planner model").selectOption("llama3.1:70b");
  await page.getByLabel("Reviewer provider").selectOption({ label: "Local Ollama" });
  await page.locator('select[aria-label="Reviewer model"]').waitFor();
  await page.getByLabel("Reviewer model").selectOption("qwen2.5-coder:32b");
  await page.getByRole("button", { name: "Save team" }).click();
  await page.getByText("Saved.").waitFor();
  await shot("32-settings-model-team");
  await closeSettings();

  await newChat();
  await send("Build a notes service with validation and tests.");
  await page.locator(".team-card.reviewer.approved").waitFor({ timeout: 60000 });
  await page.locator(".team-card.planner").scrollIntoViewIfNeeded();
  await shot("33-model-team-in-chat");

  // 16. A small local model: download it with progress; Shift checks the web for small models.
  await openSettings("Local model");
  await page.getByText("Ollama 0.5.7").waitFor();
  await page.getByRole("button", { name: "Download", exact: true }).first().click();
  await page.getByRole("progressbar").waitFor();
  await page.waitForFunction(() => Number(document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow") ?? 0) >= 35);
  await shot("34-local-model-downloading");
  await page.getByText("Installed", { exact: true }).waitFor({ timeout: 20000 });
  await page.getByText("Ready. Pick it from the model list").waitFor();
  await shot("35-local-model-ready");
  // 17. Setup wizard, local path: install Ollama (simulated by the stub) then pick a model.
  await page.getByRole("button", { name: "Setup guides", exact: true }).click();
  await page.getByRole("button", { name: "Run the setup wizard" }).click();
  await page.getByRole("button", { name: /^Customize/ }).click();
  await page.getByRole("button", { name: /Run a model on this computer/ }).click();
  await page.getByRole("button", { name: "Install Ollama", exact: true }).waitFor();
  await shot("36-setup-install-consent");
  await page.getByLabel(/I agree to install Ollama/).check();
  await page.getByRole("button", { name: "Install Ollama", exact: true }).click();
  await page.getByRole("progressbar", { name: "Installing Ollama" }).waitFor();
  await shot("37-setup-installing-ollama");
  await page.getByText("Ollama is installed and running.").waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("heading", { name: "Pick a model" }).waitFor();
  await page.getByRole("button", { name: "Read the guide" }).first().click();
  await shot("38-setup-pick-model-guide");
  await page.getByRole("button", { name: "Skip for now" }).click();

  // 18. The Personal plan end to end against the stub: connect three free providers, get a team and backups.
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Setup guides", exact: true }).click();
  await page.getByRole("button", { name: "Run the setup wizard" }).click();
  await page.getByRole("button", { name: /^Personal/ }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  for (const [title, name] of [["Main model", /Google Gemini/], ["Second opinion", /Groq/], ["Extra backup", /OpenRouter/]]) {
    await page.getByRole("heading", { name: title }).waitFor();
    await page.getByRole("button", { name }).click();
    await page.getByLabel(/API key/).fill("test-key-not-real");
    await page.getByRole("button", { name: "Connect", exact: true }).click();
  }
  await page.getByRole("heading", { name: "Offline backup" }).waitFor();
  await shot("39-setup-personal-offline-step");
  await page.getByRole("button", { name: "Skip this step" }).click();
  await page.getByRole("heading", { name: "You're ready" }).waitFor();
  await shot("40-setup-personal-summary");
  await page.getByRole("button", { name: "Start chatting" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Model team", exact: true }).click();
  await page.getByText("More backups").waitFor();
  await page.getByRole("button", { name: /^Guide: / }).click();
  await shot("41-model-team-with-guide");
  await page.getByRole("button", { name: "Web search", exact: true }).click();
  await page.getByRole("button", { name: /^Guide: / }).click();
  await shot("42-web-search-guide");
  await closeSettings();

  // 19. No online model needed: a model on this computer as the chat model (for regions where Google and others are blocked).
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Setup guides", exact: true }).click();
  await page.getByRole("button", { name: "Run the setup wizard" }).click();
  await page.getByRole("button", { name: /^Personal/ }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByRole("heading", { name: "Main model" }).waitFor();
  await shot("43-setup-main-model-choices");
  await page.getByRole("button", { name: /A model on this computer/ }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("heading", { name: "Pick a model" }).waitFor();
  await page.getByRole("button", { name: "Use this" }).first().click();
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Skip this step" }).click();
  await page.getByRole("heading", { name: "You're ready" }).waitFor();
  await shot("44-setup-local-main-summary");
  await page.getByRole("button", { name: "Start chatting" }).click();

  }

  console.log("All screenshots saved to", OUT);
} catch (err) {
  console.error("Screenshot run failed:", err);
  await page.screenshot({ path: join(OUT, "error.png") }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
  modelServer.close();
}
