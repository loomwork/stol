import { test } from "node:test";
import assert from "node:assert/strict";
import { createSegmenter } from "../src/segments.js";

const orig = (text, speaker = "1", is_final = true) => ({
  text,
  speaker,
  is_final,
  translation_status: "original",
});
const tr = (text, speaker = "1", is_final = true) => ({
  text,
  speaker,
  is_final,
  translation_status: "translation",
});
const END = { text: "<end>", is_final: true };

function harness(options = {}) {
  const closed = [];
  const rough = [];
  let live = null;
  const segmenter = createSegmenter({
    onClose: (s) => closed.push({ ...s }),
    onRough: (s) => rough.push({ id: s.id, rough: s.rough }),
    onLive: (l) => (live = l),
    ...options,
  });
  return { segmenter, closed, rough, live: () => live };
}

test("final tokens from one speaker accumulate and <end> closes the segment", () => {
  const h = harness();
  h.segmenter.push([orig("Gość"), orig(" w"), orig(" dom")]);
  assert.equal(h.closed.length, 0);
  h.segmenter.push([orig("."), END]);
  assert.equal(h.closed.length, 1);
  assert.equal(h.closed[0].pl, "Gość w dom.");
  assert.equal(h.closed[0].speaker, "1");
  assert.equal(h.closed[0].id, 1);
});

test("a speaker change closes the open segment and starts another", () => {
  const h = harness();
  h.segmenter.push([orig("Jedz", "1"), orig(" jedz", "1"), orig("Dziękuję", "2")]);
  assert.equal(h.closed.length, 1);
  assert.equal(h.closed[0].pl, "Jedz jedz");
  h.segmenter.push([END]);
  assert.equal(h.closed.length, 2);
  assert.equal(h.closed[1].speaker, "2");
  assert.equal(h.closed[1].id, 2);
});

test("translation tokens attach to the segment that produced them", () => {
  const h = harness();
  h.segmenter.push([orig("Na zdrowie"), tr("Cheers")]);
  h.segmenter.push([END]);
  assert.equal(h.closed[0].rough, "Cheers");
});

test("translation arriving after close updates the closed segment", () => {
  const h = harness();
  h.segmenter.push([orig("Na zdrowie"), END]);
  h.segmenter.push([tr(" Cheers")]);
  assert.deepEqual(h.rough, [{ id: 1, rough: "Cheers" }]);
});

test("late translation goes to the matching speaker, not the newest segment", () => {
  const h = harness();
  h.segmenter.push([orig("Smacznego", "1"), END, orig("Dziękuję", "2")]);
  h.segmenter.push([tr("Enjoy your meal", "1")]);
  assert.deepEqual(h.rough, [{ id: 1, rough: "Enjoy your meal" }]);
});

test("non-final tokens show in live and never enter the final text", () => {
  const h = harness();
  h.segmenter.push([orig("Wesołych"), orig(" Świąt", "1", false), tr("Merry", "1", false)]);
  assert.deepEqual(h.live(), { speaker: "1", pl: "Wesołych Świąt", rough: "Merry" });
  h.segmenter.push([orig(" Świat", "1", false)]);
  assert.equal(h.live().pl, "Wesołych Świat");
  h.segmenter.push([END]);
  assert.equal(h.closed[0].pl, "Wesołych");
  assert.equal(h.live(), null);
});

test("a long monologue is split at sentence punctuation past maxChars", () => {
  const h = harness({ maxChars: 20 });
  h.segmenter.push([orig("To jest bardzo długie zdanie"), orig(" bez przerwy.")]);
  assert.equal(h.closed.length, 1);
  h.segmenter.push([orig(" I dalej")]);
  assert.equal(h.closed.length, 1);
  assert.equal(h.live().pl, "I dalej");
});

test("a monologue with no punctuation is still split at twice maxChars", () => {
  const h = harness({ maxChars: 10 });
  h.segmenter.push([orig("aaaaaaaaaa"), orig(" bbbbbbbbbb")]);
  assert.equal(h.closed.length, 1);
});

test("empty and whitespace-only segments are never emitted", () => {
  const h = harness();
  h.segmenter.push([END, orig(" "), orig("  "), END]);
  assert.equal(h.closed.length, 0);
});

test("flush closes the open segment and clears live", () => {
  const h = harness();
  h.segmenter.push([orig("Chodź"), orig(" tu", "1", false)]);
  h.segmenter.flush();
  assert.equal(h.closed[0].pl, "Chodź");
  assert.equal(h.live(), null);
});

test("tokens without translation status are treated as speech", () => {
  const h = harness();
  h.segmenter.push([{ text: "Hello there", speaker: "3", is_final: true }, END]);
  assert.equal(h.closed[0].pl, "Hello there");
});
