// Turns the Soniox token stream into utterances.
//
// Each result from Soniox carries newly final tokens (never repeated) plus the
// current non-final tail (replaced on every result). Original-language tokens
// build the Polish text; translation tokens build the instant rough English.

const SENTENCE_END = /[.!?…]["”')]?\s*$/;
const CONTROL_TOKEN = /^<[a-z_]+>$/;

export function createSegmenter({ onClose, onRough, onLive, maxChars = 220 } = {}) {
  let nextId = 1;
  let open = null;
  let recent = []; // most recent segments, newest last, for attaching translations
  let tail = { speaker: null, pl: "", rough: "" };

  function remember(segment) {
    recent.push(segment);
    if (recent.length > 6) recent.shift();
  }

  function start(speaker) {
    open = { id: nextId++, speaker: speaker ?? null, pl: "", rough: "", closed: false };
    remember(open);
  }

  function close() {
    if (!open) return;
    const segment = open;
    open = null;
    segment.pl = segment.pl.trim();
    segment.rough = segment.rough.trim();
    if (!segment.pl) {
      recent = recent.filter((s) => s !== segment);
      return;
    }
    segment.closed = true;
    onClose?.(segment);
  }

  function translationTarget(speaker) {
    if (!recent.length) return null;
    if (speaker != null) {
      for (let i = recent.length - 1; i >= 0; i--) {
        if (recent[i].speaker === speaker) return recent[i];
      }
    }
    return recent[recent.length - 1];
  }

  function addOriginal(token) {
    const speaker = token.speaker ?? null;
    if (open && speaker != null && open.speaker != null && speaker !== open.speaker) close();
    if (!open) {
      if (!token.text.trim()) return;
      start(speaker);
    }
    if (open.speaker == null) open.speaker = speaker;
    open.pl += token.text;

    const length = open.pl.length;
    if (length >= maxChars * 2 || (length >= maxChars && SENTENCE_END.test(open.pl))) close();
  }

  function addTranslation(token) {
    const target = translationTarget(token.speaker ?? null);
    if (!target) return;
    target.rough += token.text;
    if (target.closed) {
      target.rough = target.rough.trimStart();
      onRough?.(target);
    }
  }

  function push(tokens) {
    const nextTail = { speaker: null, pl: "", rough: "" };

    for (const token of tokens ?? []) {
      if (!token || typeof token.text !== "string") continue;
      const isTranslation = token.translation_status === "translation";

      if (!token.is_final) {
        if (CONTROL_TOKEN.test(token.text)) continue;
        if (isTranslation) nextTail.rough += token.text;
        else {
          nextTail.pl += token.text;
          if (nextTail.speaker == null) nextTail.speaker = token.speaker ?? null;
        }
        continue;
      }

      if (token.text === "<end>") {
        close();
        continue;
      }
      if (CONTROL_TOKEN.test(token.text)) continue;

      if (isTranslation) addTranslation(token);
      else addOriginal(token);
    }

    tail = nextTail;
    onLive?.(live());
  }

  function live() {
    const pl = ((open?.pl ?? "") + tail.pl).trim();
    if (!pl) return null;
    return {
      speaker: open?.speaker ?? tail.speaker,
      pl,
      rough: ((open?.rough ?? "") + tail.rough).trim(),
    };
  }

  // Close whatever is open, for a pause or a dropped connection.
  function flush() {
    tail = { speaker: null, pl: "", rough: "" };
    close();
    onLive?.(null);
  }

  // A new Soniox session numbers speakers from scratch.
  function resetSpeakers() {
    flush();
    recent = [];
  }

  return { push, flush, resetSpeakers, live };
}
