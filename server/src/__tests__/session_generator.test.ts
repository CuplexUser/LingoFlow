import type { } from "node"; // ensure file is treated as a module

const test = require("node:test");
const assert = require("node:assert/strict");

const { createCourseSelectors, createSessionGenerator } = require("../data/sessionGenerator.ts");

// ─── Types ────────────────────────────────────────────────────────────────────

interface ExerciseItem {
  id: string;
  level: string;
  difficulty: string;
  prompt: string;
  correctAnswer: string;
  exerciseType: string;
}

interface CourseContent {
  [language: string]: {
    [category: string]: ExerciseItem[];
  };
}

interface MatchingPair {
  id?: string;
  prompt: string;
  answer?: string;
}

// ─── Distractor quality ───────────────────────────────────────────────────────

test("matching questions do not include roleplay prompts as distractors", () => {
  const course: CourseContent = {
    english: {
      culture_history: [
        { id: "match-item", level: "a1", difficulty: "a1", prompt: "a tradition", correctAnswer: "a tradition", exerciseType: "matching" },
        { id: "roleplay-item", level: "b1", difficulty: "b1", prompt: "Choose the best response. Who built this castle?", correctAnswer: "It was built by a king.", exerciseType: "roleplay" },
        { id: "flashcard-item", level: "a1", difficulty: "a1", prompt: "a museum ticket", correctAnswer: "a museum ticket", exerciseType: "flashcard" },
        { id: "build-item", level: "a1", difficulty: "a1", prompt: "Say: This statue is famous.", correctAnswer: "This statue is famous.", exerciseType: "build_sentence" }
      ]
    }
  };

  const selectors = createCourseSelectors(course);
  const generateSession = createSessionGenerator(selectors.getCategoryItems, selectors.getAllItems);
  const session = generateSession({ language: "english", category: "culture_history", count: 4, random: () => 0 });

  const matchingQuestion = session.questions.find((q: any) => q.type === "matching");
  assert.ok(matchingQuestion, "expected a matching question");

  const pairs: MatchingPair[] = Array.isArray(matchingQuestion.pairs) ? matchingQuestion.pairs : [];
  assert.equal(
    pairs.some((p) => p.id === "roleplay-item"),
    false,
    "roleplay items should not be included in matching pairs"
  );
  assert.equal(
    pairs.some((p) => /who built this castle\?/i.test(String(p.prompt || ""))),
    false,
    "roleplay prompts should not appear in matching UI"
  );
});

test("multiple choice sentence options avoid single-word distractors", () => {
  const course: CourseContent = {
    english: {
      news_media: [
        { id: "news-main", level: "a2", difficulty: "a2", prompt: "I read the news every morning.", correctAnswer: "I read the news every morning.", exerciseType: "multiple_choice" },
        { id: "news-sentence-1", level: "a2", difficulty: "a2", prompt: "The reporter interviewed several witnesses.", correctAnswer: "The reporter interviewed several witnesses.", exerciseType: "multiple_choice" },
        { id: "news-sentence-2", level: "a2", difficulty: "a2", prompt: "We watched the evening bulletin together.", correctAnswer: "We watched the evening bulletin together.", exerciseType: "multiple_choice" },
        { id: "news-word-1", level: "a2", difficulty: "a2", prompt: "Headline", correctAnswer: "Headline", exerciseType: "multiple_choice" },
        { id: "news-word-2", level: "a2", difficulty: "a2", prompt: "Broadcast", correctAnswer: "Broadcast", exerciseType: "multiple_choice" }
      ]
    }
  };

  const selectors = createCourseSelectors(course);
  const generateSession = createSessionGenerator(selectors.getCategoryItems, selectors.getAllItems);
  const session = generateSession({ language: "english", category: "news_media", count: 5, random: () => 0 });

  const mcQuestion = session.questions.find((q: any) => q.id === "news-main");
  assert.ok(mcQuestion, "expected a multiple-choice question");
  assert.equal(mcQuestion.type, "mc_sentence");
  assert.ok(Array.isArray(mcQuestion.options));

  const distractors: string[] = mcQuestion.options.filter((opt: string) => opt !== "I read the news every morning.");
  assert.ok(distractors.length > 0, "expected at least one distractor");
  assert.equal(
    distractors.some((opt) => opt.trim().split(/\s+/g).filter(Boolean).length < 3),
    false,
    "sentence-style prompts should not receive single-word distractors"
  );
});

// ─── Token generation ─────────────────────────────────────────────────────────

test("build sentence tokens strip wrapping guillemets and punctuation", () => {
  const course: CourseContent = {
    russian: {
      science_technology: [
        { id: "ru-build-main", level: "a2", difficulty: "a2", prompt: "Build the sentence.", correctAnswer: "Я изучаю «науки и технологии».", exerciseType: "build_sentence" },
        { id: "ru-build-noise", level: "a2", difficulty: "a2", prompt: "Say: Это интересный курс.", correctAnswer: "Это интересный курс.", exerciseType: "build_sentence" }
      ]
    }
  };

  const selectors = createCourseSelectors(course);
  const generateSession = createSessionGenerator(selectors.getCategoryItems, selectors.getAllItems);
  // Use 0.5 so reversed check (< 0.35) is false — this test targets forward build_sentence token stripping.
  const session = generateSession({ language: "russian", category: "science_technology", count: 2, random: () => 0.5 });

  const buildQuestion = session.questions.find((q: any) => q.id === "ru-build-main");
  assert.ok(buildQuestion, "expected a build sentence question");
  assert.equal(buildQuestion.type, "build_sentence");
  assert.ok(Array.isArray(buildQuestion.tokens));

  // Guillemets must be stripped from all tokens
  const tokens: string[] = buildQuestion.tokens;
  assert.equal(
    tokens.some((t) => t.startsWith("«") || t.endsWith("»")),
    false,
    "build tokens should not keep wrapping guillemet markers"
  );

  // Sentence-ending punctuation is preserved on the last answer word only (one token max)
  const trailingPunctTokens = tokens.filter((t) => /[.?!]$/.test(t));
  assert.ok(trailingPunctTokens.length <= 1, "at most one token may carry trailing sentence punctuation");
  assert.ok(tokens.includes("науки"), "expected cleaned core token for quoted word");
});

