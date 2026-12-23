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
  const mic = $("replyMic");
  const micLabel = $("replyMicLabel");
  const micStatus = $("replyMicStatus");
  const make = $("replyMake");
  const result = $("replyResult");
  const play = $("replyPlay");
  const error = $("replyError");

  let holding = false; // finger is down on the mic
  let settling = null; // resolves when Soniox has settled the last words
  let heldAt = 0;
  let micReady = Boolean(demo); // the microphone is connected and hearing
  let startedListener = false; // the sheet turned listening on, so it turns it off
  let base = "";
  let heard = "";
  let phrase = null;
  let busy = false;

  // Where microphone words go while the sheet is open and the mic button is up.
  const restingRoute = () => (startedListener ? "discard" : "feed");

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
        if (!holding) setRoute(sheet.open ? restingRoute() : "feed");
      }, 600);
    },
  });

  function showError(message) {
    error.textContent = message;
    error.hidden = !message;
  }

  function renderMic() {
    mic.setAttribute("aria-pressed", String(holding));
    mic.dataset.waiting = String(holding && !micReady);
    if (holding) {
      micLabel.textContent = micReady ? "Listening, let go when done" : "Connecting, keep holding";
    } else {
      micLabel.textContent = "Hold to speak";
    }
  }

  function joined(a, b) {
    return [a, b.trim()].filter(Boolean).join(" ");
  }

  // Tokens from the microphone while the mic button is held or settling.
  function hear(tokens) {
    let tail = "";
    let finished = false;
    for (const token of tokens ?? []) {
      if (!token || typeof token.text !== "string") continue;
      if (token.text === "<fin>") finished = true;
      if (token.translation_status === "translation" || CONTROL_TOKEN.test(token.text)) continue;
      if (token.is_final) heard += token.text;
      else tail += token.text;
    }
    input.value = joined(base, heard + tail);
    if (finished) settling?.done();
  }

  // The listener tells the sheet when the microphone is really on.
  function micState(next) {
    micReady = next === "listening";
    if (sheet.open) renderMic();
  }

  function micError(problem) {
    if (!sheet.open) return;
    holding = false;
    renderMic();
    showError(problem?.message || "The microphone stopped working.");
  }

  // Have the microphone connected before the first press, so no words are lost.
  function warmUp() {
    if (demo || !getSettings().sonioxKey) return;
    if (!listener.isWanted()) {
      startedListener = true;
      setRoute("discard");
      listener.start();
    }
  }

  function press() {
    if (holding || settling) return;
    showError("");
    micStatus.textContent = "";
    if (!demo && !getSettings().sonioxKey) {
      onNeedKeys();
      return;
    }
    speaker.stop();
    if (!demo) {
      warmUp();
      flushFeed();
      setRoute("reply");
    }
    base = input.value.trim();
    heard = "";
    holding = true;
    heldAt = Date.now();
    renderMic();
  }

  async function release() {
    if (!holding) return;
    holding = false;
    renderMic();
    const tooShort = Date.now() - heldAt < 350;

    if (demo) {
      if (tooShort) micStatus.textContent = "Hold the button down while you speak.";
      else input.value = joined(base, "Thank you, everything was delicious");
      return;
    }

    micStatus.textContent = "Writing down what you said";
    // Soniox answers a finalize request with a <fin> marker once every word is settled.
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 3000);
      settling = {
        done: () => {
          clearTimeout(timer);
          resolve();
        },
      };
      listener.finalize();
    });
    settling = null;
    if (holding) return;
    setRoute(sheet.open ? restingRoute() : "feed");
    input.value = joined(base, heard);

    if (heard.trim()) micStatus.textContent = "Check the words above, then make it Polish.";
    else if (tooShort) micStatus.textContent = "Hold the button down while you speak.";
    else if (!micReady) micStatus.textContent = "The microphone was still connecting. Try again.";
    else micStatus.textContent = "Nothing was heard. Hold the button and speak towards the phone.";
  }

  async function makePolish() {
    if (busy) return;
    if (holding || settling) return;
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
    micStatus.textContent = "";
    if (!holding) setRoute(restingRoute());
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
    micStatus.textContent = "";
    renderMic();
    warmUp();
  }

  // Hold to speak: finger down starts, finger up ends.
  mic.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    mic.setPointerCapture?.(event.pointerId);
    press();
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) mic.addEventListener(type, release);
  mic.addEventListener("contextmenu", (event) => event.preventDefault());
  mic.addEventListener("keydown", (event) => {
    if ((event.key === " " || event.key === "Enter") && !event.repeat) {
      event.preventDefault();
      press();
    }
  });
  mic.addEventListener("keyup", (event) => {
    if (event.key === " " || event.key === "Enter") release();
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
    holding = false;
    settling?.done();
    setRoute("feed");
    if (startedListener) {
      startedListener = false;
      await listener.stop();
    }
  });

  renderMic();
  return { open, hear, micState, micError };
}
