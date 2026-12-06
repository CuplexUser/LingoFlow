// The target-language sentence of a course item and its words, as learners tap them.
// Shared by the gloss script (scripts/gloss-content.ts), which writes `translation` and
// `wordGlossary`, and the content lint, which checks them.

// Item types whose answer isn't a sentence in the course language worth glossing: an
// English meaning to pick, or pairs.
const UNGLOSSED_TYPES = new Set(["multiple_choice", "matching"]);
const { stripExercisePrefix } = require("./session/itemText.ts");

// A word as the apps key it: lowercase, without the punctuation around it. The Android
// app's SourceTextWithHints does the same, so a glossary key matches the word tapped.
function glossKey(token: string): string {
  return token.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "").toLowerCase();
}

// The whole sentence in the course language: a cloze prompt with its gap filled and without
// its "Cloze:" label, otherwise the answer. Empty when the item has nothing to gloss.
function glossSentence(item: any): string {
  if (UNGLOSSED_TYPES.has(String(item?.exerciseType || "").toLowerCase())) return "";
  const answer = String(item?.target || item?.correctAnswer || "").trim();
  const prompt = stripExercisePrefix(String(item?.prompt || ""));
  if (/_{2,}/.test(prompt)) return prompt.replace(/_{2,}/, answer).replace(/\s+/g, " ").trim();
  return answer;
}

// The distinct words of a sentence, keyed as above, in order.
function glossWords(sentence: string): string[] {
  const keys = sentence.split(/\s+/).map(glossKey).filter(Boolean);
  return [...new Set(keys)];
}

module.exports = { glossKey, glossSentence, glossWords, UNGLOSSED_TYPES };