// ─── Reversed exercises (translate to English) ────────────────────────────────

// Minimal Spanish pool used across reversal tests.
// random: () => 0  → forces all eligible items to reversed (0 < 0.35)
// and makes shuffles deterministic.
const SPANISH_POOL_REVERSAL = [
  { id: "sp-1", level: "a1", difficulty: "a1", prompt: "Say: Hello, how are you?", correctAnswer: "Hola, ¿cómo estás?" },
  { id: "sp-2", level: "a1", difficulty: "a1", prompt: "Say: Thank you very much.", correctAnswer: "Muchas gracias." },
  { id: "sp-3", level: "a1", difficulty: "a1", prompt: "Say: Where is the bathroom?", correctAnswer: "¿Dónde está el baño?" },
  { id: "sp-4", level: "a2", difficulty: "a2", prompt: "Say: I would like a window seat.", correctAnswer: "Me gustaría un asiento junto a la ventana." },
  { id: "sp-5", level: "a2", difficulty: "a2", prompt: "Say: Can you help me please?", correctAnswer: "¿Me puede ayudar, por favor?" },
  { id: "sp-6", level: "a2", difficulty: "a2", prompt: "Say: What time does it open?", correctAnswer: "¿A qué hora abre?" }
];

function makeSpanishCourse() {
  const course = { spanish: { travel: SPANISH_POOL_REVERSAL } };
  const selectors = createCourseSelectors(course);
  return createSessionGenerator(selectors.getCategoryItems, selectors.getAllItems);
}

test("reversed mc_sentence has direction, sourceText, and English answer", () => {
  const generateSession = makeSpanishCourse();
  const session = generateSession({
    language: "spanish",
    category: "travel",
    count: 6,
    random: () => 0
  });

  const reversed = session.questions.filter((q: any) => q.direction === "reverse" && q.type === "mc_sentence");
  assert.ok(reversed.length > 0, "expected at least one reversed mc_sentence");

  for (const q of reversed) {
    // sourceText must be the Spanish phrase (contains non-ASCII or is clearly Spanish)
    assert.ok(typeof q.sourceText === "string" && q.sourceText.length > 0, "sourceText must be set");
    // answer must be the English phrase
    assert.ok(typeof q.answer === "string" && q.answer.length > 0, "answer must be set");
    // answer should not contain Spanish characters unique to the target pool
    assert.equal(
      q.sourceText,
      SPANISH_POOL_REVERSAL.find((item) => item.correctAnswer === q.sourceText)?.correctAnswer,
      "sourceText should match a correctAnswer from the pool"
    );
    // options must be an array with at least 2 items (correct + distractors)
    assert.ok(Array.isArray(q.options) && q.options.length >= 2, "reversed mc_sentence must have options");
    // No option should still carry an exercise prefix
    for (const opt of q.options) {
      assert.ok(
        !/^(say|choose the (best|correct)|translate|flashcard|vocabulary|ask|fill in|build)[\s:]/i.test(opt),
        `option "${opt}" still carries an exercise prefix`
      );
    }
    // prompt must be the normalized label
    assert.equal(q.prompt, "Translate to English");
  }
});

test("reversed build_sentence has English tokens matching the English phrase", () => {
  const generateSession = makeSpanishCourse();
  const session = generateSession({
    language: "spanish",
    category: "travel",
    count: 6,
    random: () => 0
  });

  const reversed = session.questions.filter((q: any) => q.direction === "reverse" && q.type === "build_sentence");
  assert.ok(reversed.length > 0, "expected at least one reversed build_sentence");

  for (const q of reversed) {
    assert.ok(typeof q.sourceText === "string" && q.sourceText.length > 0, "sourceText must be set");
    assert.ok(Array.isArray(q.tokens) && q.tokens.length > 0, "tokens must be set");
    // Every word from the English answer must appear somewhere in the token set
    const answerWords = String(q.answer || "").toLowerCase().split(/\s+/).filter(Boolean);
    const tokenWords = (q.tokens as string[]).map((t: string) => t.toLowerCase().replace(/[.?!]+$/, ""));
    for (const word of answerWords) {
      assert.ok(
        tokenWords.some((t) => t === word.replace(/[.?!]+$/, "")),
        `answer word "${word}" should appear in token set`
      );
    }
    assert.equal(q.prompt, "Translate to English");
  }
});

