// Wrong options for questions answered in the target language, and the punctuation every
// option shares with the answer.
const {
  shuffle,
  levelRank,
  resolveAnswer,
  resolveDifficulty,
  countWords,
  normalizeComparableText,
  isLatinScript,
  firstAlternative,
  isRoleplayLikeItem
} = require("./itemText.ts");

// Marks a word from another unit, added to a session's pool only as a distractor for words.
const COURSE_WORD = Symbol("courseWord");

// True when two sentences are the same but for one word in the same place: "Me llamo
// Carlos." and "Me llamo María.".
function differsByOneWord(left: string, right: string): boolean {
  const words = (text: string) => normalizeComparableText(text).split(/\s+/).filter(Boolean);
  const a = words(left);
  const b = words(right);
  if (a.length < 2 || a.length !== b.length) return false;
  return a.filter((word, index) => word !== b[index]).length === 1;
}

// Whether a sentence is a question, by its closing mark ("¿Dónde está?", "Où est-il ?").
function isQuestionText(text: string): boolean {
  return /\?\s*["»”’)]*\s*$/.test(String(text || "").trim());
}

type DistractorOptions = {
  // Prefer sentences of the answer's kind (question or not), so the options read alike
  // without rewriting their punctuation. Multiple choice asks for this.
  matchKind?: boolean;
};

function pickLevelAwareDistractors(
  pool,
  item,
  count,
  randomFn,
  language = "",
  { matchKind = false }: DistractorOptions = {}
) {
  const answer = resolveAnswer(item);
  const normalizedAnswer = normalizeComparableText(answer);
  const answerWordCount = countWords(answer);
  const enforceSentenceLike = answerWordCount >= 4;
  if (enforceSentenceLike) pool = pool.filter((candidate) => !candidate[COURSE_WORD]);
  const ranked = levelRank(resolveDifficulty(item));
  // Distractors must be a target-language phrase that shares the answer's script. Two leaks to
  // guard against: (1) a stray Latin gloss in a non-Latin (e.g. Cyrillic) exercise — caught by
  // the script check; (2) an English gloss in a Latin-script target course (Spanish, Italian, …)
  // where the script check can't tell English from the target. Comprehension multiple_choice
  // items hold those English glosses as their correctAnswer ("a wooden nesting doll"), so drop
  // them as a distractor source in non-English courses (in an English course they ARE the target).
  const excludeMultipleChoice = String(language || "").trim().toLowerCase() !== "english";
  const answerIsLatin = isLatinScript(answer);
  // A roleplay prompt describes a situation ("Someone asks your name") rather than the
  // sentence to say, so another sentence that differs from the answer in one word may answer
  // it just as well: "Me llamo María." is as right as "Me llamo Carlos.". Such sentences are
  // never offered as wrong there.
  const situational = isRoleplayLikeItem(item);
  // A candidate offers its first alternative, like the answer does (see firstAlternative).
  const optionOf = (candidate) => firstAlternative(resolveAnswer(candidate));
  const allCandidates = pool.filter((candidate) => {
    if (candidate?.id && candidate.id === item?.id) return false;
    if (excludeMultipleChoice && String(candidate?.exerciseType || "").trim().toLowerCase() === "multiple_choice") {
      return false;
    }
    const candidateAnswer = optionOf(candidate);
    if (normalizeComparableText(candidateAnswer) === normalizedAnswer) return false;
    if (situational && differsByOneWord(candidateAnswer, answer)) return false;
    return isLatinScript(candidateAnswer) === answerIsLatin;
  });

  const sameBand = allCandidates.filter(
    (candidate) => Math.abs(levelRank(resolveDifficulty(candidate)) - ranked) <= 1
  );
  const initial = sameBand.length >= count ? sameBand : allCandidates;

  const candidateWordCount = (candidate) => countWords(optionOf(candidate));
  let filtered = initial;

  if (!enforceSentenceLike) {
    // A word or short phrase among whole sentences is easy to spot, so short answers get
    // short distractors when there are enough of them.
    const short = filtered.filter((candidate) => candidateWordCount(candidate) <= answerWordCount + 1);
    if (short.length >= count) filtered = short;
  } else {
    const minWords = Math.max(3, answerWordCount - 3);
    const maxWords = answerWordCount + 4;
    const nearLength = filtered.filter((candidate) => {
      const words = candidateWordCount(candidate);
      return words >= minWords && words <= maxWords;
    });
    if (nearLength.length >= count) {
      filtered = nearLength;
    } else {
      const sentenceLike = filtered.filter((candidate) => candidateWordCount(candidate) >= 3);
      if (sentenceLike.length) {
        filtered = sentenceLike;
      }
    }
  }

  const uniqueDistractors: string[] = [];
  const seenAnswers = new Set([normalizedAnswer]);
  const take = (candidate) => {
    const candidateAnswer = optionOf(candidate);
    const normalizedCandidate = normalizeComparableText(candidateAnswer);
    if (!candidateAnswer || seenAnswers.has(normalizedCandidate)) return;
    seenAnswers.add(normalizedCandidate);
    uniqueDistractors.push(candidateAnswer);
  };
  const fallback = (candidate) => {
    if (uniqueDistractors.length >= count) return;
    if (enforceSentenceLike && candidateWordCount(candidate) < 3) return;
    take(candidate);
  };

  // Each step runs only while options are missing, so the random draws stay as they were
  // for callers that don't match kinds.
  const fill = (candidates, pick) => {
    if (uniqueDistractors.length < count) shuffle(candidates, randomFn).forEach(pick);
  };

  if (matchKind) {
    // Same kind first, from the best-fitting candidates and then from all of them; other
    // sentences only when there aren't enough.
    const answerIsQuestion = isQuestionText(answer);
    const sameKind = (candidate) => isQuestionText(optionOf(candidate)) === answerIsQuestion;
    fill(filtered.filter(sameKind), take);
    fill(allCandidates.filter(sameKind), fallback);
  }
  fill(filtered, take);
  fill(allCandidates, fallback);
  return uniqueDistractors.slice(0, count);
}

// Statements and exclamations take the answer's closing mark (and its "¡"), so a full stop
// or an exclamation mark doesn't single the answer out. A question is never turned into a
// statement or the other way round: that garbles it ("Excusez-moi, où est la sortie.",
// "Merci de votre patience ?"). Multiple choice picks options of the answer's kind instead
// (pickLevelAwareDistractors' matchKind). A sentence with a "¿" or "¡" inside it ("Bueno,
// ¡vamos!") keeps its own marks, which belong to that inner clause.
function unifyOptionPunctuation(options: string[], correctAnswer: string): string[] {
  if (isQuestionText(correctAnswer)) return options;
  // The space French puts before "!" goes with the mark.
  const terminalPunct = /\s*[.!]+$/;
  const openingPunct = /^¡+/;
  const match = correctAnswer.match(terminalPunct);
  if (!match) return options;
  const terminal = match[0];
  const opening = correctAnswer.match(openingPunct)?.[0] || "";
  return options.map((option) => {
    if (isQuestionText(option)) return option;
    const body = option.replace(/\s*[.!]+$/, "").replace(openingPunct, "");
    if (/[¿¡]/.test(body)) return option;
    return opening + body + terminal;
  });
}

module.exports = {
  COURSE_WORD,
  pickLevelAwareDistractors,
  unifyOptionPunctuation
};
