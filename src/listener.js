// Microphone capture and live Polish transcription through Soniox.

import { SonioxClient, AuthError, isRetriableError } from "@soniox/client";

const RESTART_DELAY_MS = 1500;

export function createListener({ getSettings, onTokens, onState, onSessionRestart, onError }) {
  let recording = null;
  let wanted = false;
  let restartTimer = null;

  function config(settings) {
    const terms = settings.about
      .split(/[\n,;]+/)
      .map((t) => t.trim())
      .filter((t) => t && t.length <= 40)
      .slice(0, 40);

    return {
      model: "stt-rt-v6",
      language_hints: ["pl", "en"],
      enable_speaker_diarization: true,
      enable_endpoint_detection: true,
      max_endpoint_delay_ms: 1500,
      translation: { type: "one_way", target_language: "en" },
      context: {
        general: [
          { key: "setting", value: "Polish family Christmas Eve dinner, several people talking at a table" },
        ],
        ...(terms.length ? { terms } : {}),
      },
      auto_reconnect: true,
      max_reconnect_attempts: 6,
      reconnect_base_delay_ms: 1000,
    };
  }

  function begin() {
    const settings = getSettings();
    // The key is the guest's own, typed into their own phone and kept there.
    const client = new SonioxClient({ api_key: settings.sonioxKey });
    const current = client.realtime.record(config(settings));
    recording = current;

    current.on("result", (result) => onTokens?.(result.tokens));
    current.on("session_restart", () => onSessionRestart?.());
    current.on("reconnecting", () => onState?.("reconnecting"));
    current.on("reconnected", () => onState?.("listening"));
    current.on("state_change", ({ new_state }) => {
      if (recording !== current) return;
      if (new_state === "recording") onState?.("listening");
      else if (new_state === "starting" || new_state === "connecting") onState?.("connecting");
    });
    current.on("error", (error) => {
      if (recording !== current) return;
      recording = null;
      handleFailure(error);
    });
  }

  function handleFailure(error) {
    if (!wanted) return;
    if (error instanceof AuthError) {
      wanted = false;
      onError?.({ kind: "soniox-key", message: "Soniox rejected the API key." });
      onState?.("idle");
      return;
    }
    const name = error?.name ?? "";
    if (name === "AudioPermissionError" || name === "NotAllowedError") {
      wanted = false;
      onError?.({ kind: "mic", message: "Microphone access is blocked for this page." });
      onState?.("idle");
      return;
    }
    if (name === "AudioUnavailableError" || name === "AudioDeviceError") {
      wanted = false;
      onError?.({ kind: "mic", message: "No microphone is available to this page." });
      onState?.("idle");
      return;
    }
    // Session length cap, a dropped network or anything else transient: start a fresh session.
    onState?.("reconnecting");
    if (!isRetriableError(error)) {
      onError?.({ kind: "soniox", message: error?.message || "Listening stopped. Starting again." });
    }
    clearTimeout(restartTimer);
    restartTimer = setTimeout(() => {
      if (wanted && !recording) begin();
    }, RESTART_DELAY_MS);
  }

  function start() {
    if (wanted) return;
    wanted = true;
    onState?.("connecting");
    begin();
  }

  async function stop() {
    wanted = false;
    clearTimeout(restartTimer);
    const current = recording;
    recording = null;
    onState?.("idle");
    if (!current) return;
    try {
      await current.stop();
    } catch {
      current.cancel?.();
    }
  }

  // Coming back from the lock screen or another app: the connection is likely stale.
  function refresh() {
    if (!wanted) return;
    if (!recording) {
      begin();
      return;
    }
    try {
      recording.reconnect();
    } catch {
      // Not in a state that can reconnect; the error handler restarts it if it failed.
    }
  }

  // Ask Soniox to settle the words heard so far, for the end of a dictated reply.
  function finalize() {
    try {
      recording?.finalize();
    } catch {
      // Not recording yet; nothing to settle.
    }
  }

  return { start, stop, refresh, finalize, isWanted: () => wanted };
}
