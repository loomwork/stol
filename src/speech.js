// Speaks a Polish phrase aloud. Soniox generates the audio ahead of the tap, so
// the tap itself can start playback at once, which iPhone Safari requires.
// If Soniox speech is unavailable, the phone's own Polish voice is used.

import { SonioxClient } from "@soniox/client";

const VOICE = "Adrian";

export function createSpeaker({ getSonioxKey, onStart, onEnd }) {
  const player = new Audio();
  player.preload = "auto";
  let prepared = { text: "", url: "" };
  let preparing = null;

  player.addEventListener("ended", () => onEnd?.());
  player.addEventListener("error", () => onEnd?.());

  function release() {
    if (prepared.url) URL.revokeObjectURL(prepared.url);
    prepared = { text: "", url: "" };
  }

  async function generate(text) {
    const client = new SonioxClient({ api_key: getSonioxKey() });
    const stream = await client.realtime.tts({
      model: "tts-rt-v2",
      language: "pl",
      voice: VOICE,
      audio_format: "mp3",
    });
    stream.sendText(text, { end: true });
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    if (!chunks.length) throw new Error("No audio came back");
    return URL.createObjectURL(new Blob(chunks, { type: "audio/mpeg" }));
  }

  // Resolves true when Soniox audio is ready, false when only the phone's voice is available.
  function prepare(text) {
    release();
    if (!getSonioxKey()) return Promise.resolve(false);
    const mine = generate(text).then(
      (url) => {
        if (preparing !== mine) {
          URL.revokeObjectURL(url);
          return false;
        }
        prepared = { text, url };
        return true;
      },
      () => false
    );
    preparing = mine;
    return mine;
  }

  const phoneVoiceAvailable = () => "speechSynthesis" in window;

  // Call directly from a tap.
  function play(text) {
    if (prepared.url && prepared.text === text) {
      player.src = prepared.url;
      player.currentTime = 0;
      onStart?.();
      player.play().catch(() => {
        onEnd?.();
        playWithPhoneVoice(text);
      });
      return true;
    }
    return playWithPhoneVoice(text);
  }

  function playWithPhoneVoice(text) {
    if (!phoneVoiceAvailable()) return false;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "pl-PL";
    utterance.rate = 0.9;
    const voice = speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith("pl"));
    if (voice) utterance.voice = voice;
    utterance.onend = () => onEnd?.();
    utterance.onerror = () => onEnd?.();
    onStart?.();
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
    return true;
  }

  function stop() {
    player.pause();
    if (phoneVoiceAvailable()) speechSynthesis.cancel();
  }

  function reset() {
    stop();
    preparing = null;
    release();
  }

  return { prepare, play, stop, reset, phoneVoiceAvailable };
}