test("English-language sessions never produce reversed questions", () => {
  const course = {
    english: {
      essentials: [
        { id: "en-1", level: "a1", difficulty: "a1", prompt: "Say: Hello.", correctAnswer: "Hello." },
        { id: "en-2", level: "a1", difficulty: "a1", prompt: "Say: Thank you.", correctAnswer: "Thank you." },
        { id: "en-3", level: "a1", difficulty: "a1", prompt: "Say: Good morning.", correctAnswer: "Good morning." },
        { id: "en-4", level: "a2", difficulty: "a2", prompt: "Say: See you later.", correctAnswer: "See you later." }
      ]
    }
  };
  const selectors = createCourseSelectors(course);
  const generateSession = createSessionGenerator(selectors.getCategoryItems, selectors.getAllItems);
  const session = generateSession({ language: "english", category: "essentials", count: 4, random: () => 0 });

  const anyReversed = session.questions.some((q: any) => q.direction === "reverse");
  assert.equal(anyReversed, false, "English sessions must never produce reversed questions");
});

test("distractor options for reversed mc_sentence strip instruction prefixes", () => {
  const course = {
    russian: {
      travel: [
        { id: "ru-1", level: "a1", difficulty: "a1", prompt: "Say: I would like a window seat.", correctAnswer: "Я хотел бы место у окна." },
        { id: "ru-2", level: "a1", difficulty: "a1", prompt: "Choose the correct translation: I want to check in.", correctAnswer: "Я хочу зарегистрироваться." },
        { id: "ru-3", level: "a2", difficulty: "a2", prompt: "Say: Where is the nearest metro station?", correctAnswer: "Где ближайшая станция метро?" },
        { id: "ru-4", level: "a2", difficulty: "a2", prompt: "Say: Can you call a taxi for me?", correctAnswer: "Вы можете вызвать такси?" },
        { id: "ru-5", level: "a1", difficulty: "a1", prompt: "Say: How much does this cost?", correctAnswer: "Сколько это стоит?" }
      ]
    }
  };
  const selectors = createCourseSelectors(course);
  const generateSession = createSessionGenerator(selectors.getCategoryItems, selectors.getAllItems);
  const session = generateSession({ language: "russian", category: "travel", count: 5, random: () => 0 });

  const reversed = session.questions.filter((q: any) => q.direction === "reverse" && q.type === "mc_sentence");
  assert.ok(reversed.length > 0, "expected at least one reversed mc_sentence");

  for (const q of reversed) {
    for (const opt of (q.options as string[])) {
      // The bug: "Choose the correct translation: I want to check in." should not appear as an option
      assert.ok(
        !/^choose the correct translation:/i.test(opt),
        `option should not contain instruction prefix: "${opt}"`
      );
      assert.ok(
        !/^(say|choose|translate|flashcard|vocabulary|ask|fill in|build)[\s:]/i.test(opt),
        `option "${opt}" still carries an exercise prefix after stripping`
      );
    }
  }
});

test("items with Cyrillic/non-Latin prompts are not used as English distractors", () => {
  const course = {
    russian: {
      travel: [
        { id: "ru-main", level: "a1", difficulty: "a1", prompt: "Say: I need a hotel room.", correctAnswer: "Мне нужен номер в отеле." },
        // Prompt that looks like an instruction prefix but has Cyrillic content — should not become a distractor
        { id: "ru-cyrillic", level: "a1", difficulty: "a1", prompt: "Скажите: I need help.", correctAnswer: "Мне нужна помощь." },
        { id: "ru-3", level: "a1", difficulty: "a1", prompt: "Say: Where is the exit?", correctAnswer: "Где выход?" },
        { id: "ru-4", level: "a1", difficulty: "a1", prompt: "Say: How much is the ticket?", correctAnswer: "Сколько стоит билет?" },
        { id: "ru-5", level: "a2", difficulty: "a2", prompt: "Say: Can you help me find the platform?", correctAnswer: "Вы можете помочь найти платформу?" }
      ]
    }
  };
  const selectors = createCourseSelectors(course);
  const generateSession = createSessionGenerator(selectors.getCategoryItems, selectors.getAllItems);
  const session = generateSession({ language: "russian", category: "travel", count: 5, random: () => 0 });

  const reversed = session.questions.filter((q: any) => q.direction === "reverse" && q.type === "mc_sentence");
  for (const q of reversed) {
    for (const opt of (q.options as string[])) {
      // No option should contain Cyrillic characters
      assert.ok(
        !/[а-яёА-ЯЁ]/.test(opt),
        `option "${opt}" contains Cyrillic characters — non-Latin prompts leaked into English distractors`
      );
    }
  }
});

test("instruction-prompt items (dictation) are not used as English distractors", () => {
  const course = {
    russian: {
      travel: [
        { id: "ru-main", level: "a1", difficulty: "a1", exerciseType: "mc_sentence", prompt: "I need a hotel room.", correctAnswer: "Мне нужен номер в отеле." },
        // Dictation prompt is a fixed instruction, not a translatable English phrase — must not leak in.
        { id: "ru-dictation", level: "a1", difficulty: "a1", exerciseType: "dictation_sentence", prompt: "Listen and build the sentence you hear.", correctAnswer: "Банк предлагает выгодные условия." },
        { id: "ru-3", level: "a1", difficulty: "a1", exerciseType: "mc_sentence", prompt: "Where is the exit?", correctAnswer: "Где выход?" },
        { id: "ru-4", level: "a1", difficulty: "a1", exerciseType: "mc_sentence", prompt: "How much is the ticket?", correctAnswer: "Сколько стоит билет?" },
        { id: "ru-5", level: "a2", difficulty: "a2", exerciseType: "mc_sentence", prompt: "Can you help me find the platform?", correctAnswer: "Вы можете помочь найти платформу?" }
      ]
    }
  };
  const selectors = createCourseSelectors(course);
  const generateSession = createSessionGenerator(selectors.getCategoryItems, selectors.getAllItems);
  const session = generateSession({ language: "russian", category: "travel", count: 5, random: () => 0 });

  const reversed = session.questions.filter((q: any) => q.direction === "reverse" && q.type === "mc_sentence");
  for (const q of reversed) {
    for (const opt of (q.options as string[])) {
      assert.ok(
        !/listen and (type|build)/i.test(opt),
        `option "${opt}" is a dictation instruction — instruction prompts leaked into English distractors`
      );
    }
  }
});

