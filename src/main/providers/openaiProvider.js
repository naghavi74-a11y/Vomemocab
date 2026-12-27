// Driver for any OpenAI-compatible /v1 endpoint:
// OpenAI (GPT), DeepSeek, xAI (Grok), Google Gemini's compatibility layer,
// OpenRouter, and self-hosted servers such as Ollama.

const OpenAI = require("openai").default || require("openai");
const logger = require("../logger");
const patientFetch = require("./patientFetch");

function makeClient({ apiKey, baseURL, headers }) {
  // maxRetries: 0 — we do our own fallback logic and want real errors fast,
  // not silent multi-minute retry loops.
  // v31: the phone app (PWA) talks to the AI service straight from the page.
  return new OpenAI({ apiKey, baseURL, ...(headers && headers["x-vm-wait"] ? { fetch: patientFetch } : {}), timeout: 120000, maxRetries: 0, defaultHeaders: headers, dangerouslyAllowBrowser: typeof window !== "undefined" });
}

// Models that can never power this app (image/audio/video/embedding etc.) are
// hidden from the picker so the user can't select something unusable.
const NON_CHAT = /embedding|whisper|tts|audio|image|imagen|veo|lyria|dall-e|moderation|realtime|live|robotics|computer-use|deep-research|antigravity|nano-banana|aqa|clip|orpheus|playai|prompt-guard|safeguard|guard/i;

