// Writes context-aware translations into the course content: for each item, an English
// `translation` of its sentence and a `wordGlossary` with what each word means in that
// sentence. Without them the apps look words up one at a time in a dictionary, which gives
// "tiempo" as "weather" in "ahorrar tiempo".
//
// Gemini writes them, a batch of items per request. Only missing fields are added: an item
// that already has a translation keeps it, and one with a glossary is skipped, so a run that
// stops can be started again. The fields are inserted into each item's own text, so the
// rest of every file stays exactly as it was and the diff shows only what was added.
//
// Usage (GEMINI_API_KEY in the environment or server/.env; GLOSS_MODEL picks another model):
//   npm run gloss:content -- --lang=spanish --category=food_cooking --dry-run --limit=10
//   npm run gloss:content -- --lang=spanish
//   npm run gloss:content                       every course but English
//
//   --dry-run     print what would be added, write nothing
//   --limit=N     at most N items in this run
//   --batch=N     items per request (default 15)
//   --fill        ask again for items whose glossary misses words of their sentence, and add
//                 only those words (the model sometimes drops a word or its accents)
//   --models      list the Gemini models the key can use for text, and stop
//
// Then check the result with `npm run lint:content -- --rule=glossary-word-missing`.

const fs = require("node:fs");
const path = require("node:path");
const { CONTENT_DIR } = require("../server/src/paths.ts");

// The key can live in server/.env, as it does for the server.
require("dotenv").config({ path: path.join(__dirname, "..", "server", ".env"), quiet: true });
const { glossKey, glossSentence, glossWords } = require("../server/src/data/glossText.ts");

const API_URL = "https://generativelanguage.googleapis.com/v1beta/models";
// An alias Google moves to its newest Flash-Lite model.
const DEFAULT_MODEL = "gemini-flash-lite-latest";
const MAX_GLOSS_LENGTH = 60;
const PAUSE_MS = 1000;
const MAX_RETRIES = 5;

type Item = Record<string, any>;
type Gloss = { translation: string; glossary: Record<string, string> };
// `replace` swaps an item's existing glossary for `glossary` instead of adding one.
type Edit = { index: number; translation?: string; glossary: Record<string, string>; replace?: boolean };

function parseArgs(argv: string[]) {
  const value = (name: string) => argv.find((arg) => arg.startsWith(`--${name}=`))?.split("=")[1];
  return {
    lang: value("lang"),
    category: value("category"),
    dryRun: argv.includes("--dry-run"),
    fill: argv.includes("--fill"),
    limit: Number(value("limit")) || Infinity,
    batch: Number(value("batch")) || 15
  };
}

function languageLabel(language: string): string {
  return language.charAt(0).toUpperCase() + language.slice(1);
}

// The words of an item's sentence that its glossary has no meaning for.
function missingWords(item: Item): string[] {
  const glossary = item.wordGlossary || {};
  return glossWords(glossSentence(item)).filter((word) => !(word in glossary));
}

function needsGloss(item: Item, fill: boolean): boolean {
  if (!glossSentence(item)) return false;
  return fill ? Boolean(item.wordGlossary) && missingWords(item).length > 0 : !item.wordGlossary;
}

