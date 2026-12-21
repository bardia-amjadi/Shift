// A short "Guide" at the top of every Settings section: what it is, how to set it up, what can go wrong.
export interface SectionGuide { title: string; steps: string[]; tips: string[] }

export const SECTION_GUIDES: Record<string, SectionGuide> = {
  models: {
    title: "Connecting models",
    steps: [
      "A provider is a company or program that supplies models (Claude, GPT, Gemini, Groq, Ollama…).",
      "Pick its type in Add provider, paste its API key, and press Add provider, then Test. A green message with a model count means it works.",
      "For the easy way, use Setup guides → Run the setup wizard: it picks models and backups for you.",
    ],
    tips: ["Keys are stored encrypted on this computer and never shown again. To change one, use Replace API key.", "If Test says the key was rejected, copy it again from the provider's page with no spaces; keys from a chat subscription do not work, you need an API key.", "Many services work with the OpenAI-compatible type and their address (see Setup guides)."],
  },
  local: {
    title: "Local models",
    steps: [
      "Local models run on this computer through Ollama, so they are free and private and work offline.",
      "If Ollama is not installed, the setup wizard can install it on Windows. On Linux, copy the command shown there.",
      "Press Download next to a model. Start with the recommended one; larger ones answer better but need more memory.",
      "Pick the model from the model list in the chat.",
    ],
    tips: ["Not sure how much memory you have? On Windows press Ctrl+Shift+Esc and open Performance. Leave about 2 GB free for the system.", "Small models are fast but sometimes wrong about facts, so keep Search the web first switched on.", "If it says Ollama is not running, open Ollama from the Start menu or press Start Ollama in the wizard."],
  },
  guides: {
    title: "Using these guides",
    steps: ["Open a model or a provider to see what it is good for, what it costs and how to get a key.", "Run the setup wizard any time to set up Company, Personal or your own plan again."],
    tips: ["Prices, free limits and model names change often. Treat figures here as approximate and check the provider's page."],
  },
  team: {
    title: "Planner, reviewer and backups",
    steps: [
      "The model you choose in the chat does the work and uses the tools.",
      "The planner suggests an approach for a big request first. The reviewer checks the finished work and sends real problems back once.",
      "Backups take over, in order, when your main provider is down, out of credit or rate-limited. Setup plans fill all of this in for you.",
      "Press Save team after any change.",
    ],
    tips: ["Using a model from a different company as reviewer catches more mistakes.", "Advisors receive your request and the changed files. For private projects, use a local model here.", "Free plans have daily limits. That is exactly when a backup is useful."],
  },
  library: {
    title: "Library and memory",
    steps: [
      "Create a collection, then add files, web pages or repositories to it.",
      "Shift reads and indexes them, and cites them when you ask about them in the chat.",
      "Memory holds short notes that the assistant sees in every session. Delete any you do not want.",
    ],
    tips: ["Meaning-based search needs an embedding model from one of your OpenAI-compatible providers; without one, Shift searches by keywords.", "Everything stays on this computer, apart from the text sent to a model when you ask a question."],
  },
  search: {
    title: "Setting up web search",
    steps: [
      "Easiest: press Use Wikipedia. It is free, needs no key and no account, and works at once. It is good for facts, not for news or prices.",
      "Built for AI: Tavily. Create a free account at tavily.com, copy the API key, choose Tavily here and paste it. It has a small free monthly allowance, then costs money.",
      "Better quality: Brave Search. Create an account at brave.com/search/api, add a card (it includes about $5 of credit a month, roughly 1,000 searches), create an API key, choose Brave here and paste it.",
      "Private and free if you host it: SearXNG. Run it with Docker: docker run -d -p 8080:8080 searxng/searxng. In its settings.yml, add json under search → formats, restart it, then choose SearXNG and enter http://127.0.0.1:8080.",
    ],
    tips: ["Free search plans change; Brave no longer has a fully free plan.", "Small local models rely on search: Shift checks the web before they answer about the world."],
  },
  sandbox: {
    title: "Docker sandbox",
    steps: [
      "The sandbox runs commands and package installs in a Docker container that only sees the project folder.",
      "Install Docker Desktop (Windows) or Docker Engine (Linux) from docker.com, start it, then come back and press the refresh in this section.",
      "Switch Run commands in the Docker sandbox on.",
      "Switch network access on only if the project needs to install packages or serve a page.",
    ],
    tips: ["The first command downloads the image, which can take a few minutes.", "The project folder is writable, so review changes as usual."],
  },
  github: {
    title: "Connecting GitHub",
    steps: [
      "On github.com open Settings → Developer settings → Personal access tokens and create a token.",
      "Give it only the repositories and permissions you need (contents and pull requests are enough for pushing and opening pull requests).",
      "Paste it here. Shift asks you before every push or pull request.",
    ],
    tips: ["The token is stored encrypted and never sent to a model.", "Set an expiry date on the token and renew it when it ends."],
  },
  voice: {
    title: "Voice",
    steps: [
      "Tap the microphone in the chat to talk. Allow the microphone if your system asks.",
      "The built-in voice works with no setup in many windows. For better quality, choose a provider here (an OpenAI or OpenAI-compatible provider with speech).",
      "Press Test listening and say a sentence to check the microphone.",
    ],
    tips: ["Use headphones for hands-free talking; there is no echo cancellation.", "If the microphone gives no audio, check the system's privacy settings for microphone access."],
  },
  appearance: {
    title: "Appearance",
    steps: ["Choose Light, Dark or Match system.", "Adjust accent colour, text size and corners under Design. Reset brings back the defaults."],
    tips: ["Changes apply at once and are kept on this computer."],
  },
  engine: {
    title: "The engine",
    steps: ["The engine is the background program that does the work. It listens only on this computer and requires a private token.", "If the chat says the engine is not running, restart Shift. This page shows its version and recent events."],
    tips: ["If a problem keeps happening, the recent events list is what to include in a bug report."],
  },
};