test("Latin-script target text does not leak into reversed build_sentence tokens", () => {
  const course = {
    spanish: {
      travel: [
        ...SPANISH_POOL_REVERSAL,
        // Instruction-prefixed prompt whose body is Spanish — resolveEnglishFromPrompt would
        // strip "Fill in the blank:" and leave Spanish text. Latin script can't be told from
        // English, so this must be excluded by item type, not by a script check.
        { id: "sp-cloze", level: "a1", difficulty: "a1", exerciseType: "cloze_sentence", prompt: "Fill in the blank: ¿Cómo estás?", correctAnswer: "estás" },
        // Comprehension MC whose options are Spanish — also not a translatable English phrase.
        { id: "sp-mc", level: "a1", difficulty: "a1", exerciseType: "multiple_choice", prompt: "¿Qué significa baño?", correctAnswer: "bathroom" }
      ]
    }
  };
  const selectors = createCourseSelectors(course);
  const generateSession = createSessionGenerator(selectors.getCategoryItems, selectors.getAllItems);
  const session = generateSession({ language: "spanish", category: "travel", count: 8, random: () => 0 });

  const reversed = session.questions.filter((q: any) => q.direction === "reverse" && q.type === "build_sentence");
  assert.ok(reversed.length > 0, "expected at least one reversed build_sentence");
  for (const q of reversed) {
    for (const token of (q.tokens as string[])) {
      assert.ok(
        !/[¿¡ñáéíóúü]/i.test(token),
        `token "${token}" carries Spanish characters — target-language text leaked into English builder tokens`
      );
    }
  }
});

// ─── Accepted answers ─────────────────────────────────────────────────────────

test("authored acceptedAnswers are accepted alongside the main answer", () => {
  const course = {
    russian: {
      essentials: [
        {
          id: "ru-forgot",
          level: "a2",
          difficulty: "a2",
          prompt: "Say: I forgot my notebook at home.",
          correctAnswer: "Я забыл тетрадь дома.",
          acceptedAnswers: ["Я забыла тетрадь дома."],
          exerciseType: "build_sentence"
        }
      ]
    }
  };

  const selectors = createCourseSelectors(course);
  const generateSession = createSessionGenerator(selectors.getCategoryItems, selectors.getAllItems);
  // 0.99 keeps the question in the forward (target-language) direction.
  const session = generateSession({ language: "russian", category: "essentials", count: 1, random: () => 0.99 });

  const question = session.questions.find((q: any) => q.id === "ru-forgot");
  assert.ok(question, "expected the build_sentence question");
  assert.deepEqual(question.acceptedAnswers, [
    "Я забыл тетрадь дома",
    "Я забыла тетрадь дома.",
    "Я забыла тетрадь дома"
  ]);
});

// ─── Fill in the blank ────────────────────────────────────────────────────────

// Plain sentences give the fallback distractors their words.
const SPANISH_FOOD_POOL = [
  { id: "es-p1", level: "a2", difficulty: "a2", prompt: "Say: We had dinner late.", correctAnswer: "Cenamos tarde." },
  { id: "es-p2", level: "a2", difficulty: "a2", prompt: "Say: They cooked rice.", correctAnswer: "Cocinaron arroz." },
  { id: "es-p3", level: "a2", difficulty: "a2", prompt: "Say: I want bread and cheese.", correctAnswer: "Quiero pan y queso." },
  { id: "es-p4", level: "a2", difficulty: "a2", prompt: "Say: The soup is very hot.", correctAnswer: "La sopa está muy caliente." },
  { id: "es-p5", level: "a2", difficulty: "a2", prompt: "Say: We drink water.", correctAnswer: "Bebemos agua." }
];

function generateFor(items: any[], random: () => number = () => 0.5) {
  const selectors = createCourseSelectors({ spanish: { food_cooking: items } });
  const generateSession = createSessionGenerator(selectors.getCategoryItems, selectors.getAllItems);
  return generateSession({ language: "spanish", category: "food_cooking", count: items.length, selfRatedLevel: "a2", random });
}

test("questions carry their item's skills, or the unit's basics when it has none", () => {
  const items = [
    { id: "es-sk-1", level: "a2", difficulty: "a2", prompt: "Say: We ate at a family restaurant.", correctAnswer: "Comimos en un restaurante familiar.", skills: ["food_cooking.at-a-restaurant"] },
    { id: "es-sk-2", level: "a2", difficulty: "a2", prompt: "Say: I bake bread.", correctAnswer: "Horneo pan." }
  ];
  const questions = generateFor([...items, ...SPANISH_FOOD_POOL]).questions;
  const byId = (id: string) => questions.find((q: any) => q.id === id);
  assert.deepEqual(byId("es-sk-1")?.skills, ["food_cooking.at-a-restaurant"]);
  assert.deepEqual(byId("es-sk-2")?.skills, ["food_cooking.a2.general"]);
});