// A word without its accents, for matching one the model wrote without them ("cuanto").
function withoutAccents(word: string): string {
  return word.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function instructions(language: string): string {
  const label = languageLabel(language);
  return [
    `You write learner aids for an English speaker's ${label} course.`,
    `Each item has a ${label} sentence and its words (lowercase, punctuation removed).`,
    "For each item return:",
    '- "translation": a natural English translation of the whole sentence.',
    '- "words": for every listed word, what it means in English as used in this sentence, in one to four words.',
    "",
    "A learner taps one word and reads its gloss, so each gloss must make sense in this sentence:",
    "1. Words that only mean something together get the meaning of the whole expression, each of them, never a",
    '   word-by-word rendering: "у" and "меня" in "у меня болит" are both "I have / my", not "at" and "me";',
    '   "потому" and "что" are both "because"; "перед", "тем" and "как" in "перед тем, как" are all "before";',
    '   "por" and "favor" are both "please"; "il" and "y" in "il y a" are both "there is"; "es" and "gibt" in',
    '   "es gibt" are both "there is". The same goes for prepositions and adverbs of several words: "antes" and',
    '   "de" in "antes de" are both "before" (not "of"), "a" and "menudo" are both "often", "sin" and "embargo" are',
    '   both "however", "à" and "cause" and "de" in "à cause de" are all "because of", "trotz" stays "despite".',
    '2. A verb form gets its person and tense as used here ("comimos": "we ate", "вызовите": "call (please)").',
    '3. A pronoun or noun gets its role here ("её" as an object is "her"; "мне нравится": "мне" is "I (like)").',
    '4. An article, particle or preposition gets its job here ("the", "to", "since").',
    "Write US English (theater, color). Keep names as they are.",
    "Use exactly the ids and words given."
  ].join("\n");
}

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          id: { type: "STRING" },
          translation: { type: "STRING" },
          words: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: { word: { type: "STRING" }, gloss: { type: "STRING" } },
              required: ["word", "gloss"]
            }
          }
        },
        required: ["id", "translation", "words"]
      }
    }
  },
  required: ["items"]
};

