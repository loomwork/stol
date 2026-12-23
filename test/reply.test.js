import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReplyMessage, parseReplyPhrase } from "../src/reply.js";

test("parses the three reply lines", () => {
  const r = parseReplyPhrase("PL: Dziękuję bardzo.\nSAY: jen-KOO-yeh BAR-dzo\nMEANS: Thank you very much.");
  assert.deepEqual(r, { pl: "Dziękuję bardzo.", say: "jen-KOO-yeh BAR-dzo", means: "Thank you very much." });
});

test("tolerates extra text, spacing and case", () => {
  const r = parseReplyPhrase("Here you go:\n pl :  Na zdrowie!\n\nsay: na ZDRO-vyeh");
  assert.equal(r.pl, "Na zdrowie!");
  assert.equal(r.say, "na ZDRO-vyeh");
  assert.equal(r.means, "");
});

test("returns an empty phrase for unusable text", () => {
  assert.deepEqual(parseReplyPhrase("sorry"), { pl: "", say: "", means: "" });
  assert.deepEqual(parseReplyPhrase(undefined), { pl: "", say: "", means: "" });
});

test("reply message carries register, notes and recent lines", () => {
  const text = buildReplyMessage({
    english: " Could I have a little more? ",
    formal: true,
    about: "I'm Sam",
    recent: [{ pl: "Chcesz jeszcze?", en: "Do you want more?" }],
  });
  assert.match(text, /I'm Sam/);
  assert.match(text, /- Chcesz jeszcze\? \(Do you want more\?\)/);
  assert.match(text, /Register: formal/);
  assert.match(text, /The guest wants to say:\nCould I have a little more\?$/);
});

test("reply message is minimal without notes or history", () => {
  assert.equal(
    buildReplyMessage({ english: "Thanks", formal: false }),
    "Register: casual\n\nThe guest wants to say:\nThanks"
  );
});

test("reply message names who the guest is speaking to", () => {
  const text = buildReplyMessage({ english: "Thanks", formal: true, to: "Halina (my fiancée's grandmother)" });
  assert.match(text, /The guest is speaking to: Halina \(my fiancée's grandmother\)\n\nRegister: formal/);
});
