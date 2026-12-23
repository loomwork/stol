// Canned lines for checking the page without keys or a microphone: open with ?demo.

export const DEMO_SCRIPT = [
  {
    speaker: "1",
    pl: "No siadajcie, siadajcie, bo barszcz wystygnie.",
    rough: "Well sit down, sit down, because the borscht will get cold.",
    en: "Come on, sit down, sit down, the borscht is getting cold.",
  },
  {
    speaker: "2",
    pl: "Gość w dom, Bóg w dom.",
    rough: "Guest in the house, God in the house.",
    en: "A guest in the house is God in the house.",
    note: "Old saying about hospitality: a guest is a blessing. He means you are warmly welcome here.",
  },
  {
    speaker: "1",
    pl: "Najpierw opłatek. Adam, chodź, podzielimy się.",
    rough: "First the wafer. Adam, come, we will share.",
    en: "First the wafer. Adam, come here, let's share it.",
    note: "She is speaking to you. You each break a piece off the other's wafer and trade wishes. Say: Wesołych Świąt (veh-SO-wikh SHVYONT).",
  },
  {
    speaker: "3",
    pl: "A ten to chyba ma dwie lewe ręce do lepienia pierogów.",
    rough: "And this one probably has two left hands for making dumplings.",
    en: "This one's hopeless at folding pierogi, I reckon.",
    note: "Literally \"has two left hands\", meaning clumsy. Fond teasing, most likely about you.",
  },
  {
    speaker: "2",
    pl: "Daj mu spokój, pierwszy raz lepił.",
    rough: "Give him peace, he was making them for the first time.",
    en: "Leave him alone, it was his first time making them.",
  },
];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Plays the script through the real segmenter, then answers the way Claude would.
export function createDemo({ segmenter, onResult, onState }) {
  let playing = false;

  const token = (text, speaker, is_final, translation_status) => ({
    text,
    speaker,
    is_final,
    translation_status,
  });

  async function play() {
    if (playing) return;
    playing = true;
    onState("listening");
    const pending = [];
    let id = 0;

    for (const line of DEMO_SCRIPT) {
      if (!playing) break;
      id += 1;
      const words = line.pl.split(" ");
      for (let i = 1; i <= words.length && playing; i++) {
        segmenter.push([token(words.slice(0, i).join(" "), line.speaker, false, "original")]);
        await wait(170);
      }
      if (!playing) break;
      segmenter.push([
        token(line.pl, line.speaker, true, "original"),
        token(line.rough, line.speaker, true, "translation"),
        { text: "<end>", is_final: true },
      ]);
      const mine = id;
      pending.push(
        wait(1900).then(() => onResult(mine, { en: line.en, note: line.note ?? "", final: true }))
      );
      await wait(1300);
    }
    await Promise.all(pending);
    playing = false;
    onState("idle");
  }

  function stop() {
    playing = false;
    segmenter.flush();
    onState("idle");
  }

  return { play, stop, isPlaying: () => playing };
}