test("a session can keep to some exercise types and to one skill", () => {
  const items = [
    ...SPANISH_FOOD_POOL,
    { id: "es-sk-fl", level: "a2", difficulty: "a2", prompt: "the bread", correctAnswer: "el pan", exerciseType: "flashcard", skills: ["food_cooking.home-cooking"] },
    { id: "es-sk-pr", level: "a2", difficulty: "a2", prompt: "Say: I bake bread.", correctAnswer: "Horneo pan.", exerciseType: "pronunciation", skills: ["food_cooking.home-cooking"] },
    { id: "es-sk-bu", level: "a2", difficulty: "a2", prompt: "Say: I cook rice.", correctAnswer: "Cocino arroz.", exerciseType: "build_sentence", skills: ["food_cooking.home-cooking"] }
  ];
  const selectors = createCourseSelectors({ spanish: { food_cooking: items } });
  const generateSession = createSessionGenerator(selectors.getCategoryItems, selectors.getAllItems);
  const session = generateSession({
    language: "spanish",
    category: "food_cooking",
    count: 10,
    selfRatedLevel: "a2",
    skill: "food_cooking.home-cooking",
    questionTypes: ["mc_sentence", "build_sentence"],
    random: () => 0.5
  });
  assert.deepEqual(session.questions.map((q: any) => q.id).sort(), ["es-sk-bu", "es-sk-fl", "es-sk-pr"]);
  const typeOf = (id: string) => session.questions.find((q: any) => q.id === id)?.type;
  assert.equal(typeOf("es-sk-fl"), "mc_sentence");
  assert.equal(typeOf("es-sk-pr"), "mc_sentence");
  assert.equal(typeOf("es-sk-bu"), "build_sentence");

  // A known skill has nothing due, and practicing it still gives its items.
  const known = generateSession({
    language: "spanish",
    category: "food_cooking",
    count: 10,
    selfRatedLevel: "a2",
    skill: "food_cooking.home-cooking",
    notDueItemIds: ["es-sk-fl", "es-sk-pr", "es-sk-bu"],
    random: () => 0.5
  });
  assert.deepEqual(known.questions.map((q: any) => q.id).sort(), ["es-sk-bu", "es-sk-fl", "es-sk-pr"]);
});

test("a session without dictation leaves out dictation items that only say to listen", () => {
  const items = [
    ...SPANISH_FOOD_POOL,
    { id: "es-di-bare", level: "a2", difficulty: "a2", prompt: "Listen and build the sentence you hear.", correctAnswer: "Antes de responder, necesito pensar.", exerciseType: "dictation_sentence" },
    { id: "es-di-say", level: "a2", difficulty: "a2", prompt: "Say: I cook rice.", correctAnswer: "Cocino arroz.", exerciseType: "dictation_sentence" },
    { id: "es-di-tr", level: "a2", difficulty: "a2", prompt: "Listen and build. Translation: We drink tea.", correctAnswer: "Bebemos té.", exerciseType: "dictation_sentence" }
  ];
  const selectors = createCourseSelectors({ spanish: { food_cooking: items } });
  const generateSession = createSessionGenerator(selectors.getCategoryItems, selectors.getAllItems);
  const generate = (questionTypes: string[]) => generateSession({
    language: "spanish",
    category: "food_cooking",
    count: 20,
    selfRatedLevel: "a2",
    questionTypes,
    random: () => 0.5
  }).questions;

  const exam = generate(["mc_sentence", "build_sentence"]);
  const examIds = exam.map((q: any) => q.id);
  assert.ok(!examIds.includes("es-di-bare"), "a bare listening item cannot be multiple choice");
  assert.ok(!examIds.includes("es-di-tr"), "a listening prompt cannot be multiple choice");
  // An item with an English prompt still makes sense as multiple choice.
  assert.ok(examIds.includes("es-di-say"));
  assert.ok(exam.every((q: any) => !/^listen/i.test(q.prompt)));

  const withDictation = generate(["mc_sentence", "dictation_sentence"]);
  assert.equal(withDictation.find((q: any) => q.id === "es-di-bare")?.type, "dictation_sentence");
});

test("a flashcard asked as multiple choice offers one answer, short distractors and no hint naming it", () => {
  const card = {
    id: "ru-card",
    level: "b1",
    difficulty: "b1",
    prompt: "Vocabulary: to get to the point",
    correctAnswer: "перейти к делу / говорить по существу",
    hints: ["Both are common; 'перейти к делу' is idiomatic in business contexts."],
    exerciseType: "flashcard"
  };
  const sentences = [
    "Вы когда-нибудь жили за границей?",
    "Мне трудно даются светские беседы, но они необходимы.",
    "Прежде чем ответить, мне нужно немного подумать.",
    "Я не уверен, что ясно выразил свою мысль."
  ].map((correctAnswer, index) => ({ id: `ru-s${index}`, level: "b1", difficulty: "b1", prompt: `Say: sentence ${index}`, correctAnswer }));
  const phrases = ["болтать / поболтать", "сменить тему", "по правде говоря", "к слову"]
    .map((correctAnswer, index) => ({ id: `ru-p${index}`, level: "b1", difficulty: "b1", prompt: `Vocabulary: phrase ${index}`, correctAnswer, exerciseType: "flashcard" }));
  const selectors = createCourseSelectors({ russian: { conversation: [card, ...sentences, ...phrases] } });
  const generateSession = createSessionGenerator(selectors.getCategoryItems, selectors.getAllItems);
  const question = generateSession({
    language: "russian",
    category: "conversation",
    count: 9,
    selfRatedLevel: "b1",
    questionTypes: ["mc_sentence"],
    random: () => 0.5
  }).questions.find((q: any) => q.id === "ru-card");

  assert.equal(question.type, "mc_sentence");
  assert.equal(question.answer, "перейти к делу");
  assert.ok(question.options.includes("перейти к делу"));
  assert.ok(question.options.every((option: string) => !option.includes(" / ")), "no option lists alternatives");
  assert.ok(question.options.every((option: string) => option.split(/\s+/).length <= 4), "distractors are short phrases");
  assert.ok(question.hints.every((hint: string) => !hint.includes("перейти к делу")), "no hint names the answer");
});

