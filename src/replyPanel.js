// The reply sheet: say or type English, get a Polish phrase, play it, reset.
// Nothing here ever reaches the conversation feed.

import { composeReply } from "./reply.js";
import { createSpeaker } from "./speech.js";

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const CONTROL_TOKEN = /^<[a-z_]+>$/;

const DEMO_PHRASE = {
  pl: "Dziękuję, wszystko było pyszne.",
  say: "jen-KOO-yeh, FSHIST-ko BI-wo PISH-neh",
  means: "Thank you, everything was delicious.",
};

export function createReplyPanel({
  demo,
  getSettings,
  listener,
  flushFeed,
  setRoute,
  recentLines,
  onNeedKeys,
  getPeople,
  lastSpokenPersonId,
}) {
  const sheet = $("reply");
  const input = $("replyInput");
  const dictate = $("replyDictate");
  const make = $("replyMake");
  const result = $("replyResult");
  const play = $("replyPlay");
  const error = $("replyError");

  let dictating = false;
  let startedListener = false;
  let base = "";
  let heard = "";
  let phrase = null;
  let busy = false;

  const speaker = createSpeaker({
    getSonioxKey: () => (demo ? "" : getSettings().sonioxKey),
    // Keep the phone's own voice out of the feed while it plays.
    onStart: () => {
      flushFeed();
      setRoute("discard");
      play.textContent = "Playing";
    },
    onEnd: () => {
      play.textContent = "Play it again";
      setTimeout(() => {
        if (!dictating) setRoute("feed");
      }, 600);
    },
  });

  function showError(message) {
    error.textContent = message;
    error.hidden = !message;
  }

  function renderDictate() {
    dictate.setAttribute("aria-pressed", String(dictating));
    dictate.textContent = dictating ? "Stop, I'm done" : "Say it in English";
  }

  function joined(a, b) {
    return [a, b.trim()].filter(Boolean).join(" ");
  }

  // Tokens from the microphone while the guest is dictating.
  function hear(tokens) {
    let tail = "";
    for (const token of tokens ?? []) {
      if (!token || typeof token.text !== "string") continue;
      if (token.translation_status === "translation" || CONTROL_TOKEN.test(token.text)) continue;
      if (token.is_final) heard += token.text;
      else tail += token.text;
    }
    input.value = joined(base, heard + tail);
  }

  async function startDictation() {
    showError("");
    if (demo) {
      input.value = "Thank you, everything was delicious";
      return;
    }
    const settings = getSettings();
    if (!settings.sonioxKey) {
      onNeedKeys();
      return;
    }
    speaker.stop();
    startedListener = !listener.isWanted();
    flushFeed();
    base = input.value.trim();
    heard = "";
    dictating = true;
    setRoute("reply");
    renderDictate();
    if (startedListener) listener.start();
  }

  async function stopDictation() {
    if (!dictating) return;
    listener.finalize();
    await wait(700);
    dictating = false;
    setRoute("feed");
    renderDictate();
    if (startedListener) {
      startedListener = false;
      await listener.stop();
    }
  }

  async function makePolish() {
    if (busy) return;
    if (dictating) await stopDictation();
    const english = input.value.trim();
    showError("");
    if (!english) {
      input.focus();
      return;
    }
    const settings = getSettings();
    if (!demo && !settings.claudeKey) {
      onNeedKeys();
      return;
    }

    busy = true;
    make.disabled = true;
    make.textContent = "Working on it";
    try {
      phrase = demo
        ? await wait(700).then(() => DEMO_PHRASE)
        : await composeReply({
            claudeKey: settings.claudeKey,
            claudeWorkspace: settings.claudeWorkspace,
            model: settings.model,
            english,
            ...audience(),
            about: settings.about,
            recent: recentLines(),
          });
      renderPhrase();
    } catch (failure) {
      showError(failure?.message || "Something went wrong. Try again.");
    } finally {
      busy = false;
      make.disabled = false;
      make.textContent = "Make it Polish";
    }
  }

  function renderPhrase() {
    $("replyPl").textContent = phrase.pl;
    $("replySay").textContent = phrase.say;
    $("replyMeans").textContent = phrase.means ? `This says: ${phrase.means}` : "";
    result.hidden = false;
    play.textContent = "Getting the audio ready";
    play.disabled = true;
    const current = phrase;
    speaker.prepare(phrase.pl).then((ready) => {
      if (phrase !== current) return;
      if (ready || speaker.phoneVoiceAvailable()) {
        play.disabled = false;
        play.textContent = "Play it";
      } else {
        play.textContent = "Audio is not available";
      }
    });
    sheet.scrollTop = sheet.scrollHeight;
  }

  function reset() {
    speaker.reset();
    phrase = null;
    input.value = "";
    result.hidden = true;
    showError("");
    if (!dictating) setRoute("feed");
    input.focus({ preventScroll: true });
  }

  // Who the reply is for: a saved person, or just a level of politeness.
  function audience() {
    const value = $("replyTo").value;
    if (value.startsWith("person:")) {
      const person = getPeople().find((p) => p.id === value.slice(7));
      if (person) {
        return { formal: person.formal, to: person.role ? `${person.name} (${person.role})` : person.name };
      }
    }
    return { formal: value !== "casual", to: "" };
  }

  function fillAudience() {
    const select = $("replyTo");
    const previous = select.value;
    const options = [
      ...getPeople().map((person) => [`person:${person.id}`, person.name]),
      ["formal", getPeople().length ? "Someone else, politely" : "An elder, politely"],
      ["casual", getPeople().length ? "Someone else, casually" : "Family my age, casually"],
    ];
    select.replaceChildren(
      ...options.map(([value, label]) => {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        return option;
      })
    );
    const last = lastSpokenPersonId();
    const wanted = last ? `person:${last}` : previous;
    select.value = options.some(([value]) => value === wanted) ? wanted : "formal";
  }

  function open() {
    fillAudience();
    if (!sheet.open) sheet.showModal();
  }

  // Stopping goes straight on to the Polish phrase; no second tap.
  dictate.addEventListener("click", async () => {
    if (!dictating) {
      startDictation();
      return;
    }
    await stopDictation();
    if (input.value.trim()) makePolish();
  });
  make.addEventListener("click", makePolish);
  $("replyReset").addEventListener("click", reset);
  $("replyClose").addEventListener("click", () => sheet.close());
  play.addEventListener("click", () => {
    if (!phrase) return;
    if (!speaker.play(phrase.pl)) showError("This phone could not play the audio. Read it from the screen.");
  });
  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) sheet.close();
  });
  sheet.addEventListener("close", async () => {
    speaker.stop();
    await stopDictation();
    setRoute("feed");
  });

  renderDictate();
  return { open, hear };
}
