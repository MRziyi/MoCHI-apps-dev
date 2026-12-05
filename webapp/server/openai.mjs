/**
 * Thin Azure OpenAI (or OpenAI) client for grounded Ask (chat + optional vision + optional Whisper).
 * Keys are read from the environment only and are never returned to the client or logged.
 *
 * Expected names (same as the PapersClaw web app; list on mochi-papersclaw, do not set them
 * from this change):
 *   AZURE_OPENAI_ENDPOINT
 *   AZURE_OPENAI_API_KEY
 *   AZURE_OPENAI_API_VERSION          (default 2024-10-21)
 *   AZURE_OPENAI_MINI_DEPLOYMENT      (chat + vision, e.g. a gpt-4o-mini deployment)
 *   AZURE_OPENAI_WHISPER_DEPLOYMENT   (optional speech-to-text)
 *
 * Without Azure (local trials), the OpenAI API is used instead when BOTH of these are set:
 *   OPENAI_API_KEY                    (also used by realtime voice, so the key alone does not switch this on)
 *   OPENAI_MODEL                      (for example gpt-4o-mini)
 * Azure wins when both providers are set.
 */
export function modelConfig(env = process.env) {
  const endpoint = String(env.AZURE_OPENAI_ENDPOINT || '').replace(/\/+$/, '');
  const apiKey = String(env.AZURE_OPENAI_API_KEY || '');
  const apiVersion = String(env.AZURE_OPENAI_API_VERSION || '2024-10-21');
  const deployment = String(env.AZURE_OPENAI_MINI_DEPLOYMENT || '');
  const whisperDeployment = String(env.AZURE_OPENAI_WHISPER_DEPLOYMENT || '');
  const azure = Boolean(endpoint && apiKey && deployment);
  // Azure wins when it is set up, so a deployment that has both keeps using Azure. The OpenAI API is opt-in: it needs
  // OPENAI_MODEL as well as the key, because OPENAI_API_KEY alone is already set where realtime voice is used
  // (and in developers' shells), and must not silently send Ask and test runs to a paid API.
  const openai = !azure && Boolean(env.OPENAI_API_KEY && env.OPENAI_MODEL);
  const ready = azure || openai;
  return {
    configured: ready,
    vision: ready,
    whisper: Boolean(endpoint && apiKey && whisperDeployment),
    provider: azure ? 'azure' : openai ? 'openai' : '',
    model: String(env.OPENAI_MODEL || ''),
    endpoint,
    apiVersion,
    deployment,
    whisperDeployment,
  };
}

/** Public, key-free status for the client. */
export function publicModelStatus(env = process.env) {
  const c = modelConfig(env);
  return { model: c.configured, vision: c.vision, whisper: c.whisper };
}

/** POST JSON to the model. headers: the provider's auth header. Errors never carry the key or the response body. */
async function modelPost(url, body, headers, { timeoutMs = 20000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      // Say which setting the provider refused (its error code and parameter name), never its message or the key.
      let why = '';
      try { const e = JSON.parse(text).error || {}; why = [e.code, e.param].filter((x) => typeof x === 'string' && /^[\w.-]{1,60}$/.test(x)).join(' '); } catch { /* not JSON */ }
      const err = new Error(`Model HTTP ${res.status}${why ? ` (${why})` : ''}`);
      err.httpStatus = res.status; err.why = why;
      err.status = res.status === 401 || res.status === 403 ? 503 : 502;
      throw err;
    }
    return JSON.parse(text);
  } finally {
    clearTimeout(t);
  }
}

/** Where and how to call chat completions for the configured provider: { url, headers, extra } (extra goes in the body). */
function chatTarget(cfg, env) {
  if (cfg.provider === 'openai') {
    return { url: 'https://api.openai.com/v1/chat/completions', headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` }, extra: { model: cfg.model } };
  }
  return {
    url: `${cfg.endpoint}/openai/deployments/${encodeURIComponent(cfg.deployment)}/chat/completions?api-version=${encodeURIComponent(cfg.apiVersion)}`,
    headers: { 'api-key': env.AZURE_OPENAI_API_KEY },
    extra: {},
  };
}

/** Settings a model has refused, by provider and model, for this process. */
const refused = new Map();

/**
 * Chat completion with temperature 0 and JSON response format.
 * `messages` is an OpenAI-style array. Returns the parsed JSON object, or throws.
 */
export async function chatJson(messages, { env = process.env, timeoutMs = 20000 } = {}) {
  const cfg = modelConfig(env);
  if (!cfg.configured) throw Object.assign(new Error('Ask model is not configured'), { status: 503 });
  const target = chatTarget(cfg, env);
  const body = { ...target.extra, messages, temperature: 0, response_format: { type: 'json_object' }, max_tokens: 800 };
  const key = `${cfg.provider}:${cfg.provider === 'openai' ? cfg.model : cfg.deployment}`;
  const adapt = (name) => {
    if (name === 'max_tokens') { delete body.max_tokens; body.max_completion_tokens = 4000; } // room for a reasoning model's own tokens
    else delete body[name];
  };
  for (const name of refused.get(key) || []) adapt(name); // learned on an earlier call, so later calls are one round trip
  let data;
  // Newer OpenAI models refuse some settings (max_tokens, a fixed temperature). Adapt and ask again, at most twice.
  for (let tries = 0; ; tries += 1) {
    try { data = await modelPost(target.url, body, target.headers, { timeoutMs }); break; } catch (err) {
      const why = err.httpStatus === 400 && tries < 2 ? String(err.why || '') : '';
      const name = ['max_tokens', 'temperature'].find((n) => new RegExp(`\\b${n}\\b`).test(why) && n in body);
      if (!name) throw err;
      adapt(name);
      refused.set(key, [...(refused.get(key) || []), name]);
    }
  }
  const raw = data?.choices?.[0]?.message?.content || '';
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('Model did not return JSON'), { status: 502, raw });
  }
}

/** Vision: pass a data URL or raw base64 JPEG/PNG and a prompt; returns parsed JSON. */
export async function visionJson({ image, prompt, env = process.env, timeoutMs = 25000 } = {}) {
  const url = String(image || '');
  const imageUrl = url.startsWith('data:') ? url : `data:image/jpeg;base64,${url}`;
  return chatJson([
    { role: 'system', content: 'You extract text from a conference poster or name badge. Return JSON only.' },
    {
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: imageUrl } },
      ],
    },
  ], { env, timeoutMs });
}
