// Turns what the guest wants to say into a Polish phrase they can show, read or play.

import Anthropic from "@anthropic-ai/sdk";

export const REPLY_SYSTEM_PROMPT = `You help an English-speaking guest speak to their Polish hosts at a family gathering. The guest does not speak Polish.

Turn what they want to say into one natural, grammatically correct Polish phrase, the way a polite guest would actually say it out loud. Keep their meaning and length. Do not add content they did not ask for. Fix nothing but the language: if their English is a fragment, make the Polish a natural complete phrase.

Register
- formal: speaking to an elder or someone they should show respect to. Use Pan, Pani or Państwo forms where an address is needed.
- casual: speaking to family their own age or younger. Use ty forms, warm and relaxed.

Polish marks the speaker's gender in some verb forms. Use the guest's gender if their notes about tonight make it clear. Otherwise choose wording that avoids gendered forms.

If you are told who the guest is speaking to, address that person correctly: the right form for their gender and relationship, and their name in the vocative only where a Pole would naturally use it.

Use the recent conversation, when given, so the reply fits what was just said.

Output exactly three lines and nothing else:
PL: <the Polish phrase>
SAY: <how to pronounce it for an English speaker: syllables joined with hyphens, the stressed syllable in capitals>
MEANS: <a plain English back-translation of the Polish, so the guest knows what they are saying>`;

export function buildReplyMessage({ english, formal, about = "", recent = [], to = "" }) {
  const parts = [];
  if (about.trim()) parts.push(`The guest's notes about tonight:\n${about.trim()}`);
  if (to.trim()) parts.push(`The guest is speaking to: ${to.trim()}`);
  if (recent.length) {
    parts.push(`Recent conversation:\n${recent.map((r) => `- ${r.pl}${r.en ? ` (${r.en})` : ""}`).join("\n")}`);
  }
  parts.push(`Register: ${formal ? "formal" : "casual"}`);
  parts.push(`The guest wants to say:\n${english.trim()}`);
  return parts.join("\n\n");
}

export function parseReplyPhrase(text) {
  const result = { pl: "", say: "", means: "" };
  for (const raw of String(text ?? "").split("\n")) {
    const match = /^(PL|SAY|MEANS)\s*:\s*(.*)$/i.exec(raw.trim());
    if (match) result[match[1].toLowerCase()] = match[2].trim();
  }
  return result;
}

let client = null;
let clientKey = "";
let useFallbacks = true;

export async function composeReply({ claudeKey, claudeWorkspace, model, english, formal, about, recent, to }) {
  const cacheKey = `${claudeKey}|${claudeWorkspace ?? ""}`;
  if (!client || clientKey !== cacheKey) {
    // The key is the guest's own, typed into their own phone and kept there.
    client = new Anthropic({
      apiKey: claudeKey,
      dangerouslyAllowBrowser: true,
      maxRetries: 2,
      ...(claudeWorkspace ? { defaultHeaders: { "anthropic-workspace-id": claudeWorkspace } } : {}),
    });
    clientKey = cacheKey;
  }

  const request = () => {
    const params = {
      model,
      max_tokens: 3000,
      system: REPLY_SYSTEM_PROMPT,
      output_config: { effort: "low" },
      messages: [{ role: "user", content: buildReplyMessage({ english, formal, about, recent, to }) }],
    };
    if (useFallbacks && !model.startsWith("claude-haiku")) {
      params.betas = ["server-side-fallback-2026-07-01"];
      params.fallbacks = "default";
    }
    return client.beta.messages.create(params);
  };

  let message;
  try {
    message = await request();
  } catch (error) {
    if (error instanceof Anthropic.BadRequestError && useFallbacks) {
      useFallbacks = false;
      try {
        message = await request();
      } catch (second) {
        throw new Error(`Claude rejected the request: ${second?.message ?? "unknown reason"}`);
      }
    } else if (error instanceof Anthropic.BadRequestError) {
      throw new Error(`Claude rejected the request: ${error.message}`);
    } else if (error instanceof Anthropic.AuthenticationError) {
      throw new Error("Claude rejected the API key. Check it in Settings.");
    } else if (error instanceof Anthropic.RateLimitError) {
      throw new Error("Claude is busy. Try again in a few seconds.");
    } else if (error instanceof Anthropic.APIError) {
      throw new Error(`Claude could not answer (${error.status ?? "network"}). Try again.`);
    } else {
      throw error;
    }
  }

  if (message.stop_reason === "refusal") throw new Error("Claude declined to translate that. Try different wording.");
  const text = message.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
  const phrase = parseReplyPhrase(text);
  if (!phrase.pl) throw new Error("Claude's answer could not be read. Try again.");
  return phrase;
}
