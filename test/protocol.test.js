import { test } from "node:test";
import assert from "node:assert/strict";
import { buildUserMessage, parseReply } from "../src/protocol.js";

test("parses a single line", () => {
  const r = parseReply("#4 Come on, eat!");
  assert.deepEqual(r.get(4), { en: "Come on, eat!", note: "" });
});

test("parses a line with a note", () => {
  const r = parseReply("#7 Guest in the house, God in the house.\n#7 NOTE Old saying about hospitality.");
  assert.deepEqual(r.get(7), {
    en: "Guest in the house, God in the house.",
    note: "Old saying about hospitality.",
  });
});

test("parses several ids and ignores junk before the first line", () => {
  const r = parseReply("Sure, here you go:\n#1 Hello\n\n#2 Sit down\n#2 NOTE: Said to you.");
  assert.equal(r.size, 2);
  assert.equal(r.get(1).en, "Hello");
  assert.equal(r.get(2).note, "Said to you.");
});

test("handles partial streamed text", () => {
  assert.equal(parseReply("#3 Pass the").get(3).en, "Pass the");
  assert.equal(parseReply("#3 Pass the salt\n#3 NO").get(3).en, "Pass the salt");
  assert.equal(parseReply("#").size, 0);
  assert.equal(parseReply("").size, 0);
});

test("joins a wrapped continuation line onto the previous entry", () => {
  const r = parseReply("#5 One\ntwo\n#5 NOTE first\nsecond");
  assert.deepEqual(r.get(5), { en: "One two", note: "first second" });
});

test("user message carries names, context and numbered new lines", () => {
  const text = buildUserMessage({
    about: "Wigilia at her parents'",
    history: [{ speaker: "1", pl: "Siadajcie", en: "Sit down, everyone" }],
    batch: [
      { id: 9, speaker: "2", pl: "Kto chce barszczu?" },
      { id: 10, speaker: null, pl: "Ja!" },
    ],
    speakerNames: { 1: "Babcia" },
  });
  assert.match(text, /Wigilia at her parents'/);
  assert.match(text, /\[Babcia\] Siadajcie\n {3}= Sit down, everyone/);
  assert.match(text, /#9 \[Speaker 2\] Kto chce barszczu\?/);
  assert.match(text, /#10 \[\?\] Ja!/);
});

test("user message omits empty sections", () => {
  const text = buildUserMessage({ batch: [{ id: 1, speaker: "1", pl: "Cześć" }] });
  assert.equal(text, "New lines to interpret:\n#1 [Speaker 1] Cześć");
});

test("user message lists the people the guest described", () => {
  const text = buildUserMessage({
    people: [
      { id: "a", name: "Halina", role: "my fiancée's grandmother", formal: true },
      { id: "b", name: "Marek", role: "", formal: false },
      { id: "c", name: "", role: "nobody" },
    ],
    batch: [{ id: 1, speaker: "1", pl: "Cześć" }],
  });
  assert.match(text, /People at the table, as the guest describes them:\n- Halina: my fiancée's grandmother\n- Marek\n\nNew lines/);
});
