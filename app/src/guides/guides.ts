// Plain-language guides shown in the setup wizard and in Settings → Setup guides.
// Sizes, memory figures and prices change; everything numeric here is approximate and labelled that way in the UI.

export interface ModelGuide {
  name: string;           // must match the engine catalog name
  title: string;
  summary: string;
  goodFor: string[];
  notGoodFor: string[];
  size: string;           // download
  memory: string;         // RAM that runs it comfortably
  tools: "yes" | "no";    // can it use Shift's tools (agent work)
  license: string;
  tip: string;
}

export const MODEL_GUIDES: ModelGuide[] = [
  {
    name: "qwen3.5:4b", title: "Qwen 3.5 · 4B",
    summary: "A small modern model for everyday chat on a normal laptop. Runs without a graphics card.",
    goodFor: ["Everyday questions, writing and summaries", "A backup when online models are unavailable", "Short code snippets"],
    notGoodFor: ["Facts it has not seen (Shift searches the web for it)", "Long, multi-step projects"],
    size: "about 3 GB", memory: "8 GB of RAM", tools: "yes", license: "Apache 2.0",
    tip: "A tool-calling bug was reported for the Qwen 3.5 family in Ollama in early 2026. If it fails to use tools, update Ollama.",
  },
  {
    name: "qwen3.5:9b", title: "Qwen 3.5 · 9B",
    summary: "A stronger everyday model. A good main model for an offline setup on 16 GB of memory.",
    goodFor: ["Longer answers and better writing", "Coding help", "Following several instructions at once"],
    notGoodFor: ["Computers with less than 16 GB of memory unless they have an 8 GB graphics card"],
    size: "about 6.6 GB", memory: "16 GB of RAM, or an 8 GB graphics card", tools: "yes", license: "Apache 2.0",
    tip: "Slow without a graphics card, but usable. Use the 4B model if replies take too long.",
  },
  {
    name: "gpt-oss:20b", title: "gpt-oss · 20B",
    summary: "OpenAI's open model that reasons and uses tools, with a long memory. Free to use.",
    goodFor: ["Agent work with Shift's tools", "Reasoning through problems", "Coding"],
    notGoodFor: ["Computers with less than 16 GB of free memory"],
    size: "about 14 GB", memory: "16 GB of free memory", tools: "yes", license: "Apache 2.0",
    tip: "Close other big programs before using it.",
  },
  {
    name: "devstral-small-2", title: "Devstral Small 2",
    summary: "Mistral's coding model, built to edit files and run commands as an agent.",
    goodFor: ["Writing and fixing code", "Working across a project's files"],
    notGoodFor: ["General chat (use a general model for that)", "Computers with less than 16 GB of free memory"],
    size: "about 15 GB", memory: "16 GB of free memory", tools: "yes", license: "Check the model page for the license of this release",
    tip: "Shift uses it as the coding planner in the Offline plan.",
  },
  {
    name: "qwen3-vl:4b", title: "Qwen3-VL · 4B (pictures)",
    summary: "Reads pictures, screenshots, charts and documents. Light enough for 8 GB of memory.",
    goodFor: ["Describing an image", "Reading text and charts in screenshots"],
    notGoodFor: ["Long conversations (it is for pictures)"],
    size: "about 3.3 GB", memory: "8 GB of RAM", tools: "no", license: "Apache 2.0",
    tip: "Shift cannot send pictures from the chat to a model yet. This is saved for when it can.",
  },
  {
    name: "qwen3-vl:8b", title: "Qwen3-VL · 8B (pictures)",
    summary: "The more accurate picture reader. Fits a 12 GB graphics card.",
    goodFor: ["Documents and charts", "Detailed image descriptions"],
    notGoodFor: ["Computers with less than 12 GB of graphics memory or 16 GB of RAM"],
    size: "about 6.1 GB", memory: "12 GB graphics card or 16 GB of RAM", tools: "no", license: "Apache 2.0",
    tip: "Shift cannot send pictures from the chat to a model yet. This is saved for when it can.",
  },
  {
    name: "qwen3:4b", title: "Qwen 3 · 4B",
    summary: "A step up from the 1.5B model, with good tool use.",
    goodFor: ["Everyday chat", "Simple agent tasks"], notGoodFor: ["Hard reasoning"],
    size: "about 2.5 GB", memory: "6 GB of RAM", tools: "yes", license: "Apache 2.0", tip: "Qwen 3.5 4B is newer. Use this if that one misbehaves.",
  },
  {
    name: "qwen3:8b", title: "Qwen 3 · 8B",
    summary: "A strong local model for agent work on 16 GB computers.",
    goodFor: ["Agent tasks", "Coding help"], notGoodFor: ["Computers without a graphics card, where it is slow"],
    size: "about 5 GB", memory: "8 GB of free memory", tools: "yes", license: "Apache 2.0", tip: "Qwen 3.5 9B is newer.",
  },
  {
    name: "qwen2.5:1.5b", title: "Qwen 2.5 · 1.5B (recommended)",
    summary: "The best all-round starting point: small enough for almost any computer, still follows instructions well.",
    goodFor: ["Everyday questions and explanations", "Summaries and rewrites", "Short code snippets", "Working with Shift's tools in simple tasks"],
    notGoodFor: ["Facts about the world, so Shift searches the web first", "Long, multi-step projects", "Hard maths or logic"],
    size: "about 1 GB", memory: "4 GB of RAM or more", tools: "yes", license: "Apache 2.0 (free to use, including at work)",
    tip: "If an answer looks wrong, ask Shift to look it up. Small models guess when they are unsure.",
  },
  {
    name: "qwen2.5:0.5b", title: "Qwen 2.5 · 0.5B (tiny)",
    summary: "The smallest option. Very fast, even on old laptops, but it makes more mistakes.",
    goodFor: ["Quick replies on slow computers", "Simple rewrites and short answers"],
    notGoodFor: ["Anything where accuracy matters", "Code beyond a few lines", "Multi-step tasks"],
    size: "about 400 MB", memory: "2 GB of RAM or more", tools: "yes", license: "Apache 2.0",
    tip: "Pick this only if the 1.5B model is too slow on your computer.",
  },
  {
    name: "llama3.2:3b", title: "Llama 3.2 · 3B",
    summary: "A step up in quality. Writes more naturally and handles longer questions, at the cost of speed and memory.",
    goodFor: ["Writing and editing", "Longer explanations", "Following multi-part instructions"],
    notGoodFor: ["Old computers without much RAM", "Big coding projects"],
    size: "about 2 GB", memory: "8 GB of RAM recommended", tools: "yes", license: "Llama 3.2 Community License (free for most uses; read its terms for very large companies)",
    tip: "A good choice if you have 8 GB of RAM or more and want nicer writing.",
  },
  {
    name: "gemma2:2b", title: "Gemma 2 · 2B",
    summary: "Google's small model. Good at plain conversation and writing, but it cannot use tools.",
    goodFor: ["Conversation", "Short writing and summaries"],
    notGoodFor: ["Agent tasks: it cannot run Shift's tools, so it will not build or check projects", "Facts without web search"],
    size: "about 1.6 GB", memory: "4 to 6 GB of RAM", tools: "no", license: "Gemma Terms of Use (free to use; read the terms)",
    tip: "Use it for chat only. For tasks that change files, pick a model that supports tools.",
  },
];

