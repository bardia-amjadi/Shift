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
  await page.getByText("Ready", { exact: true }).waitFor();

  // 1. First run: one clear next step.
  await page.getByRole("button", { name: "Connect a model" }).waitFor();
  await shot("01-welcome-setup");

  // 2. Settings → Models: add a provider (here the scripted demo server).
  await page.getByRole("button", { name: "Connect a model" }).click();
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
  await page.getByText(/Heard: “Hello, what can you do\?”/).waitFor({ timeout: 30000 });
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

  console.log("All screenshots saved to", OUT);
} catch (err) {
  console.error("Screenshot run failed:", err);
  await page.screenshot({ path: join(OUT, "error.png") }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
  modelServer.close();
}