function examQuestion(language: string, items: any[], id: string) {
  const selectors = createCourseSelectors({ [language]: { conversation: items } });
  const generateSession = createSessionGenerator(selectors.getCategoryItems, selectors.getAllItems);
  return generateSession({
    language,
    category: "conversation",
    count: items.length,
    selfRatedLevel: "a1",
    questionTypes: ["mc_sentence", "cloze_sentence", "dialogue_turn", "build_sentence"],
    random: () => 0.5
  }).questions.find((q: any) => q.id === id);
}

const RUSSIAN_SENTENCES = [
  "Вы когда-нибудь жили за границей?",
  "Мне трудно даются светские беседы.",
  "Прежде чем ответить, мне нужно подумать.",
  "Я не уверен, что ясно выразил мысль."
].map((correctAnswer, index) => ({ id: `ru-s${index}`, level: "a1", difficulty: "a1", prompt: `Say: sentence ${index}`, correctAnswer, exerciseType: "mc_sentence" }));

test("a flashcard listing paired words is asked as one pair", () => {
  const card = { id: "ru-list", level: "a1", difficulty: "a1", prompt: "Vocabulary: meat / fish / vegetables", correctAnswer: "мясо / рыба / овощи", hints: ["Three core food categories."], exerciseType: "flashcard" };
  const question = examQuestion("russian", [card, ...RUSSIAN_SENTENCES], "ru-list");
  assert.equal(question.prompt, "Vocabulary: meat");
  assert.equal(question.answer, "мясо");
});

test("a word-choice item offers its own choices and asks the question from its hint", () => {
  const item = { id: "fr-choice", level: "a1", difficulty: "a1", prompt: "désolé / content / affamé / fatigué", correctAnswer: "désolé", hints: ["Which word do you use to apologize?"], exerciseType: "mc_sentence" };
  const question = examQuestion("french", [item], "fr-choice");
  assert.equal(question.prompt, "Which word do you use to apologize?");
  assert.deepEqual([...question.options].sort(), ["affamé", "content", "désolé", "fatigué"]);
});

test("a pronunciation item that shows its sentence stays out of an exam", () => {
  const item = { id: "ru-aloud", level: "a1", difficulty: "a1", prompt: "Say aloud: У меня болит голова.", correctAnswer: "У меня болит голова.", exerciseType: "pronunciation" };
  assert.equal(examQuestion("russian", [item, ...RUSSIAN_SENTENCES], "ru-aloud"), undefined);
});

test("a fill-in-the-blank hint that names the missing word is left out", () => {
  const item = { id: "sv-cloze", level: "a1", difficulty: "a1", prompt: "Jag har ___ paraply.", correctAnswer: "ett", hints: ["'Paraply' is an ett-word (neuter)."], exerciseType: "cloze_sentence", clozeOptions: ["ett", "en", "det", "den"] };
  const question = examQuestion("swedish", [item], "sv-cloze");
  assert.equal(question.type, "cloze_sentence");
  assert.ok(question.hints.every((hint: string) => !/\bett\b/i.test(hint)));
});

test("options even out full stops and exclamation marks but never turn a question into a statement", () => {
  const statement = { id: "es-pu-1", level: "a1", difficulty: "a1", prompt: "Say: I do not eat meat.", correctAnswer: "No como carne.", exerciseType: "mc_sentence", options: ["No como carne.", "¿Es vegetariano?", "¡Qué rico!"] };
  const question = { id: "es-pu-2", level: "a1", difficulty: "a1", prompt: "Ask: Is this vegetarian?", correctAnswer: "¿Es vegetariano?", exerciseType: "mc_sentence", options: ["¿Es vegetariano?", "No como carne.", "¡Qué rico!"] };
  const questions = generateFor([statement, question]).questions;
  const optionsOf = (id: string) => [...questions.find((q: any) => q.id === id).options].sort();
  assert.deepEqual(optionsOf("es-pu-1"), ["No como carne.", "Qué rico.", "¿Es vegetariano?"]);
  assert.deepEqual(optionsOf("es-pu-2"), ["No como carne.", "¡Qué rico!", "¿Es vegetariano?"]);
});

test("option punctuation leaves inner marks, questions and French spacing alone", () => {
  const { unifyOptionPunctuation } = require("../data/session/distractors.ts");
  assert.deepEqual(
    unifyOptionPunctuation(
      ["Gracias.", "Disculpe, ¿dónde está el baño?", "Bueno, ¡vamos!", "¡Qué rico!", "tarjeta de débito"],
      "Gracias."
    ),
    ["Gracias.", "Disculpe, ¿dónde está el baño?", "Bueno, ¡vamos!", "Qué rico.", "tarjeta de débito."]
  );
  assert.deepEqual(
    unifyOptionPunctuation(["Hola, ¿cómo estás?", "De nada.", "Merci de votre patience."], "Hola, ¿cómo estás?"),
    ["Hola, ¿cómo estás?", "De nada.", "Merci de votre patience."]
  );
  assert.deepEqual(
    unifyOptionPunctuation(["C'est génial !", "Je comprends.", "Où est la sortie ?"], "C'est génial !"),
    ["C'est génial !", "Je comprends !", "Où est la sortie ?"]
  );
});

