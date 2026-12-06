import type { } from "node"; // ensure file is treated as a module

const test = require("node:test");
const assert = require("node:assert/strict");

const { insertFields, cleanGloss } = require("../../../scripts/gloss-content.ts");
const { glossKey, glossSentence, glossWords } = require("../data/glossText.ts");

test("the glossed sentence is a cloze with its gap filled, or the answer", () => {
  const cloze = { exerciseType: "cloze_sentence" };
  assert.equal(glossSentence({ ...cloze, prompt: "Ahorro ___ en el tren.", correctAnswer: "tiempo" }), "Ahorro tiempo en el tren.");
  assert.equal(glossSentence({ ...cloze, prompt: "Cloze: Врач сказал мне ___ больше воды.", correctAnswer: "пить" }), "Врач сказал мне пить больше воды.");
  assert.equal(
    glossSentence({ ...cloze, prompt: "Fill in the blank: Мне нужно ___ к экзамену. (I need to prepare for the exam.)", correctAnswer: "подготовиться" }),
    "Мне нужно подготовиться к экзамену."
  );
  assert.equal(glossSentence({ exerciseType: "mc_sentence", prompt: "Choose the correct form: I see ___ (the cat).", correctAnswer: "Я вижу кошку." }), "Я вижу кошку.");
  assert.equal(glossSentence({ prompt: "Say: Good morning.", correctAnswer: "¡Buenos días!" }), "¡Buenos días!");
  assert.equal(glossSentence({ exerciseType: "multiple_choice", correctAnswer: "time" }), "");
  assert.deepEqual(glossWords("¡Buenos días! Buenos amigos."), ["buenos", "días", "amigos"]);
  assert.equal(glossKey("«Qu'est-ce"), "qu'est-ce");
});

test("a gloss keeps only the sentence's words, in order, and drops empty or long ones", () => {
  const gloss = cleanGloss(["ahorro", "tiempo"], {
    translation: " I save time. ",
    words: [
      { word: "Tiempo", gloss: "time" },
      { word: "ahorro", gloss: "I save" },
      { word: "extra", gloss: "not in the sentence" },
      { word: "tiempo", gloss: "a second answer" }
    ]
  });
  assert.deepEqual(gloss, { translation: "I save time.", glossary: { ahorro: "I save", tiempo: "time" } });
  assert.equal(cleanGloss(["hola"], { translation: "Hi", words: [{ word: "hola", gloss: "" }] }), null);
});

test("new fields go into the item's own text, and the rest of the file is untouched", () => {
  const raw = [
    "[",
    "  {",
    '    "id": "es-1",',
    '    "hints": ["a { brace", "a \\"quote\\""],',
    '    "correctAnswer": "Ahorro tiempo."',
    "  },",
    '  { "id": "es-2", "correctAnswer": "Hola." },',
    "  {",
    '    "id": "es-3",',
    '    "correctAnswer": "Gracias.",',
    '    "translation": "Thanks."',
    "  }",
    "]",
    ""
  ].join("\n");
  const out = insertFields(raw, [
    { index: 0, translation: "I save time.", glossary: { ahorro: "I save", tiempo: "time" } },
    { index: 1, translation: "Hello.", glossary: { hola: "hello" } },
    { index: 2, glossary: { gracias: "thanks" } }
  ]);
  const items = JSON.parse(out);
  assert.deepEqual(items[0].wordGlossary, { ahorro: "I save", tiempo: "time" });
  assert.equal(items[0].translation, "I save time.");
  assert.equal(items[1].translation, "Hello.");
  assert.equal(items[2].translation, "Thanks.");
  assert.deepEqual(items[2].wordGlossary, { gracias: "thanks" });
  assert.ok(out.startsWith('[\n  {\n    "id": "es-1",\n    "hints": ["a { brace", "a \\"quote\\""],\n'));
  assert.ok(out.includes('    "translation": "I save time.",\n    "wordGlossary": {\n      "ahorro": "I save",\n      "tiempo": "time"\n    }\n  },'));
  assert.ok(out.includes('{ "id": "es-2", "correctAnswer": "Hola.", "translation": "Hello.", "wordGlossary": { "hola": "hello" } },'));
  assert.ok(out.endsWith("  }\n]\n"));
});

test("the word cache takes the meaning most exercises give a word", () => {
  const { glossaryMeanings } = require("../data.ts");
  const course = {
    spanish: {
      travel: [
        { id: "a", wordGlossary: { por: "please", favor: "please" } },
        { id: "b", wordGlossary: { Por: "for" } },
        { id: "c", wordGlossary: { por: "for", tren: "train" } },
        { id: "d", wordGlossary: { tren: "" } }
      ]
    },
    italian: { travel: [{ id: "e", wordGlossary: { per: "for" } }] }
  };
  const meanings = glossaryMeanings(course);
  const meaning = (language: string, word: string) =>
    meanings.find((entry: any) => entry.language === language && entry.word === word)?.translation;
  assert.equal(meaning("spanish", "por"), "for");
  assert.equal(meaning("spanish", "favor"), "please");
  assert.equal(meaning("spanish", "tren"), "train");
  assert.equal(meaning("italian", "per"), "for");
  assert.equal(meanings.length, 4);
});

test("new fields use the file's own line endings", () => {
  const raw = '[\r\n  {\r\n    "id": "es-1",\r\n    "correctAnswer": "Hola."\r\n  }\r\n]\r\n';
  const out = insertFields(raw, [{ index: 0, translation: "Hello.", glossary: { hola: "hello" } }]);
  assert.equal(out.replace(/\r\n/g, "").includes("\n"), false);
  assert.deepEqual(JSON.parse(out)[0].wordGlossary, { hola: "hello" });
});

test("a word written without its accents still counts, unless two words of the sentence match it", () => {
  const gloss = cleanGloss(["cuánto", "tiempo", "qué", "que"], {
    translation: "How long?",
    words: [
      { word: "cuanto", gloss: "how much" },
      { word: "tiempo", gloss: "time" },
      { word: "que", gloss: "that" }
    ]
  });
  assert.deepEqual(gloss.glossary, { cuánto: "how much", tiempo: "time", que: "that" });
});

test("a filled glossary replaces the item's old one in place", () => {
  const raw = '[\n  {\n    "id": "es-1",\n    "wordGlossary": {\n      "tiempo": "time"\n    },\n    "level": "a1"\n  }\n]\n';
  const out = insertFields(raw, [{ index: 0, glossary: { cuánto: "how much", tiempo: "time" }, replace: true }]);
  assert.equal(
    out,
    '[\n  {\n    "id": "es-1",\n    "wordGlossary": {\n      "cuánto": "how much",\n      "tiempo": "time"\n    },\n    "level": "a1"\n  }\n]\n'
  );
});
