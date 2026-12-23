import { createSegmenter } from "./segments.js";
import { createInterpreter, MODELS } from "./interpreter.js";
import { createListener } from "./listener.js";
import { createDemo } from "./demo.js";
import { createReplyPanel } from "./replyPanel.js";

const $ = (id) => document.getElementById(id);
const DEMO = new URLSearchParams(location.search).has("demo");
const STORE = "stol.settings";
const VOICES = ["#e2b85e", "#86cfa3", "#f09a8a", "#9db8f2", "#d9a3e0", "#8fd6d2", "#f2c9a0", "#c3d98b"];

const STATUS_TEXT = {
  idle: "Not listening",
  connecting: "Connecting",
  listening: "Listening",
  reconnecting: "Reconnecting",
};

// ---------- settings ----------

const defaults = {
  sonioxKey: "",
  claudeKey: "",
  claudeWorkspace: "",
  model: MODELS[0].id,
  about: "",
  textSize: 1,
  showPolish: true,
};

function loadSettings() {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(STORE) || "{}") };
  } catch {
    return { ...defaults };
  }
}

let settings = loadSettings();

function saveSettings() {
  try {
    localStorage.setItem(STORE, JSON.stringify(settings));
  } catch {
    showNotice("This browser would not save the settings. They will last until the page closes.");
  }
}

function applyDisplaySettings() {
  document.documentElement.style.setProperty("--size", String(settings.textSize));
  document.body.classList.toggle("hide-polish", !settings.showPolish);
}

// ---------- speakers ----------

let epoch = 0; // bumps whenever Soniox starts numbering speakers again
const names = {}; // "epoch:speaker" -> name the guest gave

const speakerKey = (speaker) => (speaker == null ? null : `${epoch}:${speaker}`);

function speakerName(key) {
  if (key == null) return "Someone";
  return names[key] || `Speaker ${key.split(":")[1]}`;
}

function voiceColor(key) {
  if (key == null) return "";
  const n = Number(key.split(":")[1]) || 0;
  return VOICES[n % VOICES.length];
}

function currentSpeakerNames() {
  const map = {};
  for (const [key, name] of Object.entries(names)) {
    const [e, speaker] = key.split(":");
    if (Number(e) === epoch) map[speaker] = name;
  }
  return map;
}

function renameSpeaker(key) {
  if (key == null) return;
  const answer = window.prompt("Who is this?", names[key] || "");
  if (answer == null) return;
  const name = answer.trim().slice(0, 30);
  if (name) names[key] = name;
  else delete names[key];
  for (const row of rows.values()) {
    if (row.key === key) row.nameEl.textContent = speakerName(key);
  }
}

// ---------- feed ----------

const feed = $("feed");
const lines = $("lines");
const liveRow = $("live");
const rows = new Map();
let lastKey; // speaker of the most recent row, for grouping
let unseen = false;

const atBottom = () => feed.scrollHeight - feed.scrollTop - feed.clientHeight < 90;

function keepingPlace(change) {
  const stick = atBottom();
  change();
  if (stick) feed.scrollTop = feed.scrollHeight;
  else {
    unseen = true;
    $("latest").hidden = false;
  }
}

feed.addEventListener("scroll", () => {
  if (atBottom()) {
    unseen = false;
    $("latest").hidden = true;
  }
});

$("latest").addEventListener("click", () => {
  feed.scrollTo({ top: feed.scrollHeight, behavior: "smooth" });
});

function addRow(segment) {
  const key = speakerKey(segment.speaker);
  const li = document.createElement("li");
  li.className = "line";
  li.dataset.state = "rough";
  if (key === lastKey) li.classList.add("same");

  const who = document.createElement("button");
  who.type = "button";
  who.className = "who";
  who.title = "Name this speaker";
  const dot = document.createElement("span");
  dot.className = "dot";
  dot.setAttribute("aria-hidden", "true");
  dot.style.setProperty("--voice", voiceColor(key));
  const nameEl = document.createElement("span");
  nameEl.textContent = speakerName(key);
  who.append(dot, nameEl);
  who.addEventListener("click", () => renameSpeaker(key));

  const en = document.createElement("p");
  en.className = "en";
  en.textContent = segment.rough || "…";

  const note = document.createElement("p");
  note.className = "note";
  note.hidden = true;

  const pl = document.createElement("p");
  pl.className = "pl";
  pl.lang = "pl";
  pl.textContent = segment.pl;

  li.append(who, en, note, pl);
  keepingPlace(() => {
    $("empty").hidden = true;
    lines.append(li);
  });

  rows.set(segment.id, { key, segment, li, nameEl, en, note, state: "rough" });
  lastKey = key;
}

function updateRough(segment) {
  const row = rows.get(segment.id);
  if (!row || row.state !== "rough") return;
  keepingPlace(() => {
    row.en.textContent = segment.rough || "…";
  });
}

