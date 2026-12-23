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
  people: [], // { id, name, role, formal }
};

function loadSettings() {
  try {
    const saved = { ...defaults, ...JSON.parse(localStorage.getItem(STORE) || "{}") };
    if (!Array.isArray(saved.people)) saved.people = [];
    return saved;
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
const assigned = {}; // "epoch:speaker" -> { personId } or { name }

const speakerKey = (speaker) => (speaker == null ? null : `${epoch}:${speaker}`);

const personById = (id) => settings.people.find((person) => person.id === id);

function speakerName(key) {
  if (key == null) return "Someone";
  const who = assigned[key];
  if (who) {
    const name = who.personId ? personById(who.personId)?.name : who.name;
    if (name) return name;
  }
  return `Speaker ${key.split(":")[1]}`;
}

function voiceColor(key) {
  if (key == null) return "";
  const n = Number(key.split(":")[1]) || 0;
  return VOICES[n % VOICES.length];
}

function currentSpeakerNames() {
  const map = {};
  for (const key of Object.keys(assigned)) {
    const [e, speaker] = key.split(":");
    if (Number(e) === epoch) map[speaker] = speakerName(key);
  }
  return map;
}

function refreshNames() {
  for (const row of rows.values()) row.nameEl.textContent = speakerName(row.key);
}

function assignSpeaker(key, who) {
  if (who) assigned[key] = who;
  else delete assigned[key];
  refreshNames();
}

// The saved person who spoke most recently, to preselect in a reply.
function lastSpokenPersonId() {
  const ordered = [...rows.values()];
  for (let i = ordered.length - 1; i >= 0; i--) {
    const id = assigned[ordered[i].key]?.personId;
    if (id && personById(id)) return id;
  }
  return null;
}

// Tapping a speaker label opens a picker of saved people.
let whoKey = null;

function renameSpeaker(key) {
  if (key == null) return;
  whoKey = key;
  const current = assigned[key];
  const list = $("whoPeople");
  list.replaceChildren(
    ...settings.people.map((person) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "person-pick";
      button.setAttribute("aria-pressed", String(current?.personId === person.id));
      const name = document.createElement("span");
      name.className = "person-pick-name";
      name.textContent = person.name;
      button.append(name);
      if (person.role) {
        const role = document.createElement("span");
        role.className = "person-pick-role";
        role.textContent = person.role;
        button.append(role);
      }
      button.addEventListener("click", () => {
        assignSpeaker(whoKey, { personId: person.id });
        $("who").close();
      });
      return button;
    })
  );
  $("whoEmpty").hidden = settings.people.length > 0;
  $("whoName").value = current?.name ?? "";
  $("whoClear").hidden = !current;
  $("who").showModal();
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
    people: settings.people,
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
  getSettings: () => ({
    sonioxKey: settings.sonioxKey,
    // Names help the speech recognition spell people correctly.
    about: [settings.about, ...settings.people.map((person) => person.name)].join("\n"),
  }),
  onTokens: (tokens) => {
    if (route === "feed") segmenter.push(tokens);
    else if (route === "reply") replyPanel.hear(tokens);
    // "discard": the phone is playing a Polish phrase aloud; keep it out of the feed.
  },
  onState: (next) => {
    replyPanel.micState(next);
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
  onError: (error) => {
    replyPanel.micError(error);
    handleError(error);
  },
});

const demo = createDemo({ segmenter, onResult: applyResult, onState: setState });

const replyPanel = createReplyPanel({
  demo: DEMO,
  getSettings: () => settings,
  listener,
  flushFeed: () => segmenter.flush(),
  setRoute: (next) => (route = next),
  recentLines: () => interpreter.recent(),
  getPeople: () => settings.people,
  lastSpokenPersonId,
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

// People editor inside Settings.

function personRow(person) {
  const row = document.createElement("div");
  row.className = "person";
  row.dataset.id = person.id;

  const name = document.createElement("input");
  name.type = "text";
  name.className = "person-name";
  name.placeholder = "Name";
  name.autocomplete = "off";
  name.value = person.name;
  name.setAttribute("aria-label", "Name");

  const role = document.createElement("input");
  role.type = "text";
  role.className = "person-role";
  role.placeholder = "Who they are, e.g. my fiancée's grandmother";
  role.autocomplete = "off";
  role.value = person.role;
  role.setAttribute("aria-label", "Who they are");

  const register = document.createElement("select");
  register.className = "person-register";
  register.setAttribute("aria-label", "How you speak to them");
  for (const [value, label] of [["formal", "Speak politely"], ["casual", "Speak casually"]]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    register.append(option);
  }
  register.value = person.formal ? "formal" : "casual";

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "quiet person-remove";
  remove.textContent = "Remove";
  remove.addEventListener("click", () => row.remove());

  row.append(name, role, register, remove);
  return row;
}

function renderPeopleEditor(people) {
  $("peopleList").replaceChildren(...people.map(personRow));
}

function readPeopleEditor() {
  return [...$("peopleList").querySelectorAll(".person")]
    .map((row) => ({
      id: row.dataset.id,
      name: row.querySelector(".person-name").value.trim().slice(0, 30),
      role: row.querySelector(".person-role").value.trim().slice(0, 80),
      formal: row.querySelector(".person-register").value === "formal",
    }))
    .filter((person) => person.name);
}

$("addPerson").addEventListener("click", () => {
  const id = `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  const row = personRow({ id, name: "", role: "", formal: true });
  $("peopleList").append(row);
  row.querySelector(".person-name").focus();
});

// Speaker picker.

$("whoForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = $("whoName").value.trim().slice(0, 30);
  if (name && whoKey) assignSpeaker(whoKey, { name });
  $("who").close();
});
$("whoClear").addEventListener("click", () => {
  if (whoKey) assignSpeaker(whoKey, null);
  $("who").close();
});
$("whoCancel").addEventListener("click", () => $("who").close());
$("who").addEventListener("click", (event) => {
  if (event.target === $("who")) $("who").close();
});

function openSettings(focusId) {
  fillKeyFields();
  $("claudeWorkspace").value = settings.claudeWorkspace;
  $("model").value = MODELS.some((m) => m.id === settings.model) ? settings.model : MODELS[0].id;
  $("about").value = settings.about;
  renderPeopleEditor(settings.people);
  $("textSize").value = String(settings.textSize);
  $("showPolish").checked = settings.showPolish;
  renderModelHint();
  if (!sheet.open) sheet.showModal();
  if (focusId) $(focusId).focus();
}

// A saved key is never put back on screen: its field is locked and empty.
function fillKeyFields() {
  for (const id of ["sonioxKey", "claudeKey"]) {
    const field = $(id);
    const saved = Boolean(settings[id]);
    field.value = "";
    field.disabled = saved;
    field.placeholder = saved ? "Saved on this device" : "";
  }
  const any = Boolean(settings.sonioxKey || settings.claudeKey);
  $("keysLocked").hidden = !any;
  $("removeKeys").hidden = !any;
}

$("removeKeys").addEventListener("click", async () => {
  if (!window.confirm("Remove both API keys from this device? Listening and replies stop until you enter them again.")) return;
  if (listener.isWanted()) await listener.stop();
  settings = { ...settings, sonioxKey: "", claudeKey: "" };
  saveSettings();
  fillKeyFields();
});
$("openSettings").addEventListener("click", () => openSettings());
$("model").addEventListener("change", renderModelHint);

$("textSize").addEventListener("input", () => {
  document.documentElement.style.setProperty("--size", $("textSize").value);
});

$("settingsForm").addEventListener("submit", () => {
  settings = {
    sonioxKey: settings.sonioxKey || $("sonioxKey").value.trim(),
    claudeKey: settings.claudeKey || $("claudeKey").value.trim(),
    claudeWorkspace: $("claudeWorkspace").value.trim(),
    model: $("model").value,
    about: $("about").value.trim(),
    people: readPeopleEditor(),
    textSize: Number($("textSize").value) || 1,
    showPolish: $("showPolish").checked,
  };
  saveSettings();
  applyDisplaySettings();
  refreshNames();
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
