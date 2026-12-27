// Anthropic driver — uses the official Anthropic SDK.

const Anthropic = require("@anthropic-ai/sdk").default || require("@anthropic-ai/sdk");
const logger = require("../logger");
const patientFetch = require("./patientFetch");

function makeClient({ apiKey, baseURL, headers }) {
  // v31: the phone app (PWA) talks to the AI service straight from the page.
  // v32: baseURL is set for the account AI (the app's server passes it on).
  const opts = { apiKey, maxRetries: 1, dangerouslyAllowBrowser: typeof window !== "undefined" };
  if (baseURL) opts.baseURL = baseURL;
  if (headers) opts.defaultHeaders = headers;
  if (headers && headers["x-vm-wait"]) opts.fetch = patientFetch;
  return new Anthropic(opts);
}

async function listModels({ apiKey, baseURL }) {
  const client = makeClient({ apiKey, baseURL });
  const res = await client.models.list();
  return res.data.map((m) => ({ id: m.id, label: m.display_name || m.id }));
}

// Cheap reachability + key check.
async function ping({ apiKey, baseURL }) {
  const client = makeClient({ apiKey, baseURL });
  await client.models.list();
}

// The real test: a tiny generation on the SELECTED model, so the green light
// means "this exact model answered with this key".
async function verifyModel({ apiKey, baseURL, model }) {
  const client = makeClient({ apiKey, baseURL });
  await client.messages.create(
    {
      model,
      max_tokens: 16,
      messages: [{ role: "user", content: "Reply with the single word: OK" }],
    },
    { timeout: 30000 }
  );
}

async function chatJson({ apiKey, baseURL, headers, model, system, user, schema, maxTokens, onAnswer }) {
  const client = makeClient({ apiKey, baseURL, headers });
  const t0 = Date.now();
  logger.info("ai", `Sending request to ${model} (Anthropic structured output)…`);
  const response = await client.messages.create({
    model,
    max_tokens: maxTokens || 8000,
    system,
    output_config: {
      effort: "high",
      format: { type: "json_schema", schema },
    },
    messages: [{ role: "user", content: user }],
  });

  if (response.stop_reason === "refusal") {
    throw new Error("The model declined this request for safety reasons.");
  }
  const cut = response.stop_reason === "max_tokens"; // the answer ended at its length limit
  const textBlock = response.content.find((b) => b.type === "text");
  if (!textBlock && !cut) throw new Error("The model returned no text content.");
  const text = textBlock ? textBlock.text : "";
  const real = response.model || model;
  if (onAnswer) onAnswer(real);
  logger.ok("ai", `${real} responded in ${((Date.now() - t0) / 1000).toFixed(1)}s (${text.length} chars).`);
  return { text, cut };
}

// Plain-text conversation. Anthropic takes system separately from messages;
// `messages` here is the role/content array WITHOUT any system entries.
async function chatText({ apiKey, baseURL, headers, model, system, messages, maxTokens }) {
  const client = makeClient({ apiKey, baseURL, headers });
  const t0 = Date.now();
  logger.info("chat", `Asking ${model} a question…`);
  const response = await client.messages.create(
    { model, max_tokens: maxTokens || 1500, system, messages },
    { timeout: 90000 }
  );
  if (response.stop_reason === "refusal") {
    throw new Error("The model declined to answer for safety reasons.");
  }
  const textBlock = response.content.find((b) => b.type === "text");
  if (!textBlock) throw new Error("The model returned an empty reply.");
  logger.ok("chat", `${model} replied in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
  return textBlock.text;
}

function describeError(err) {
  const status = err && err.status;
  const suffix = status ? ` (HTTP ${status})` : "";
  if (status === 401) return `The API key was rejected — check it in Settings.${suffix}`;
  if (status === 403)
    return `Access denied — this Anthropic account or your region isn't permitted to use the API. Check billing and supported regions at console.anthropic.com.${suffix}`;
  if (status === 404) return `That model isn't available to this API key.${suffix}`;
  if (status === 400 && /credit|balance/i.test(err.message || ""))
    return `Your Anthropic account has no credit. Add credit at console.anthropic.com → Billing.${suffix}`;
  if (status === 429) return `Rate limited — try again shortly.${suffix}`;
  if (status === 529) return `Anthropic is temporarily overloaded — try again in a minute.${suffix}`;
  if (err && (err.name === "APIConnectionError" || err.name === "APIConnectionTimeoutError"))
    return "No internet connection, or Anthropic is unreachable from your network.";
  return `${(err && err.message) || "Unknown error."}${suffix}`;
}

module.exports = { listModels, ping, verifyModel, chatJson, chatText, describeError };