test("multiple choice offers questions for a question and statements for a statement", () => {
  const { createQuestion } = require("../data/session/questions.ts");
  const pool = [
    { id: "q1", level: "a1", prompt: "Ask: Where is the bathroom?", correctAnswer: "¿Dónde está el baño?" },
    { id: "q2", level: "a1", prompt: "Ask: How much is the ticket?", correctAnswer: "¿Cuánto cuesta el billete?" },
    { id: "q3", level: "a1", prompt: "Ask: Do you have cold water?", correctAnswer: "¿Tiene agua fría?" },
    { id: "q4", level: "a1", prompt: "Ask: What time is it?", correctAnswer: "¿Qué hora es?" },
    { id: "s1", level: "a1", prompt: "Say: I am tired.", correctAnswer: "Estoy cansado." },
    { id: "s2", level: "a1", prompt: "Say: I like coffee.", correctAnswer: "Me gusta el café." },
    { id: "s3", level: "a1", prompt: "Say: It is cold.", correctAnswer: "Hace frío." },
    { id: "s4", level: "a1", prompt: "Say: I live here.", correctAnswer: "Vivo aquí." }
  ];
  const isQuestion = (text: string) => text.trim().endsWith("?");
  for (let seed = 0; seed < 20; seed++) {
    const context = {
      pool,
      category: "travel",
      language: "spanish",
      englishRoleplayAnswerByPrompt: new Map(),
      randomFn: () => (seed * 0.049) % 1
    };
    const asked = createQuestion(pool[0], "mc_sentence", context);
    assert.ok(asked.options.every(isQuestion), `seed ${seed}: ${asked.options}`);
    const said = createQuestion(pool[4], "mc_sentence", context);
    assert.ok(said.options.every((option: string) => !isQuestion(option)), `seed ${seed}: ${said.options}`);
  }
});

test("only items authored as cloze become fill-in-the-blank", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    let state = seed;
    const random = () => ((state = (state * 16807) % 2147483647) / 2147483647);
    const session = generateFor(SPANISH_FOOD_POOL, random);
    assert.ok(session.questions.length > 0);
    assert.ok(session.questions.every((q: any) => q.type !== "cloze_sentence"), `seed ${seed} made a cloze question`);
  }
});

test("words an authored cloze lists as also right are accepted and never offered as wrong", () => {
  const cloze = {
    id: "es-cl-1", level: "a2", difficulty: "a2", exerciseType: "cloze_sentence",
    prompt: "___ en un pequeño restaurante familiar.", correctAnswer: "Comimos",
    acceptedAnswers: ["Cenamos"]
  };
  for (const value of [0.1, 0.5, 0.9]) {
    const question = generateFor([cloze, ...SPANISH_FOOD_POOL], () => value).questions.find((q: any) => q.id === "es-cl-1");
    assert.ok(question, "expected the cloze question");
    assert.equal(question.type, "cloze_sentence");
    assert.equal(question.clozeText, "____ en un pequeño restaurante familiar.");
    assert.deepEqual(question.acceptedClozeAnswers, ["Cenamos"]);
    assert.ok(question.clozeOptions.includes("Comimos"));
    assert.ok(!question.clozeOptions.includes("Cenamos"), "an accepted word was offered as a distractor");
    // The gap starts the sentence, so every option is capitalized like the answer.
    for (const option of question.clozeOptions) {
      assert.match(option, /^\p{Lu}/u, `option "${option}" gives the answer away by its case`);
    }
    assert.equal(new Set(question.clozeOptions.map((o: string) => o.toLowerCase())).size, question.clozeOptions.length);
  }
});

test("a masked word loses its punctuation, which stays in the sentence", () => {
  const cloze = {
    id: "es-cl-2", level: "a2", difficulty: "a2", exerciseType: "cloze_sentence",
    prompt: "Ask: Can I have a glass of water?", correctAnswer: "¿Puedo tomar un vaso de agua?",
    acceptedAnswers: ["¿Quiero tomar un vaso de agua?"]
  };
  const question = generateFor([cloze, ...SPANISH_FOOD_POOL]).questions.find((q: any) => q.id === "es-cl-2");
  assert.ok(question, "expected the cloze question");
  assert.equal(question.clozeAnswer, "Puedo");
  assert.equal(question.clozeText, "¿____ tomar un vaso de agua?");
  // The same place in the accepted answer holds another word that fits.
  assert.deepEqual(question.acceptedClozeAnswers, ["Quiero"]);
  assert.ok(!question.clozeOptions.includes("Quiero"));
  for (const option of question.clozeOptions) {
    assert.doesNotMatch(option, /[¿?.,!]/, `option "${option}" carries punctuation`);
  }
});

test("authored options always include the answer and drop words that also fit", () => {
  const cloze = {
    id: "es-cl-3", level: "a2", difficulty: "a2", exerciseType: "cloze_sentence",
    prompt: "¿Cuáles son las ___ de cocinar en casa?", correctAnswer: "ventajas",
    acceptedAnswers: ["beneficios"],
    clozeOptions: ["recetas", "beneficios", "cucharas", "hornos", "ventanas", "ventajas"]
  };
  for (const value of [0.01, 0.5, 0.99]) {
    const question = generateFor([cloze, ...SPANISH_FOOD_POOL], () => value).questions.find((q: any) => q.id === "es-cl-3");
    assert.ok(question.clozeOptions.includes("ventajas"));
    assert.ok(!question.clozeOptions.includes("beneficios"));
    assert.equal(question.clozeOptions.length, 4);
  }
});