async function listModels({ apiKey, baseURL }) {
  const client = makeClient({ apiKey, baseURL });
  const res = await client.models.list();
  const data = (res && res.data) || [];
  return data
    .map((m) => {
      const id = m.id.replace(/^models\//, "");
      // OpenRouter lists a price per model; a model is free when both the
      // prompt and the answer cost 0 (its id then usually ends in ":free").
      // Other providers give no price, so "free" stays undefined for them.
      const pr = m.pricing;
      let free;
      if (pr && pr.prompt !== undefined && pr.completion !== undefined) {
        free = Number(pr.prompt) === 0 && Number(pr.completion) === 0;
      } else if (/:free$/.test(id)) {
        free = true;
      }
      return { id, label: id, free, contextLength: Number(m.context_length) || 0 };
    })
    .filter((m) => !NON_CHAT.test(m.id))
    .sort((a, b) => a.id.localeCompare(b.id));
}

// Cheap reachability + key check (does NOT prove the chosen model works).
async function ping({ apiKey, baseURL }) {
  const client = makeClient({ apiKey, baseURL });
  await client.models.list();
}

// The real test: a tiny generation on the SELECTED model. This is what the
// green light means — "this exact model answered a request with this key".
async function verifyModel({ apiKey, baseURL, model }) {
  const client = makeClient({ apiKey, baseURL });
  const params = {
    model,
    messages: [{ role: "user", content: "Reply with the single word: OK" }],
    max_completion_tokens: 500, // reasoning models may spend tokens thinking before answering
  };
  try {
    await client.chat.completions.create(params, { timeout: 30000 });
  } catch (err) {
    if (isMaxTokensParamRejection(err)) {
      // Older/compat servers only accept max_tokens.
      delete params.max_completion_tokens;
      params.max_tokens = 500;
      await client.chat.completions.create(params, { timeout: 30000 });
      return;
    }
    throw err;
  }
}

function isMaxTokensParamRejection(err) {
  const msg = String((err && err.message) || "");
  return err && err.status === 400 && /max_completion_tokens|max_tokens/i.test(msg);
}

function isTimeout(err) {
  return (
    err &&
    (err.name === "APIConnectionTimeoutError" || /timed? ?out/i.test(String(err.message || "")))
  );
}

// Providers vary in how much JSON enforcement they support, so try the
// strictest mode first and step down on rejection OR timeout (some Gemini
// models hang on strict schema mode — observed live). The prompt always
// describes the schema too, so even the weakest mode still produces usable JSON.
async function chatJson({ apiKey, baseURL, headers, model, system, user, schema, maxTokens, jsonMode, onAnswer }) {
  const client = makeClient({ apiKey, baseURL, headers });

  const attempts = [];
  if (jsonMode === "schema") {
    attempts.push({
      label: "strict JSON schema",
      timeout: 75000,
      format: { type: "json_schema", json_schema: { name: "response", schema, strict: true } },
    });
  }
  if (jsonMode === "schema" || jsonMode === "object") {
    attempts.push({ label: "JSON object mode", timeout: 120000, format: { type: "json_object" } });
  }
  attempts.push({ label: "plain text (schema in prompt only)", timeout: 120000, format: null });

  let lastErr;
  let useLegacyMaxTokens = false;
  let reconnected = false;

  for (const attempt of attempts) {
    const params = {
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    };
    if (useLegacyMaxTokens) params.max_tokens = maxTokens || 8000;
    else params.max_completion_tokens = maxTokens || 8000;
    if (attempt.format) params.response_format = attempt.format;

    const t0 = Date.now();
    try {
      logger.info("ai", `Sending request to ${model} (${attempt.label})…`);
      const res = await client.chat.completions.create(params, { timeout: attempt.timeout });
      const text =
        res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content;
      if (!text) {
        const finish = res.choices && res.choices[0] && res.choices[0].finish_reason;
        if (finish === "length") return { text: "", cut: true }; // it only came to thinking
        throw new Error(
          `The model returned an empty response (finish_reason: ${finish || "unknown"}).`
        );
      }
      const real = String(res.model || model).replace(/^models\//, "");
      if (onAnswer) onAnswer(real);
      logger.ok(
        "ai",
        `${real} responded in ${((Date.now() - t0) / 1000).toFixed(1)}s (${attempt.label}, ${text.length} chars).`
      );
      // cut: the answer ended at its length limit, not where the model was done.
      return { text, cut: res.choices[0].finish_reason === "length" };
    } catch (err) {
      lastErr = err;

      if (isMaxTokensParamRejection(err) && !useLegacyMaxTokens) {
        logger.warn("ai", `${model} rejected max_completion_tokens — retrying with max_tokens.`);
        useLegacyMaxTokens = true;
        attempts.unshift(attempt); // redo this same attempt with the legacy param
        continue;
      }

      const status = err && err.status;
      const msg = String((err && err.message) || "");
      const formatRejected =
        attempt.format &&
        status === 400 &&
        /response_format|json_schema|schema|not supported|unsupported|invalid/i.test(msg);
      const slow = Date.now() - t0 > attempt.timeout / 2;
      // Giving up early is a problem of the connection, not of the model.
      if (isTimeout(err) && !slow && !status && !reconnected) {
        reconnected = true;
        logger.warn("ai", `No connection after ${((Date.now() - t0) / 1000).toFixed(1)}s — trying again.`);
        await new Promise((res) => setTimeout(res, 1500));
        attempts.splice(attempts.indexOf(attempt) + 1, 0, { ...attempt });
        continue;
      }
      const timedOut = attempt.format && isTimeout(err) && slow;
      if (isTimeout(err) && !slow && !status) lastErr = err = Object.assign(new Error("Connection error."), { name: "APIConnectionError" });

      if (formatRejected || timedOut) {
        logger.warn(
          "ai",
          `${model} ${timedOut ? "timed out" : "rejected"} in "${attempt.label}" after ${((Date.now() - t0) / 1000).toFixed(1)}s — trying the next JSON mode.`,
          logger.errDetail(err)
        );
        continue; // step down to the next attempt
      }

      logger.error(
        "ai",
        `${model} request failed (${attempt.label}) after ${((Date.now() - t0) / 1000).toFixed(1)}s.`,
        logger.errDetail(err)
      );
      throw err;
    }
  }
  throw lastErr;
}

// Plain-text conversation (no JSON). `messages` is a full role/content array.
async function chatText({ apiKey, baseURL, headers, model, messages, maxTokens }) {
  const client = makeClient({ apiKey, baseURL, headers });
  const base = { model, messages };
  const t0 = Date.now();
  logger.info("chat", `Asking ${model} a question…`);
  try {
    const res = await client.chat.completions.create(
      { ...base, max_completion_tokens: maxTokens || 1500 },
      { timeout: 90000 }
    );
    const text = res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content;
    if (!text) throw new Error("The model returned an empty reply.");
    logger.ok("chat", `${model} replied in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
    return text;
  } catch (err) {
    if (isMaxTokensParamRejection(err)) {
      const res = await client.chat.completions.create(
        { ...base, max_tokens: maxTokens || 1500 },
        { timeout: 90000 }
      );
      const text = res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content;
      if (!text) throw new Error("The model returned an empty reply.");
      return text;
    }
    logger.error("chat", `Chat request to ${model} failed.`, logger.errDetail(err));
    throw err;
  }
}

function describeError(err) {
  const status = err && err.status;
  const msg = String((err && err.message) || "");
  const suffix = status ? ` (HTTP ${status})` : "";
  if (status === 401) return `The API key was rejected — check it in Settings.${suffix}`;
  if (status === 403)
    return `Access denied — this account or region isn't permitted to use this provider.${suffix}`;
  if (status === 404)
    return `This model doesn't exist on this endpoint, or your key can't use it. Pick a different model in Settings.${suffix}`;
  if (status === 429)
    return (
      `The provider refused the request: rate limit or no quota${suffix}. ` +
      `If this happens instantly every time, your key has NO quota for this exact model ` +
      `(common on free tiers, which only cover certain models) — open Settings and pick a different model.`
    );
  if (status === 402 || /insufficient|quota|credit|billing/i.test(msg))
    return `This account has no credit/quota left for this provider.${suffix}`;
  if (status === 503) return `The provider is temporarily overloaded — try again in a minute.${suffix}`;
  if (isTimeout(err))
    return "The model took too long to answer and the request timed out. Try again, or pick a faster model in Settings.";
  if (err && err.name === "APIConnectionError")
    return "No internet connection, or the provider is unreachable from your network.";
  return `${msg || "Unknown error."}${suffix}`;
}

module.exports = { listModels, ping, verifyModel, chatJson, chatText, describeError };