function applyResult(id, result) {
  const row = rows.get(id);
  if (!row) return;
  keepingPlace(() => {
    if (result.failed) {
      if (row.state === "done") return;
      row.state = "failed";
      row.li.dataset.state = "failed";
      row.en.textContent = row.segment.rough || "Could not translate this line";
      return;
    }
    row.state = "done";
    row.li.dataset.state = "done";
    row.en.textContent = result.en;
    if (result.note) {
      row.note.textContent = result.note;
      row.note.hidden = false;
    } else if (result.final) {
      row.note.hidden = true;
    }
  });
}

function renderLive(live) {
  keepingPlaceQuiet(() => {
    if (!live) {
      liveRow.hidden = true;
      return;
    }
    const key = speakerKey(live.speaker);
    liveRow.hidden = false;
    liveRow.classList.toggle("same", key === lastKey);
    liveRow.querySelector(".dot").style.setProperty("--voice", voiceColor(key));
    liveRow.querySelector(".name").textContent = speakerName(key);
    liveRow.querySelector(".en").textContent = live.rough;
    liveRow.querySelector(".pl").textContent = live.pl;
    $("empty").hidden = true;
  });
}

// Live text changes many times a second; follow it without raising "Jump to latest".
function keepingPlaceQuiet(change) {
  const stick = atBottom();
  change();
  if (stick) feed.scrollTop = feed.scrollHeight;
}

function addDivider(text) {
  const li = document.createElement("li");
  li.className = "line";
  const p = document.createElement("p");
  p.className = "pl";
  p.textContent = text;
  li.append(p);
  keepingPlace(() => lines.append(li));
  lastKey = undefined;
}

function clearFeed() {
  lines.replaceChildren();
  rows.clear();
  lastKey = undefined;
  liveRow.hidden = true;
  $("empty").hidden = false;
  $("latest").hidden = true;
}

// ---------- status, notice, timer, wake lock ----------

let state = "idle";
let listenedMs = 0;
let tickFrom = 0;
let noticeTimer = null;
let wakeLock = null;

function setState(next) {
  if (state === "listening") listenedMs += Date.now() - tickFrom;
  if (next === "listening") tickFrom = Date.now();
  state = next;
  $("status").dataset.state = next;
  $("statusText").textContent = STATUS_TEXT[next] ?? next;
  const on = next !== "idle";
  $("toggle").setAttribute("aria-pressed", String(on));
  $("toggle").textContent = on ? "Pause listening" : rows.size ? "Resume listening" : "Start listening";
  if (!on) releaseWakeLock();
  renderTimer();
}

function renderTimer() {
  const total = listenedMs + (state === "listening" ? Date.now() - tickFrom : 0);
  const seconds = Math.floor(total / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, "0");
  $("timer").textContent = h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
setInterval(renderTimer, 1000);

function showNotice(message, { sticky = false } = {}) {
  const el = $("notice");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(noticeTimer);
  if (!sticky) noticeTimer = setTimeout(() => (el.hidden = true), 9000);
}

function hideNotice() {
  clearTimeout(noticeTimer);
  $("notice").hidden = true;
}

async function holdWakeLock() {
  if (!("wakeLock" in navigator) || wakeLock) return;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => (wakeLock = null));
  } catch {
    // Low power mode or an older iPhone: the screen may dim, listening still works while it is on.
  }
}

function releaseWakeLock() {
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}

// ---------- wiring ----------

const interpreter = createInterpreter({
  getSettings: () => ({
    claudeKey: settings.claudeKey,
    claudeWorkspace: settings.claudeWorkspace,
    model: settings.model,
    about: settings.about,
    speakerNames: currentSpeakerNames(),
  }),
  onResult: applyResult,
  onError: handleError,
});

const segmenter = createSegmenter({
  onClose: (segment) => {
    addRow(segment);
    if (!DEMO) interpreter.add(segment);
  },
  onRough: updateRough,
  onLive: renderLive,
});

let sessions = 0;
let route = "feed"; // where microphone words go: "feed", "reply" or "discard"

const listener = createListener({
  getSettings: () => ({ sonioxKey: settings.sonioxKey, about: settings.about }),
  onTokens: (tokens) => {
    if (route === "feed") segmenter.push(tokens);
    else if (route === "reply") replyPanel.hear(tokens);
    // "discard": the phone is playing a Polish phrase aloud; keep it out of the feed.
  },
  onState: (next) => {
    if (next === "listening") hideNoticeIfTransient();
    if (next === "idle") segmenter.flush();
    setState(next);
  },
  onSessionRestart: () => {
    segmenter.resetSpeakers();
    sessions += 1;
    if (sessions > 1 && rows.size) {
      epoch += 1;
      addDivider("Reconnected. Speaker numbers may have changed.");
    }
  },
  onError: handleError,
});

const demo = createDemo({ segmenter, onResult: applyResult, onState: setState });

