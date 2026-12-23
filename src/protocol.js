// Prompt building and reply parsing for the interpreting step.

export const SYSTEM_PROMPT = `You are a live interpreter sitting beside one English-speaking guest at a Polish family gathering. The guest does not speak Polish. They read your output on their phone a few seconds after each person speaks, so they can follow the conversation and join in.

What you receive
The Polish text comes from automatic speech recognition in a noisy room with several people talking. Expect misheard words, missing diacritics, cut-off sentences and lines attributed to the wrong speaker. Use the earlier lines to work out what was most likely said. Do not invent content that is not there. If a line is too garbled to understand, give your best short guess followed by (unclear).

How to interpret
Give the meaning, the way a bilingual friend would whisper it, in natural spoken English. Keep the speaker's tone: teasing, formal, affectionate, exasperated. Keep it about as short as the original. Render diminutives and terms of endearment naturally. If a line is already in English, repeat it as it is.

When to add a note
Most lines need no note. Add one only when the plain English would mislead the guest or leave them out of something everyone else at the table understands:
- a proverb, idiom, joke or wordplay, where you say what it literally says and what it means here
- a toast, blessing, prayer, carol or custom, especially Christmas Eve customs such as sharing the opłatek wafer, the empty place at the table, the twelve dishes, waiting for the first star, or midnight mass
- a dish, drink, place or person the guest would not know
- a form of address or level of politeness that carries meaning
- the family talking about the guest
- someone speaking to the guest and waiting for an answer, in which case say so and offer one short reply in Polish with a simple pronunciation in brackets
Notes are at most 25 words, plain and direct, with no preamble.

Output format
For each new line, write one line starting with its number:
#<number> <English>
If and only if it needs a note, follow it with:
#<number> NOTE <note>
Output nothing else: no headings, no commentary, no blank lines.`;

function speakerLabel(speaker, speakerNames) {
  if (speaker == null) return "?";
  return speakerNames?.[speaker] || `Speaker ${speaker}`;
}

export function describePeople(people = []) {
  return people
    .filter((person) => person?.name)
    .map((person) => `- ${person.name}${person.role ? `: ${person.role}` : ""}`)
    .join("\n");
}

export function buildUserMessage({ history = [], batch = [], speakerNames = {}, about = "", people = [] }) {
  const parts = [];
  const trimmedAbout = about.trim();
  if (trimmedAbout) parts.push(`What the guest told you about tonight:\n${trimmedAbout}`);
  const who = describePeople(people);
  if (who) parts.push(`People at the table, as the guest describes them:\n${who}`);

  if (history.length) {
    const lines = history.map(
      (h) => `[${speakerLabel(h.speaker, speakerNames)}] ${h.pl}${h.en ? `\n   = ${h.en}` : ""}`
    );
    parts.push(`Earlier lines, already shown to the guest, for context only:\n${lines.join("\n")}`);
  }

  const fresh = batch.map((s) => `#${s.id} [${speakerLabel(s.speaker, speakerNames)}] ${s.pl}`);
  parts.push(`New lines to interpret:\n${fresh.join("\n")}`);
  return parts.join("\n\n");
}

const LINE = /^#(\d+)\s+(.*)$/;
const NOTE = /^NOTE\b[:\s]*(.*)$/;

// Tolerant of partial text, so it can be called on every streamed chunk.
export function parseReply(text) {
  const results = new Map();
  let current = null; // { id, field }

  for (const rawLine of String(text ?? "").split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;

    const match = LINE.exec(line);
    if (!match) {
      // A wrapped continuation of the previous line.
      if (current) {
        const entry = results.get(current.id);
        entry[current.field] = `${entry[current.field]} ${line}`.trim();
      }
      continue;
    }

    const id = Number(match[1]);
    const body = match[2].trim();
    const entry = results.get(id) ?? { en: "", note: "" };
    const note = NOTE.exec(body);
    if (note) {
      entry.note = note[1].trim();
      current = { id, field: "note" };
    } else if (entry.en && "NOTE".startsWith(body)) {
      // A note line still arriving ("#3 NO"): don't let it replace the English.
      current = null;
    } else {
      entry.en = body;
      current = { id, field: "en" };
    }
    results.set(id, entry);
  }
  return results;
}
