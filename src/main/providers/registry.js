// Catalogue of AI providers the app can use.
//
// kind: "anthropic"  -> native Anthropic SDK
//       "openai"     -> any OpenAI-compatible /v1 endpoint (GPT, DeepSeek, Grok,
//                       Gemini's compatibility layer, OpenRouter, local servers)
//
// jsonMode: how strictly the provider can be asked for JSON.
//       "schema" -> supports response_format/json_schema (exact shape enforced)
//       "object" -> only supports "give me some JSON" mode
//       "none"   -> no JSON mode; rely on prompt instructions alone
//
// fallbackModels is only used when the provider's /models endpoint can't be
// reached; the app prefers the live list so model IDs are never stale.

const PROVIDERS = [
  // v32: the AI that comes with a Vomemocab account. The app's owner chooses
  // the company and model on the server; no key is needed here.
  {
    id: "vomemocab",
    label: "Vomemocab AI (included with your account)",
    shortLabel: "Vomemocab AI",
    kind: "account",
    noKey: true,
    jsonMode: "object",
    keyPlaceholder: "",
    consoleUrl: null,
    keyHint: "",
    fallbackModels: [],
  },
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    kind: "anthropic",
    jsonMode: "schema",
    keyPlaceholder: "sk-ant-...",
    consoleUrl: "https://console.anthropic.com",
    keyHint: "Console → API Keys. Billed pay-as-you-go, separate from a claude.ai subscription.",
    fallbackModels: ["claude-opus-4-8", "claude-sonnet-4-6", "claude-haiku-4-5"],
  },
  {
    id: "openai",
    label: "OpenAI (GPT)",
    kind: "openai",
    baseURL: "https://api.openai.com/v1",
    jsonMode: "schema",
    keyPlaceholder: "sk-...",
    consoleUrl: "https://platform.openai.com/api-keys",
    keyHint: "platform.openai.com → API keys. Requires credit on the OpenAI account.",
    fallbackModels: ["gpt-4o", "gpt-4o-mini"],
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    kind: "openai",
    baseURL: "https://api.deepseek.com/v1",
    jsonMode: "object",
    keyPlaceholder: "sk-...",
    consoleUrl: "https://platform.deepseek.com/api_keys",
    keyHint: "platform.deepseek.com → API keys.",
    fallbackModels: ["deepseek-chat", "deepseek-reasoner"],
  },
  {
    id: "xai",
    label: "xAI (Grok)",
    kind: "openai",
    baseURL: "https://api.x.ai/v1",
    jsonMode: "schema",
    keyPlaceholder: "xai-...",
    consoleUrl: "https://console.x.ai",
    keyHint: "console.x.ai → API keys. Keys start with xai-. Grok's API needs credit on the xAI account. (A key starting with gsk_ is from Groq, a different company — use the Groq entry.)",
    fallbackModels: ["grok-2-latest"],
  },
  {
    id: "google",
    label: "Google (Gemini)",
    kind: "openai",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    jsonMode: "schema",
    keyPlaceholder: "AIza...",
    consoleUrl: "https://aistudio.google.com/apikey",
    keyHint: "aistudio.google.com → Get API key. Has a free tier.",
    fallbackModels: ["gemini-2.0-flash", "gemini-1.5-pro"],
  },
  {
    id: "groq",
    label: "Groq (fast, free tier — not the same as Grok)",
    kind: "openai",
    baseURL: "https://api.groq.com/openai/v1",
    jsonMode: "object",
    keyPlaceholder: "gsk_...",
    consoleUrl: "https://console.groq.com/keys",
    keyHint: "console.groq.com → API Keys. Free tier with daily limits, no card needed. Keys start with gsk_.",
    fallbackModels: ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"],
  },
  {
    id: "openrouter",
    label: "OpenRouter (many models, one key)",
    kind: "openai",
    baseURL: "https://openrouter.ai/api/v1",
    jsonMode: "object",
    keyPlaceholder: "sk-or-...",
    consoleUrl: "https://openrouter.ai/keys",
    keyHint: "openrouter.ai → Keys. Gives one key access to models from many companies.",
    fallbackModels: ["openai/gpt-4o", "anthropic/claude-3.5-sonnet", "google/gemini-2.0-flash-001"],
  },
  {
    id: "custom",
    label: "Custom server (enter its address)",
    shortLabel: "your custom server",
    kind: "openai",
    baseURL: null, // supplied by the user
    needsBaseUrl: true,
    jsonMode: "object",
    keyPlaceholder: "the key from that service (any text for a local server)",
    consoleUrl: null,
    // v29: works with any service that offers models from many companies (one
    // address, one key); the character shown follows the model you pick.
    keyHint: "For any other AI service: paste its server address (it usually ends in /v1) and the key it gave you, then load its models and pick one. Services that offer models from many companies work too. On your own PC, Ollama is http://localhost:11434/v1.",
    fallbackModels: [],
  },
];

function listProviders() {
  return PROVIDERS.map((p) => ({
    id: p.id,
    label: p.label,
    keyPlaceholder: p.keyPlaceholder,
    consoleUrl: p.consoleUrl,
    keyHint: p.keyHint,
    needsBaseUrl: !!p.needsBaseUrl,
    noKey: !!p.noKey,
    fallbackModels: p.fallbackModels,
  }));
}

function getProvider(id) {
  return PROVIDERS.find((p) => p.id === id) || null;
}

function getProviderLabel(id) {
  const p = getProvider(id);
  return p ? p.shortLabel || p.label : id;
}

module.exports = { listProviders, getProvider, getProviderLabel };