// ─── Translations and word meanings ─────────────────────────────────────────

test("questions carry the sentence's translation and word meanings, but a reverse question doesn't give its answer away", () => {
  const { createQuestion } = require("../data/session/questions.ts");
  const item = {
    id: "es-t-1",
    level: "a1",
    difficulty: "a1",
    prompt: "Say: I save time.",
    correctAnswer: "Ahorro tiempo.",
    translation: "I save time.",
    wordGlossary: { ahorro: "I save", tiempo: "time" }
  };
  const pool = [
    { id: "p1", level: "a1", prompt: "Say: Good morning.", correctAnswer: "Buenos días." },
    { id: "p2", level: "a1", prompt: "Say: The weather is nice.", correctAnswer: "Hace buen tiempo." },
    { id: "p3", level: "a1", prompt: "Say: I have a cat.", correctAnswer: "Tengo un gato." }
  ];
  const context = {
    pool,
    category: "essentials",
    language: "spanish",
    englishRoleplayAnswerByPrompt: new Map(),
    randomFn: () => 0.5
  };

  const forward = createQuestion(item, "build_sentence", context, false);
  assert.equal(forward.translation, "I save time.");
  assert.deepEqual(forward.wordGlossary, { ahorro: "I save", tiempo: "time" });

  const reverse = createQuestion(item, "build_sentence", context, true);
  assert.equal(reverse.direction, "reverse");
  assert.equal(reverse.translation, undefined);
});

test("a roleplay never offers as wrong a sentence that differs from its answer in one word", () => {
  const { createQuestion } = require("../data/session/questions.ts");
  const item = {
    id: "es-rp-name",
    level: "a1",
    difficulty: "a1",
    prompt: "Choose the best response. Someone says '¿Cómo te llamas?'",
    correctAnswer: "Me llamo Carlos.",
    exerciseType: "roleplay"
  };
  const pool = [
    item,
    { id: "es-name-2", level: "a1", prompt: "Say: My name is María.", correctAnswer: "Me llamo María." },
    { id: "es-p1", level: "a1", prompt: "Say: Nice to meet you.", correctAnswer: "Mucho gusto." },
    { id: "es-p2", level: "a1", prompt: "Say: Goodbye.", correctAnswer: "Adiós." },
    { id: "es-p3", level: "a1", prompt: "Say: You're welcome.", correctAnswer: "De nada." },
    { id: "es-p4", level: "a1", prompt: "Say: Yes, please.", correctAnswer: "Sí, por favor." }
  ];

  for (let seed = 0; seed < 20; seed++) {
    const question = createQuestion(item, "roleplay", {
      pool,
      category: "essentials",
      language: "spanish",
      englishRoleplayAnswerByPrompt: new Map(),
      randomFn: () => (seed * 0.049) % 1
    });
    assert.ok(question.options.includes("Me llamo Carlos."));
    assert.ok(!question.options.includes("Me llamo María."), `seed ${seed}: ${question.options}`);
  }

  // Where the prompt names the sentence, the near-identical one stays a fair distractor.
  const named = { ...pool[1], id: "es-name-3", correctAnswer: "Me llamo Carlos.", prompt: "Say: My name is Carlos." };
  const options = new Set<string>();
  for (let seed = 0; seed < 20; seed++) {
    const question = createQuestion(named, "dialogue_turn", {
      pool,
      category: "essentials",
      language: "spanish",
      englishRoleplayAnswerByPrompt: new Map(),
      randomFn: () => (seed * 0.049) % 1
    });
    question.options.forEach((option: string) => options.add(option));
  }
  assert.ok(options.has("Me llamo María."));
});

test("a reverse word bank never adds words from the item's own translation as noise", () => {
  const { createQuestion } = require("../data/session/questions.ts");
  const item = {
    id: "ru-enjoy",
    level: "b1",
    difficulty: "b1",
    prompt: "Say: I used to think Russian was very difficult, but now I enjoy it.",
    correctAnswer: "Раньше я думал, что русский язык очень сложный, но теперь он мне нравится.",
    translation: "I used to think the Russian language was very difficult, but now I like it."
  };
  const pool = [
    item,
    { id: "ru-p1", level: "b1", prompt: "Say: I like this book.", correctAnswer: "Мне нравится эта книга." },
    { id: "ru-p2", level: "b1", prompt: "Say: The language is beautiful.", correctAnswer: "Язык красивый." },
    { id: "ru-p3", level: "b1", prompt: "Say: Walking every morning helps.", correctAnswer: "Прогулки каждое утро помогают." }
  ];

  for (let seed = 0; seed < 20; seed++) {
    const question = createQuestion(item, "build_sentence", {
      pool,
      category: "essentials",
      language: "russian",
      englishRoleplayAnswerByPrompt: new Map(),
      randomFn: () => (seed * 0.049) % 1
    }, true);
    assert.equal(question.direction, "reverse");
    const words = question.tokens.map((token: string) => token.toLowerCase().replace(/[.?!]+$/, ""));
    assert.ok(words.includes("enjoy"));
    for (const word of ["like", "language"]) {
      assert.ok(!words.includes(word), `seed ${seed}: "${word}" in ${question.tokens}`);
    }
  }
});