export type ConnectionId = "anthropic" | "openai" | "gemini" | "openrouter" | "groq" | "mistral" | "deepseek" | "xai" | "cerebras" | "custom" | "remote-ollama";

export interface ConnectionGuide {
  id: ConnectionId;
  title: string;
  blurb: string;
  kind: "anthropic" | "openAI" | "gemini" | "openRouter" | "openAICompatible" | "ollama";
  baseUrl?: string;          // pre-filled when the person has to give one
  needsUrl: boolean;
  needsKey: boolean;
  keyUrl?: string;           // where the person creates a key
  keyHint?: string;
  cost: string;
  /** "paid" = no free use at all; "free" = a free plan exists (with limits); "mixed" = pay as you go, free models or credit may exist. */
  price: "paid" | "free" | "mixed";
  steps: string[];
  notes: string[];
  /** Regexes (case-insensitive), most wanted first: how the setup plans choose a model from the provider's own list, without hard-coding names that change. */
  pick?: { main: string[]; best: string[]; exclude: string };
}

export const CONNECTION_GUIDES: ConnectionGuide[] = [
  {
    price: "paid", id: "anthropic", title: "Anthropic (Claude)", blurb: "Claude models. Strong at writing, reasoning and code.",
    kind: "anthropic", needsUrl: false, needsKey: true, keyUrl: "https://console.anthropic.com/settings/keys", keyHint: "Starts with sk-ant-",
    cost: "Pay as you go. Add a small amount of credit in the Anthropic Console; a Claude chat subscription does not include API use.",
    steps: [
      "Open the Anthropic Console and sign in or create an account.",
      "Add billing or credit if the console asks for it.",
      "Open Settings → API keys and press Create key. Name it Shift.",
      "Copy the key right away; it is shown only once.",
      "Paste it here and press Connect.",
    ],
    notes: ["Your key is stored on this computer, encrypted, and is never shown again by Shift."],
    pick: { main: ["sonnet", "opus", "haiku"], best: ["opus", "sonnet"], exclude: "" },
  },
  {
    price: "paid", id: "openai", title: "OpenAI (GPT)", blurb: "GPT models, plus speech and embeddings.",
    kind: "openAI", needsUrl: false, needsKey: true, keyUrl: "https://platform.openai.com/api-keys", keyHint: "Starts with sk-",
    cost: "Pay as you go with prepaid credit on the OpenAI platform. A ChatGPT subscription does not include API use.",
    steps: [
      "Open the OpenAI platform and sign in or create an account.",
      "Add a payment method or credit under Billing.",
      "Open API keys and press Create new secret key.",
      "Copy the key right away; it is shown only once.",
      "Paste it here and press Connect.",
    ],
    notes: ["The same key also lets Shift use OpenAI for voice (speech to text and text to speech)."],
    pick: { main: ["^gpt-\\d"], best: ["^gpt-\\d"], exclude: "mini|nano|audio|realtime|image|tts|transcribe|embed|search|instruct|moderation|chat-latest|codex|deep-research|whisper|dall|sora" },
  },
  {
    price: "free", id: "gemini", title: "Google Gemini", blurb: "Gemini models. Often has a free tier for light use.",
    kind: "gemini", needsUrl: false, needsKey: true, keyUrl: "https://aistudio.google.com/apikey", keyHint: "Starts with AIza",
    cost: "Google offers a free tier with limits; heavier use is billed. Check the current limits in Google AI Studio.",
    steps: [
      "Open Google AI Studio and sign in with a Google account.",
      "Press Get API key, then Create API key.",
      "Copy the key.",
      "Paste it here and press Connect.",
    ],
    notes: ["Free-tier limits can change, and free-tier requests may be used by Google to improve its products. Read the terms if that matters to you."],
    pick: { main: ["flash"], best: ["pro", "flash"], exclude: "lite|image|tts|audio|live|embed|robot|computer|veo|imagen|vision|native|gemma" },
  },
  {
    price: "mixed", id: "openrouter", title: "OpenRouter", blurb: "One key for hundreds of models from many companies, including some free ones.",
    kind: "openRouter", needsUrl: false, needsKey: true, keyUrl: "https://openrouter.ai/keys", keyHint: "Starts with sk-or-",
    cost: "Prepaid credit; each model has its own price. Some models are marked free.",
    steps: [
      "Open OpenRouter and sign in or create an account.",
      "Add credit if you want paid models (free models need none).",
      "Open Keys and press Create key.",
      "Copy the key.",
      "Paste it here and press Connect.",
    ],
    notes: ["A good way to try many models, and to give the model team (planner, reviewer, backup) different providers.", "Models whose name ends in :free cost nothing but are limited to about 50 requests a day (about 1,000 a day after a one-time purchase of $10 of credit) and 20 a minute."],
    pick: { main: ["gpt-oss-120b.*:free", "qwen.*coder.*:free", "llama-3\\.3-70b.*:free", "deepseek.*:free", ":free$"], best: ["gpt-oss-120b.*:free", "qwen.*:free", ":free$"], exclude: "vision|embed|image|audio|guard" },
  },
  {
    price: "free", id: "groq", title: "Groq", blurb: "Very fast open models with a free plan, no card needed.",
    kind: "openAICompatible", baseUrl: "https://api.groq.com/openai/v1", needsUrl: false, needsKey: true, keyUrl: "https://console.groq.com/keys", keyHint: "Starts with gsk_",
    cost: "Free plan with daily and per-minute limits that differ per model and change over time; see the Limits page in the Groq console. Paid plans raise the limits.",
    steps: ["Open the Groq console and sign up (no card needed for the free plan).", "Open API Keys and press Create API Key.", "Copy the key.", "Paste it here and press Connect."],
    notes: ["Best as a fast second or backup model. When the daily limit is reached Groq answers with a rate-limit error and Shift moves on to the next backup."],
    pick: { main: ["gpt-oss-120b", "llama-3\\.3-70b", "llama-4", "gpt-oss", "llama"], best: ["gpt-oss-120b", "llama-3\\.3-70b", "llama"], exclude: "guard|whisper|tts|prompt|safeguard|orpheus|playai|distil|compound" },
  },
  {
    price: "mixed", id: "mistral", title: "Mistral", blurb: "European provider with strong general and coding models.",
    kind: "openAICompatible", baseUrl: "https://api.mistral.ai/v1", needsUrl: false, needsKey: true, keyUrl: "https://console.mistral.ai/api-keys", keyHint: "A long random string",
    cost: "Pay as you go; there may be a limited free plan for experimenting. Check the Mistral console.",
    steps: ["Open the Mistral console and sign in or create an account.", "Choose a plan (a free experiment plan, if offered, or add billing).", "Open API keys and create one.", "Paste it here and press Connect."],
    notes: [],
    pick: { main: ["mistral-large", "mistral-medium", "mistral-small"], best: ["mistral-large", "mistral-medium"], exclude: "embed|moderation|ocr|voxtral|tts|transcribe" },
  },
  {
    price: "paid", id: "deepseek", title: "DeepSeek", blurb: "Very low prices for capable models, good for high-volume work.",
    kind: "openAICompatible", baseUrl: "https://api.deepseek.com/v1", needsUrl: false, needsKey: true, keyUrl: "https://platform.deepseek.com/api_keys", keyHint: "Starts with sk-",
    cost: "Pay as you go with prepaid balance; among the cheapest capable models. Prices change, so check the DeepSeek pricing page.",
    steps: ["Open the DeepSeek platform and sign in or create an account.", "Top up a small balance.", "Open API keys and create one.", "Paste it here and press Connect."],
    notes: ["Your requests go to servers operated by DeepSeek. Check that this is acceptable for your data before using it for private or company work."],
    pick: { main: ["deepseek-chat", "deepseek-v"], best: ["deepseek-reasoner", "deepseek-v.*pro", "deepseek-chat"], exclude: "" },
  },
  {
    price: "paid", id: "xai", title: "xAI (Grok)", blurb: "Grok models from xAI.",
    kind: "openAICompatible", baseUrl: "https://api.x.ai/v1", needsUrl: false, needsKey: true, keyUrl: "https://console.x.ai", keyHint: "Starts with xai-",
    cost: "Pay as you go. Check the xAI console for current prices.",
    steps: ["Open the xAI console and sign in or create an account.", "Add billing or credit.", "Open API Keys and create one.", "Paste it here and press Connect."],
    notes: [],
    pick: { main: ["grok-\\d"], best: ["grok-\\d"], exclude: "image|vision|imagine|video" },
  },
  {
    price: "free", id: "cerebras", title: "Cerebras", blurb: "Extremely fast open models with a free tier.",
    kind: "openAICompatible", baseUrl: "https://api.cerebras.ai/v1", needsUrl: false, needsKey: true, keyUrl: "https://cloud.cerebras.ai", keyHint: "Starts with csk-",
    cost: "A free tier with daily token limits exists; paid plans raise them. Check the Cerebras console for today's limits.",
    steps: ["Open Cerebras Cloud and sign up.", "Open API Keys and create one.", "Paste it here and press Connect."],
    notes: ["Good as an extra fast backup."],
    pick: { main: ["gpt-oss", "llama-3\\.3-70b", "qwen"], best: ["gpt-oss", "llama-3\\.3-70b", "qwen"], exclude: "embed|guard" },
  },
  {
    price: "mixed", id: "custom", title: "Another service or your own server", blurb: "Anything that speaks the OpenAI chat format: LM Studio, vLLM, llama.cpp, Groq, Together, Mistral and more.",
    kind: "openAICompatible", needsUrl: true, needsKey: false, baseUrl: "http://127.0.0.1:1234/v1",
    cost: "Depends on the service. A server on your own computer is free.",
    steps: [
      "Start the server (for LM Studio: open Developer and turn on the local server).",
      "Find its address. It usually ends in /v1, for example http://127.0.0.1:1234/v1 for LM Studio.",
      "Paste the address here. Add a key only if the service gave you one.",
      "Press Connect. Shift lists the models the server reports.",
    ],
    notes: [
      "Common addresses: LM Studio http://127.0.0.1:1234/v1, llama.cpp server http://127.0.0.1:8080/v1, vLLM http://127.0.0.1:8000/v1.",
      "The server must offer /chat/completions and /models.",
    ],
  },
  {
    price: "free", id: "remote-ollama", title: "Ollama on another computer", blurb: "Use a more powerful machine on your network that already runs Ollama.",
    kind: "ollama", needsUrl: true, needsKey: false, baseUrl: "http://192.168.1.20:11434/v1",
    cost: "Free.",
    steps: [
      "On the other computer, make Ollama listen on the network by setting OLLAMA_HOST to 0.0.0.0 and restarting it.",
      "Allow port 11434 through that computer's firewall, for your home network only.",
      "Find that computer's address on your network (for example 192.168.1.20).",
      "Enter http://ADDRESS:11434/v1 here and press Connect.",
    ],
    notes: ["Ollama has no password. Only do this on a network you trust, and never expose the port to the internet."],
  },
];

export const WINDOWS_OLLAMA_NOTES = [
  "Ollama installs for your Windows account only; it does not need administrator rights.",
  "It needs about 5 GB of free disk space for the program itself, plus room for each model.",
  "It runs quietly in the background and starts with Windows. You can quit it from its tray icon.",
];