const replyPanel = createReplyPanel({
  demo: DEMO,
  getSettings: () => settings,
  listener,
  flushFeed: () => segmenter.flush(),
  setRoute: (next) => (route = next),
  recentLines: () => interpreter.recent(),
  onNeedKeys: () => {
    showNotice("Add both API keys to use replies.", { sticky: true });
    stickyNotice = true;
    document.getElementById("reply").close();
    openSettings(settings.sonioxKey ? "claudeKey" : "sonioxKey");
  },
});

$("openReply").addEventListener("click", () => replyPanel.open());

let stickyNotice = false;

function hideNoticeIfTransient() {
  if (!stickyNotice) hideNotice();
}

function handleError(error) {
  const needsKey = error.kind === "soniox-key" || error.kind === "claude-key";
  stickyNotice = needsKey || error.kind === "mic";
  if (error.kind === "soniox-key") {
    showNotice("Soniox rejected the API key. Check it in Settings.", { sticky: true });
    openSettings("sonioxKey");
  } else if (error.kind === "claude-key") {
    showNotice("Claude rejected the API key. Check it in Settings. Rough translation continues.", { sticky: true });
  } else if (error.kind === "mic") {
    showNotice(`${error.message} Allow the microphone for this site in Safari, then start again.`, { sticky: true });
  } else {
    showNotice(error.message);
  }
}

$("toggle").addEventListener("click", async () => {
  if (DEMO) {
    if (demo.isPlaying()) demo.stop();
    else demo.play();
    return;
  }
  if (listener.isWanted()) {
    await listener.stop();
    return;
  }
  if (!settings.sonioxKey || !settings.claudeKey) {
    showNotice("Add both API keys to start listening.", { sticky: true });
    stickyNotice = true;
    openSettings(settings.sonioxKey ? "claudeKey" : "sonioxKey");
    return;
  }
  stickyNotice = false;
  hideNotice();
  holdWakeLock();
  listener.start();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (listener.isWanted()) {
    holdWakeLock();
    listener.refresh();
  }
});

// ---------- settings sheet ----------

const sheet = $("settings");

function fillModelSelect() {
  const select = $("model");
  select.replaceChildren(
    ...MODELS.map((m) => {
      const option = document.createElement("option");
      option.value = m.id;
      option.textContent = m.label;
      return option;
    })
  );
}

function renderModelHint() {
  const model = MODELS.find((m) => m.id === $("model").value);
  $("modelHint").textContent = model?.hint ?? "";
}

function openSettings(focusId) {
  $("sonioxKey").value = settings.sonioxKey;
  $("claudeKey").value = settings.claudeKey;
  $("claudeWorkspace").value = settings.claudeWorkspace;
  $("model").value = MODELS.some((m) => m.id === settings.model) ? settings.model : MODELS[0].id;
  $("about").value = settings.about;
  $("textSize").value = String(settings.textSize);
  $("showPolish").checked = settings.showPolish;
  setKeysVisible(false);
  renderModelHint();
  if (!sheet.open) sheet.showModal();
  if (focusId) $(focusId).focus();
}

function setKeysVisible(visible) {
  $("showKeys").checked = visible;
  $("sonioxKey").type = visible ? "text" : "password";
  $("claudeKey").type = visible ? "text" : "password";
}

$("showKeys").addEventListener("change", () => setKeysVisible($("showKeys").checked));
$("openSettings").addEventListener("click", () => openSettings());
$("model").addEventListener("change", renderModelHint);

$("textSize").addEventListener("input", () => {
  document.documentElement.style.setProperty("--size", $("textSize").value);
});

$("settingsForm").addEventListener("submit", () => {
  settings = {
    sonioxKey: $("sonioxKey").value.trim(),
    claudeKey: $("claudeKey").value.trim(),
    claudeWorkspace: $("claudeWorkspace").value.trim(),
    model: $("model").value,
    about: $("about").value.trim(),
    textSize: Number($("textSize").value) || 1,
    showPolish: $("showPolish").checked,
  };
  saveSettings();
  applyDisplaySettings();
  stickyNotice = false;
  hideNotice();
});

// Closing without saving puts the previewed text size back.
sheet.addEventListener("close", applyDisplaySettings);
sheet.addEventListener("click", (event) => {
  if (event.target === sheet) sheet.close();
});

$("clearFeed").addEventListener("click", () => {
  if (!rows.size || window.confirm("Clear everything heard so far?")) {
    clearFeed();
    sheet.close();
    setState(state);
  }
});

// ---------- start ----------

fillModelSelect();
applyDisplaySettings();
setState("idle");
if (DEMO) {
  $("empty").querySelector("p").textContent =
    "Demo mode plays a few sample lines so you can see how the page behaves. No keys or microphone needed.";
} else if (!settings.sonioxKey || !settings.claudeKey) {
  openSettings("sonioxKey");
}
