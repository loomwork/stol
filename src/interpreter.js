// Sends finished utterances to Claude and streams back natural English with notes.
// One request is in flight at a time; anything that finishes meanwhile goes out
// together in the next request, so a lively table costs fewer, larger calls.

import Anthropic from "@anthropic-ai/sdk";
import { SYSTEM_PROMPT, buildUserMessage, parseReply } from "./protocol.js";

const GATHER_MS = 800;
const MAX_BATCH = 8;
const HISTORY_LINES = 8;
const MAX_ATTEMPTS = 3;

export const MODELS = [
  { id: "claude-sonnet-5-6", label: "Sonnet 5.6", hint: "Good with sayings and jokes. Roughly $2 to $3 for a long dinner." },
  { id: "claude-haiku-5-5", label: "Haiku 5.5", hint: "Fastest. Well under $1 for a long dinner. Weaker on subtle sayings." },
  { id: "claude-opus-5-6", label: "Opus 5.6", hint: "Best with sayings and jokes. Slowest, roughly $4 to $7 for a long dinner." },
];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createInterpreter({ getSettings, onResult, onError, onBusy }) {
  const queue = [];
  const history = [];
  let running = false;
  let timer = null;
  let client = null;
  let clientKey = "";
  let useFallbacks = true; // dropped for the session if the account rejects the option

  function getClient(key, workspace) {
    const cacheKey = `${key}|${workspace ?? ""}`;
    if (!client || clientKey !== cacheKey) {
      // The key is the guest's own, typed into their own phone and kept there.
      client = new Anthropic({
        apiKey: key,
        dangerouslyAllowBrowser: true,
        maxRetries: 1,
        // Needed when the key is not tied to one workspace.
        ...(workspace ? { defaultHeaders: { "anthropic-workspace-id": workspace } } : {}),
      });
      clientKey = cacheKey;
    }
    return client;
  }

  function add(segment) {
    queue.push(segment);
    schedule();
  }

  function schedule() {
    if (running || timer || !queue.length) return;
    timer = setTimeout(() => {
      timer = null;
      run();
    }, GATHER_MS);
  }

  async function run() {
    if (running || !queue.length) return;
    running = true;
    onBusy?.(true);
    const batch = queue.splice(0, MAX_BATCH);

    try {
      await interpretWithRetries(batch);
    } finally {
      running = false;
      onBusy?.(queue.length > 0);
      schedule();
    }
  }

  async function interpretWithRetries(batch) {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        await interpret(batch);
        return;
      } catch (error) {
        if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
          onError?.({ kind: "claude-key", message: "Claude rejected the API key." });
          break;
        }
        if (error instanceof Anthropic.BadRequestError) {
          if (useFallbacks) {
            // Most likely the refusal-fallback option; carry on without it.
            useFallbacks = false;
            attempt -= 1;
            continue;
          }
          onError?.({ kind: "claude-request", message: `Claude rejected the request: ${error.message}` });
          break;
        }
        if (attempt === MAX_ATTEMPTS) {
          onError?.({ kind: "claude-down", message: "Claude is not answering. Showing rough translation only." });
          break;
        }
        const pause = error instanceof Anthropic.RateLimitError ? 4000 * attempt : 1200 * attempt;
        await wait(pause);
      }
    }
    for (const segment of batch) onResult?.(segment.id, { failed: true });
  }

  async function interpret(batch) {
    const settings = getSettings();
    const anthropic = getClient(settings.claudeKey, settings.claudeWorkspace);
    const model = settings.model || MODELS[0].id;

    const params = {
      model,
      max_tokens: 4000,
      system: SYSTEM_PROMPT,
      output_config: { effort: "low" },
      messages: [
        {
          role: "user",
          content: buildUserMessage({
            history,
            batch,
            speakerNames: settings.speakerNames,
            about: settings.about,
            people: settings.people,
          }),
        },
      ],
    };
    // Haiku has no server-side fallback; the larger models do.
    if (useFallbacks && !model.startsWith("claude-haiku")) {
      params.betas = ["server-side-fallback-2026-07-01"];
      params.fallbacks = "default";
    }

    const wanted = new Set(batch.map((s) => s.id));
    const seen = new Map();
    let text = "";

    const publish = (final) => {
      for (const [id, entry] of parseReply(text)) {
        if (!wanted.has(id) || !entry.en) continue;
        seen.set(id, entry);
        onResult?.(id, { en: entry.en, note: entry.note, final });
      }
    };

    const stream = anthropic.beta.messages.stream(params);
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        text += event.delta.text;
        publish(false);
      }
    }
    const message = await stream.finalMessage();
    if (message.stop_reason === "refusal") text = "";
    publish(true);

    for (const segment of batch) {
      const entry = seen.get(segment.id);
      if (!entry) {
        onResult?.(segment.id, { failed: true });
        continue;
      }
      history.push({ speaker: segment.speaker, pl: segment.pl, en: entry.en });
    }
    while (history.length > HISTORY_LINES) history.shift();
  }

  return { add, pending: () => queue.length + (running ? 1 : 0), recent: (count = 6) => history.slice(-count) };
}