// One request for a batch of items. Waits and tries again when Gemini is rate limited.
async function requestGlosses(language: string, batch: Array<{ id: string; sentence: string; words: string[] }>) {
  const apiKey = String(process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set");
  const model = String(process.env.GLOSS_MODEL || DEFAULT_MODEL).trim();
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(`${API_URL}/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instructions(language) }] },
        contents: [{ role: "user", parts: [{ text: JSON.stringify(batch) }] }],
        generationConfig: { responseMimeType: "application/json", responseSchema: RESPONSE_SCHEMA, temperature: 0.2 }
      })
    });
    if ((response.status === 429 || response.status >= 500) && attempt < MAX_RETRIES) {
      const wait = Number(response.headers.get("retry-after")) * 1000 || 15000 * attempt;
      console.warn(`  Gemini answered ${response.status}; waiting ${Math.round(wait / 1000)} s`);
      await sleep(wait);
      continue;
    }
    if (!response.ok) {
      throw new Error(`Gemini error ${response.status}: ${(await response.text()).slice(0, 300)}`);
    }
    const payload = (await response.json()) as any;
    const text = (payload.candidates?.[0]?.content?.parts || []).map((part: any) => part.text || "").join("");
    return (JSON.parse(text).items || []) as Array<{ id: string; translation: string; words: Array<{ word: string; gloss: string }> }>;
  }
}

// Keeps only what fits the item: a gloss for each of its words, short and not empty, in the
// sentence's order. A word written without its accents counts as the sentence's word when only
// one word of the sentence matches it that way.
function cleanGloss(words: string[], answer: { translation: string; words: Array<{ word: string; gloss: string }> }): Gloss | null {
  const sentenceWords = new Set(words);
  const byBareWord = new Map<string, string[]>();
  for (const word of words) {
    const bare = withoutAccents(word);
    byBareWord.set(bare, [...(byBareWord.get(bare) || []), word]);
  }
  const byWord = new Map<string, string>();
  for (const entry of answer.words || []) {
    let word = glossKey(String(entry.word || ""));
    if (!sentenceWords.has(word)) {
      const matches = byBareWord.get(withoutAccents(word)) || [];
      if (matches.length === 1) word = matches[0];
    }
    const gloss = String(entry.gloss || "").trim();
    if (word && gloss && gloss.length <= MAX_GLOSS_LENGTH && !byWord.has(word)) byWord.set(word, gloss);
  }
  const glossary: Record<string, string> = {};
  for (const word of words) if (byWord.has(word)) glossary[word] = byWord.get(word) as string;
  const translation = String(answer.translation || "").trim();
  if (!translation || !Object.keys(glossary).length) return null;
  return { translation, glossary };
}

// Where each item of the file's top-level array starts and ends in the text.
function itemSpans(raw: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let start = -1;
  for (let i = 0; i < raw.length; i += 1) {
    const char = raw[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{" || char === "[") {
      depth += 1;
      if (char === "{" && depth === 2) start = i;
    } else if (char === "}" || char === "]") {
      if (char === "}" && depth === 2) spans.push([start, i]);
      depth -= 1;
    }
  }
  return spans;
}

// Adds the new fields at the end of each edited item, indented like its other fields and
// with the file's own line endings (CRLF in a Windows checkout).
function insertFields(raw: string, edits: Edit[]): string {
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  return insertFieldsLf(raw.replace(/\r\n/g, "\n"), edits).replace(/\n/g, eol);
}

function insertFieldsLf(raw: string, edits: Edit[]): string {
  const spans = itemSpans(raw);
  let out = raw;
  for (const edit of [...edits].sort((a, b) => b.index - a.index)) {
    const [start, end] = spans[edit.index];
    const body = out.slice(start, end);
    const lastField = start + body.trimEnd().length;
    const multiline = body.includes("\n");
    const indent = multiline ? (/\n([ \t]+)"/.exec(body)?.[1] ?? "  ") : "";
    const closing = multiline ? out.slice(out.lastIndexOf("\n", end) + 1, end) : "";
    const entries = Object.entries(edit.glossary).map(([word, gloss]) => `${JSON.stringify(word)}: ${JSON.stringify(gloss)}`);
    if (edit.replace) {
      out = out.slice(0, start) + replaceGlossary(body, entries) + out.slice(end);
      continue;
    }
    const fields: string[] = [];
    if (edit.translation) fields.push(`"translation": ${JSON.stringify(edit.translation)}`);
    fields.push(
      multiline
        ? `"wordGlossary": {\n${entries.map((entry) => `${indent}  ${entry}`).join(",\n")}\n${indent}}`
        : `"wordGlossary": { ${entries.join(", ")} }`
    );
    const added = multiline
      ? `,${fields.map((field) => `\n${indent}${field}`).join(",")}\n${closing}`
      : `, ${fields.join(", ")} `;
    out = out.slice(0, lastField) + added + out.slice(end);
  }
  return out;
}

// An item's text with its "wordGlossary" object rewritten, indented like the field itself.
function replaceGlossary(body: string, entries: string[]): string {
  const at = body.indexOf('"wordGlossary"');
  const open = body.indexOf("{", at);
  let inString = false;
  let escaped = false;
  let close = -1;
  for (let i = open + 1; i < body.length && close < 0; i += 1) {
    const char = body[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "}") close = i;
  }
  const lineStart = body.lastIndexOf("\n", at) + 1;
  const indent = body.slice(lineStart, at);
  const block = /^[ \t]*$/.test(indent)
    ? `{\n${entries.map((entry) => `${indent}  ${entry}`).join(",\n")}\n${indent}}`
    : `{ ${entries.join(", ")} }`;
  return body.slice(0, open) + block + body.slice(close + 1);
}

function sameExceptAdded(before: Item[], after: Item[], edits: Edit[]): boolean {
  if (before.length !== after.length) return false;
  const edited = new Map(edits.map((edit) => [edit.index, edit]));
  return before.every((item, index) => {
    const edit = edited.get(index);
    const expected = edit
      ? { ...item, ...(edit.translation ? { translation: edit.translation } : {}), wordGlossary: edit.glossary }
      : item;
    return JSON.stringify(expected) === JSON.stringify(after[index]);
  });
}

async function glossFile(language: string, file: string, options: ReturnType<typeof parseArgs>, budget: { left: number }) {
  const filePath = path.join(CONTENT_DIR, language, file);
  const raw = fs.readFileSync(filePath, "utf8");
  const items: Item[] = JSON.parse(raw);
  if (!Array.isArray(items)) return 0;
  const todo = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => needsGloss(item, options.fill))
    .slice(0, budget.left);
  if (!todo.length) return 0;
  budget.left -= todo.length;
  console.log(`${language}/${file}: ${todo.length} items`);

  const edits: Edit[] = [];
  for (let from = 0; from < todo.length; from += options.batch) {
    const chunk = todo.slice(from, from + options.batch).map(({ item, index }) => {
      const sentence = glossSentence(item);
      return { index, id: String(item.id), sentence, words: glossWords(sentence) };
    });
    const answers = await requestGlosses(language, chunk.map(({ id, sentence, words }) => ({ id, sentence, words })));
    const byId = new Map(answers.map((answer) => [String(answer.id), answer]));
    for (const entry of chunk) {
      const answer = byId.get(entry.id);
      const gloss = answer ? cleanGloss(entry.words, answer) : null;
      if (!gloss) {
        console.warn(`  ${entry.id}: no usable answer, skipped`);
        continue;
      }
      const item = items[entry.index];
      if (options.fill) {
        // Only the words that were missing; the meanings already there stay as they are.
        const added = Object.fromEntries(
          missingWords(item).filter((word) => gloss.glossary[word]).map((word) => [word, gloss.glossary[word]])
        );
        if (!Object.keys(added).length) {
          console.warn(`  ${entry.id}: still no meaning for ${missingWords(item).join(", ")}`);
          continue;
        }
        const glossary: Record<string, string> = {};
        for (const word of entry.words) {
          const meaning = item.wordGlossary[word] ?? added[word];
          if (meaning) glossary[word] = meaning;
        }
        for (const [word, meaning] of Object.entries(item.wordGlossary as Record<string, string>)) {
          if (!(word in glossary)) glossary[word] = meaning;
        }
        edits.push({ index: entry.index, glossary, replace: true });
        if (options.dryRun) {
          console.log(`  ${entry.id}  ${entry.sentence}`);
          console.log(`    + ${Object.entries(added).map(([word, meaning]) => `${word}: ${meaning}`).join(" · ")}`);
        }
        continue;
      }
      edits.push({
        index: entry.index,
        translation: String(item.translation || "").trim() ? undefined : gloss.translation,
        glossary: gloss.glossary
      });
      if (options.dryRun) {
        console.log(`  ${entry.id}  ${entry.sentence}`);
        console.log(`    ${item.translation ? `(keeps) ${item.translation}` : gloss.translation}`);
        console.log(`    ${Object.entries(gloss.glossary).map(([word, meaning]) => `${word}: ${meaning}`).join(" · ")}`);
      }
    }
    await sleep(PAUSE_MS);
  }

  if (options.dryRun || !edits.length) return edits.length;
  const next = insertFields(raw, edits);
  if (!sameExceptAdded(items, JSON.parse(next), edits)) {
    throw new Error(`${language}/${file}: the edited file doesn't match; nothing written`);
  }
  fs.writeFileSync(filePath, next);
  return edits.length;
}

// The models this key can call generateContent on, for picking GLOSS_MODEL.
async function listModels() {
  const apiKey = String(process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set");
  const names: string[] = [];
  let pageToken = "";
  do {
    const url = `${API_URL}?pageSize=1000${pageToken ? `&pageToken=${pageToken}` : ""}`;
    const response = await fetch(url, { headers: { "x-goog-api-key": apiKey } });
    if (!response.ok) throw new Error(`Gemini error ${response.status}: ${(await response.text()).slice(0, 300)}`);
    const payload = (await response.json()) as any;
    for (const model of payload.models || []) {
      if ((model.supportedGenerationMethods || []).includes("generateContent")) {
        names.push(`${String(model.name).replace(/^models\//, "")}  ${model.displayName || ""}`);
      }
    }
    pageToken = payload.nextPageToken || "";
  } while (pageToken);
  console.log(names.sort().join("\n"));
}

async function main() {
  if (process.argv.includes("--models")) return listModels();
  const options = parseArgs(process.argv.slice(2));
  const languagesDir = CONTENT_DIR;
  const languages = fs
    .readdirSync(languagesDir)
    .filter((name: string) => name !== "english" && (!options.lang || name === options.lang));
  const budget = { left: options.limit };
  let total = 0;
  for (const language of languages) {
    const files = fs
      .readdirSync(path.join(languagesDir, language))
      .filter((name: string) => name.endsWith(".json") && !name.startsWith("_"))
      .filter((name: string) => !options.category || name === `${options.category}.json`);
    for (const file of files) {
      if (budget.left <= 0) break;
      total += await glossFile(language, file, options, budget);
    }
  }
  console.log(options.dryRun ? `${total} items would be glossed.` : `${total} items glossed.`);
}

module.exports = { insertFields, itemSpans, cleanGloss, requestGlosses };

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message || error);
    process.exit(1);
  });
}
