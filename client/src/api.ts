import { AUTH_TOKEN_STORAGE_KEY } from "./constants";
import type {
  LanguageOption,
  LearnerProgress,
  LearnerSettings,
  ProgressOverview,
  StatsData,
  CourseCategory
} from "./types/course";
import type { ContributionModerationStatus, ContributionSubmission } from "./types/contribution";
import type { KnowledgeMap } from "./types/knowledge";
import type {
  Story,
  StorySummary,
  SavedWord,
  StoryCompletionResult,
  ReadingStats
} from "./types/story";
import type {
  ActiveSession,
  BuildSentenceQuestion,
  ClozeSentenceQuestion,
  FlashcardQuestion,
  MatchingPair,
  MatchingQuestion,
  MultipleChoiceQuestion,
  PracticeListenQuestion,
  PracticeWordsQuestion,
  PronunciationQuestion,
  RoleplayQuestion,
  SessionAttempt,
  SessionQuestion
} from "./types/session";

export type SpeedMatchPoolResponse = {
  pairs: MatchingPair[];
  highscore: number;
};

export type SpeedMatchScoreResponse = {
  highscore: number;
  isNewBest: boolean;
};

type ApiRequestOptions = RequestInit & { headers?: HeadersInit };

type ApiErrorPayload = {
  error?: string;
  code?: string;
};

// A failed request, with the HTTP status and the server's error code when it sent one.
export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export type WordTranslationCounts = {
  libretranslate: number;
  content: number;
  total: number;
  // Words LibreTranslate couldn't translate, skipped for a week before they're tried again.
  misses: number;
};

export type WordCacheRebuildScope = "content" | "all";

export type WordPrefetchResult = {
  total: number;
  cursor: number;
  done: boolean;
  checked: number;
  translated: number;
  remaining: number;
};

export type AuthUser = {
  id: number;
  email: string;
  displayName: string;
  emailVerified?: boolean;
  authProvider?: string;
  canModerateCommunityExercises?: boolean;
};

export type AuthSuccessPayload = {
  token: string;
  user: AuthUser;
};

export type RegisterPayload = {
  displayName: string;
  email: string;
  password: string;
};

export type LoginPayload = {
  email: string;
  password: string;
};

export type VerifyEmailPayload = {
  token: string;
};

export type ResendVerificationPayload = {
  email: string;
};

export type ForgotPasswordPayload = {
  email: string;
};

export type ResetPasswordPayload = {
  token: string;
  password: string;
};

export type ChangePasswordPayload = {
  currentPassword: string;
  newPassword: string;
};

export type AdminUserSort = "created" | "active" | "xp" | "logins";

export type AdminUser = {
  id: number;
  email: string;
  displayName: string;
  authProvider: string;
  emailVerified: boolean;
  createdAt: string | null;
  lastLoginAt: string | null;
  loginCount: number;
  lastActiveDay: string | null;
  activeDays30: number;
  totalXp: number;
  // Courses the user has done lessons in, most recent first.
  languages: Array<{ language: string; sessions: number; lastAt: string | null }>;
  // An active store subscription, an active admin grant, and/or PREMIUM_ACCOUNT_EMAILS.
  // lifetime: a one-time Premium Lifetime purchase, which has no expiresAt.
  subscription: { expiresAt: string | null; store: string; productId: string; lifetime: boolean } | null;
  grant: { expiresAt: string | null; note: string; createdAt: string | null } | null;
  onPremiumAccountList: boolean;
};

export type AdminUserListResponse = {
  total: number;
  users: AdminUser[];
};

export type AdminUserStatsDay = {
  date: string;
  signups: number;
  totalUsers: number;
  activeUsers: number;
  activeWeb: number;
  activeAndroid: number;
  logins: number;
};

export type AdminUserStats = {
  days: number;
  trackingSince: string | null;
  totals: {
    users: number;
    verified: number;
    google: number;
    newLast7Days: number;
    newLast30Days: number;
    premiumSubscriptions: number;
    premiumLifetime: number;
    premiumGrants: number;
  };
  active: {
    today: number;
    last7Days: number;
    last30Days: number;
    last30DaysWeb: number;
    last30DaysAndroid: number;
  };
  logins: {
    last7Days: number;
    last30Days: number;
    usersLast30Days: number;
  };
  // Lessons per course, busiest first.
  languages: AdminCourseLanguage[];
  daily: AdminUserStatsDay[];
};

export type AdminCourseLanguage = {
  language: string;
  users: number;
  sessions: number;
  usersLast30Days: number;
  sessionsLast30Days: number;
};

export type DeleteAccountPayload = {
  password?: string;
  confirmEmail?: string;
  confirmDelete: boolean;
};

export type CommunityExercisePayload = {
  language: string;
  category: string;
  prompt: string;
  correctAnswer: string;
  hints?: string[];
  difficulty?: string;
  audioUrl?: string;
  imageUrl?: string;
  culturalNote?: string;
  exerciseType?: string;
};

export type CommunityContributionListResponse = {
  ok?: boolean;
  canModerate: boolean;
  scope: "mine" | "all";
  submissions: ContributionSubmission[];
};

export type CommunityContributionUpdatePayload = {
  moderationStatus: ContributionModerationStatus;
  reviewerComment?: string;
};

export type SessionStartPayload = {
  language: string;
  category: string;
  count: number;
  mode?: string;
  // Practice one skill from the knowledge map.
  skill?: string;
};

export type SessionCompletePayload = {
  sessionId: string;
  language: string;
  category: string;
  attempts: SessionAttempt[];
  hintsUsed: number;
  revealedAnswers: number;
};

export type Bookmark = {
  id: number;
  questionId: string;
  prompt: string;
  answer: string;
  language: string;
  category: string;
  createdAt: string;
};

export type BookmarkToggleResponse = { ok: boolean; bookmarked: boolean };

export type MessageResponse = {
  ok?: boolean;
  message?: string;
};

export type ContentLevelStats = {
  a1: number;
  a2: number;
  b1: number;
  b2: number;
  total: number;
  types: Record<string, number>;
};

export type ContentStoryStats = {
  a1: number;
  a2: number;
  b1: number;
  b2: number;
  total: number;
  sentences: number;
};

export type ContentReportReason = "several-answers" | "wrong-answer" | "hint" | "typo" | "other";
export type ContentReportStatus = "open" | "in_progress" | "resolved" | "dismissed";

// An exercise learners reported, with how many did, for which reasons, and what they wrote.
export type ContentReport = {
  language: string;
  itemId: string;
  status: ContentReportStatus;
  reports: number;
  reasons: Partial<Record<ContentReportReason, number>>;
  comments: { text: string; reason: ContentReportReason; createdAt: string }[];
  lastReportedAt: string;
  resolvedAt: string | null;
  category: string;
  level: string;
  exerciseType: string;
  prompt: string;
  correctAnswer: string;
  acceptedAnswers: string[];
  translation: string;
  // The exercise is no longer in the content (its id changed or it was removed).
  missing: boolean;
};

export type ContentStatsData = {
  languages: { id: string; label: string; flag: string }[];
  categories: { id: string; label: string }[];
  levels: string[];
  coverage: Record<string, Record<string, ContentLevelStats>>;
  stories: Record<string, ContentStoryStats>;
};

export type Achievement = {
  id: string;
  name: string;
  description: string;
  icon: string;
  earnedAt: string;
};

export type CompleteSessionResponse = {
  evaluated: {
    score: number;
    maxScore: number;
    mistakes: number;
  };
  xpGained: number;
  streak?: number;
  learnerLevel?: number;
  mastery: number;
  levelUnlocked: string;
  unlockedAchievements?: Achievement[];
};

type RawSessionQuestion = Record<string, unknown>;
type RawActiveSession = Omit<ActiveSession, "questions"> & {
  questions?: unknown;
};

const API_BASE = (import.meta.env.VITE_API_BASE || "/api").replace(/\/$/, "");

let authToken: string | null = null;

if (typeof window !== "undefined") {
  authToken = window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
}

function setAuthToken(token: string | null | undefined): void {
  authToken = token || null;
  if (typeof window === "undefined") return;
  if (authToken) {
    window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, authToken);
  } else {
    window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
  }
}

function getAuthToken(): string | null {
  return authToken;
}

function clearAuthToken(): void {
  setAuthToken(null);
}

function getGoogleOAuthStartUrl(): string {
  return `${API_BASE}/auth/google/start`;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function asStringRecord(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof k === "string" && typeof v === "string") result[k] = v;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function asStringRecordArray(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    : [];
}

function mapSessionQuestion(rawQuestion: RawSessionQuestion): SessionQuestion {
  const base = {
    id: asString(rawQuestion.id),
    prompt: asString(rawQuestion.prompt),
    audioUrl: asOptionalString(rawQuestion.audioUrl),
    imageUrl: asOptionalString(rawQuestion.imageUrl),
    culturalNote: asOptionalString(rawQuestion.culturalNote),
    hints: asStringArray(rawQuestion.hints),
    wordGlossary: asStringRecord(rawQuestion.wordGlossary),
    direction: rawQuestion.direction === "reverse" ? "reverse" as const : undefined,
    sourceText: asOptionalString(rawQuestion.sourceText),
    skills: asStringArray(rawQuestion.skills)
  };
  const type = asString(rawQuestion.type);

  if (type === "mc_sentence" || type === "dialogue_turn") {
    const question: MultipleChoiceQuestion = {
      ...base,
      type,
      answer: asString(rawQuestion.answer),
      options: asStringArray(rawQuestion.options)
    };
    return question;
  }
  if (type === "roleplay") {
    const question: RoleplayQuestion = {
      ...base,
      type,
      answer: asString(rawQuestion.answer),
      options: asStringArray(rawQuestion.options),
      answerEnglish: asOptionalString(rawQuestion.answerEnglish)
    };
    return question;
  }
  if (type === "practice_listen") {
    const question: PracticeListenQuestion = {
      ...base,
      type,
      answer: asString(rawQuestion.answer),
      options: asStringArray(rawQuestion.options)
    };
    return question;
  }
  if (type === "cloze_sentence") {
    const question: ClozeSentenceQuestion = {
      ...base,
      type,
      answer: asOptionalString(rawQuestion.answer),
      clozeAnswer: asString(rawQuestion.clozeAnswer),
      acceptedClozeAnswers: asStringArray(rawQuestion.acceptedClozeAnswers),
      clozeText: asString(rawQuestion.clozeText),
      clozeOptions: asStringArray(rawQuestion.clozeOptions),
      translation: asOptionalString(rawQuestion.translation)
    };
    return question;
  }
  if (type === "build_sentence" || type === "dictation_sentence") {
    const question: BuildSentenceQuestion = {
      ...base,
      type,
      answer: asString(rawQuestion.answer),
      tokens: asStringArray(rawQuestion.tokens),
      acceptedAnswers: asStringArray(rawQuestion.acceptedAnswers)
    };
    return question;
  }
  if (type === "flashcard") {
    const question: FlashcardQuestion = {
      ...base,
      type,
      answer: asOptionalString(rawQuestion.answer),
      front: asOptionalString(rawQuestion.front),
      back: asOptionalString(rawQuestion.back)
    };
    return question;
  }
  if (type === "pronunciation" || type === "practice_speak") {
    const question: PronunciationQuestion = {
      ...base,
      type,
      answer: asString(rawQuestion.answer),
      acceptedAnswers: asStringArray(rawQuestion.acceptedAnswers)
    };
    return question;
  }
  if (type === "matching") {
    const question: MatchingQuestion = {
      ...base,
      type,
      pairs: asStringRecordArray(rawQuestion.pairs).map((pair) => ({
        prompt: asString(pair.prompt),
        answer: asString(pair.answer)
      }))
    };
    return question;
  }
  if (type === "practice_words") {
    const question: PracticeWordsQuestion = {
      ...base,
      type,
      pairs: asStringRecordArray(rawQuestion.pairs).map((pair) => ({
        left: asString(pair.left),
        right: asString(pair.right)
      }))
    };
    return question;
  }

  const fallback: MultipleChoiceQuestion = {
    ...base,
    type: "mc_sentence",
    answer: asString(rawQuestion.answer),
    options: asStringArray(rawQuestion.options)
  };
  return fallback;
}

export function normalizeActiveSession(rawSession: RawActiveSession): ActiveSession {
  return {
    sessionId: asString(rawSession.sessionId),
    language: asString(rawSession.language),
    category: asString(rawSession.category),
    categoryLabel: asString(rawSession.categoryLabel),
    recommendedLevel: asString(rawSession.recommendedLevel),
    practiceMode: rawSession.practiceMode,
    isDailyChallenge: Boolean(rawSession.isDailyChallenge),
    dailyChallengeDate: asOptionalString(rawSession.dailyChallengeDate),
    isMistakeReview: Boolean(rawSession.isMistakeReview),
    resumeState: rawSession.resumeState,
    questions: Array.isArray(rawSession.questions)
      ? rawSession.questions
          .filter((question): question is RawSessionQuestion => Boolean(question) && typeof question === "object")
          .map(mapSessionQuestion)
      : []
  };
}

async function request<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("Content-Type", "application/json");

  if (authToken) {
    headers.set("Authorization", `Bearer ${authToken}`);
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers
  });

  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json")
    ? await response.json()
    : null;

  if (!response.ok) {
    const errorPayload = payload as ApiErrorPayload | null;
    throw new ApiError(
      errorPayload?.error || `Request failed: ${response.status}`,
      response.status,
      errorPayload?.code
    );
  }

  return payload as T;
}

export const api = {
  getAuthToken,
  setAuthToken,
  clearAuthToken,
  getGoogleOAuthStartUrl,
  register: (payload: RegisterPayload) =>
    request<{ ok: boolean; requiresEmailVerification?: boolean; message?: string }>(
      "/auth/register",
      { method: "POST", body: JSON.stringify(payload) }
    ),
  login: (payload: LoginPayload) =>
    request<AuthSuccessPayload>("/auth/login", { method: "POST", body: JSON.stringify(payload) }),
  resendVerification: (payload: ResendVerificationPayload) =>
    request<MessageResponse>(
      "/auth/resend-verification",
      { method: "POST", body: JSON.stringify(payload) }
    ),
  forgotPassword: (payload: ForgotPasswordPayload) =>
    request<MessageResponse>(
      "/auth/forgot-password",
      { method: "POST", body: JSON.stringify(payload) }
    ),
  resetPassword: (payload: ResetPasswordPayload) =>
    request<MessageResponse>(
      "/auth/reset-password",
      { method: "POST", body: JSON.stringify(payload) }
    ),
  changePassword: (payload: ChangePasswordPayload) =>
    request<MessageResponse>(
      "/auth/change-password",
      { method: "POST", body: JSON.stringify(payload) }
    ),
  deleteAccount: (payload: DeleteAccountPayload) =>
    request<MessageResponse>(
      "/auth/delete-account",
      { method: "POST", body: JSON.stringify(payload) }
    ),
  verifyEmail: (payload: VerifyEmailPayload) =>
    request<MessageResponse>(
      "/auth/verify-email",
      { method: "POST", body: JSON.stringify(payload) }
    ),
  getMe: () => request<{ user: AuthUser }>("/auth/me"),
  trackLoginPageVisit: () =>
    request<{ ok: boolean }>("/visitors/login", { method: "POST", body: JSON.stringify({}) }),
  getLanguages: () => request<LanguageOption[]>("/languages"),
  getCourse: (language: string) =>
    request<CourseCategory[]>(`/course?language=${encodeURIComponent(language)}`),
  startSession: (payload: SessionStartPayload) =>
    request<RawActiveSession>("/session/start", { method: "POST", body: JSON.stringify(payload) })
      .then(normalizeActiveSession),
  startDailyChallenge: (payload: { language: string }) =>
    request<RawActiveSession>("/session/daily", { method: "POST", body: JSON.stringify(payload) })
      .then(normalizeActiveSession),
  getSettings: () => request<LearnerSettings>("/settings"),
  saveSettings: (payload: LearnerSettings) =>
    request<LearnerSettings>("/settings", { method: "PUT", body: JSON.stringify(payload) }),
  getProgress: (language?: string) =>
    request<LearnerProgress>(`/progress${language ? `?language=${encodeURIComponent(language)}` : ""}`),
  getProgressOverview: () => request<ProgressOverview>("/progress-overview"),
  getStats: (language?: string) =>
    request<StatsData>(`/stats${language ? `?language=${encodeURIComponent(language)}` : ""}`),
  getKnowledge: (language: string) =>
    request<KnowledgeMap>(`/knowledge?language=${encodeURIComponent(language)}`),
  completeSession: (payload: SessionCompletePayload) =>
    request<CompleteSessionResponse>("/session/complete", { method: "POST", body: JSON.stringify(payload) }),
  getAchievements: () => request<Achievement[]>("/user/achievements"),
  reportContent: (payload: {
    language: string;
    itemId: string;
    reason: ContentReportReason;
    comment?: string;
  }) =>
    request<{ ok: boolean }>("/content/report", { method: "POST", body: JSON.stringify(payload) }),
  getCommunityContributions: (params: {
    scope?: "mine" | "all";
    status?: ContributionModerationStatus | "";
    language?: string;
    category?: string;
    limit?: number;
  } = {}) => {
    const searchParams = new URLSearchParams();
    if (params.scope) searchParams.set("scope", params.scope);
    if (params.status) searchParams.set("status", params.status);
    if (params.language) searchParams.set("language", params.language);
    if (params.category) searchParams.set("category", params.category);
    if (params.limit) searchParams.set("limit", String(params.limit));
    const query = searchParams.toString();
    return request<CommunityContributionListResponse>(`/community/contributions${query ? `?${query}` : ""}`);
  },
  updateCommunityContributionStatus: (id: number, payload: CommunityContributionUpdatePayload) =>
    request<{ ok?: boolean; message?: string; submission?: ContributionSubmission }>(
      `/community/contributions/${id}`,
      { method: "PATCH", body: JSON.stringify(payload) }
    ),
  getPendingContributionCount: () =>
    request<{ count: number }>("/community/contributions/pending-count"),
  contributeExercise: (payload: CommunityExercisePayload) =>
    request<MessageResponse>("/community/contribute", { method: "POST", body: JSON.stringify(payload) }),
  getBookmarks: (language?: string) =>
    request<Bookmark[]>(`/bookmarks${language ? `?language=${encodeURIComponent(language)}` : ""}`),
  addBookmark: (payload: { questionId: string; prompt: string; answer: string; language: string; category: string }) =>
    request<BookmarkToggleResponse>("/bookmarks", { method: "POST", body: JSON.stringify(payload) }),
  removeBookmark: (questionId: string) =>
    request<BookmarkToggleResponse>(`/bookmarks/${encodeURIComponent(questionId)}`, { method: "DELETE" }),
  getSpeedMatchPool: (language: string) =>
    request<SpeedMatchPoolResponse>(`/practice/speed-match?language=${encodeURIComponent(language)}`),
  submitSpeedMatchScore: (language: string, score: number) =>
    request<SpeedMatchScoreResponse>("/practice/speed-match/score", {
      method: "POST",
      body: JSON.stringify({ language, score })
    }),
  getStories: (params: { language?: string; level?: string; category?: string } = {}): Promise<StorySummary[]> => {
    const search = new URLSearchParams();
    if (params.language) search.set("language", params.language);
    if (params.level) search.set("level", params.level);
    if (params.category) search.set("category", params.category);
    const query = search.toString();
    return request<StorySummary[]>(`/stories${query ? `?${query}` : ""}`);
  },
  getStory: (id: string): Promise<Story> => request<Story>(`/stories/${encodeURIComponent(id)}`),
  getRecommendedStory: (language?: string): Promise<StorySummary | null> =>
    request<StorySummary | null>(
      `/stories/recommended${language ? `?language=${encodeURIComponent(language)}` : ""}`
    ),
  getReadingStats: (language?: string): Promise<ReadingStats> =>
    request<ReadingStats>(
      `/stories/stats${language ? `?language=${encodeURIComponent(language)}` : ""}`
    ),
  saveStoryProgress: (id: string, sentenceIndex: number): Promise<{ ok: boolean }> =>
    request<{ ok: boolean }>(`/stories/${encodeURIComponent(id)}/progress`, {
      method: "POST",
      body: JSON.stringify({ sentenceIndex })
    }),
  completeStory: (id: string, answers?: number[]): Promise<StoryCompletionResult> =>
    request<StoryCompletionResult>(`/stories/${encodeURIComponent(id)}/complete`, {
      method: "POST",
      body: JSON.stringify({ answers: answers ?? [] })
    }),
  getSavedWords: (language?: string): Promise<SavedWord[]> =>
    request<SavedWord[]>(`/saved-words${language ? `?language=${encodeURIComponent(language)}` : ""}`),
  saveWord: (payload: { language: string; word: string; translation: string; storyId: string; category: string }) =>
    request<{ ok: boolean; saved: boolean }>("/saved-words", { method: "POST", body: JSON.stringify(payload) }),
  removeSavedWord: (word: string, language: string) =>
    request<{ ok: boolean; saved: boolean }>(
      `/saved-words/${encodeURIComponent(word)}?language=${encodeURIComponent(language)}`,
      { method: "DELETE" }
    ),
  getContentStats: () => request<ContentStatsData>("/admin/content-stats"),
  getContentReports: (status: ContentReportStatus = "open") =>
    request<{ reports: ContentReport[] }>(`/admin/content-reports?status=${status}`),
  getOpenContentReportCount: () => request<{ count: number }>("/admin/content-reports/count"),
  updateContentReportStatus: (payload: { language: string; itemId: string; status: ContentReportStatus }) =>
    request<{ ok: boolean; updated: number; openCount: number }>("/admin/content-reports", {
      method: "PATCH",
      body: JSON.stringify(payload)
    }),
  fetchWordTranslations: (lang: string, words: string[]): Promise<Record<string, string>> => {
    if (!words.length) return Promise.resolve({});
    const params = new URLSearchParams({ lang, words: words.join(",") });
    return request<{ translations: Record<string, string> }>(`/dictionary/batch?${params}`)
      .then((r) => r.translations ?? {})
      .catch(() => ({}));
  },
  prefetchWordTranslations: (language: string, cursor: number): Promise<WordPrefetchResult> =>
    request<WordPrefetchResult>("/admin/word-translations/prefetch", {
      method: "POST",
      body: JSON.stringify({ language, cursor })
    }),
  // "content" re-seeds the content entries and keeps LibreTranslate's; "all" empties the
  // whole cache first.
  rebuildWordTranslations: (scope: WordCacheRebuildScope = "content"): Promise<{ rebuilt: number }> =>
    request<{ rebuilt: number }>("/admin/word-translations/rebuild", {
      method: "POST",
      body: JSON.stringify({ scope })
    }),
  getWordTranslationCounts: (): Promise<WordTranslationCounts> =>
    request<WordTranslationCounts>("/admin/word-translations/counts"),
  getAdminUsers: (params: { search?: string; sort?: AdminUserSort; limit?: number; offset?: number } = {}) => {
    const search = new URLSearchParams();
    if (params.search) search.set("search", params.search);
    if (params.sort) search.set("sort", params.sort);
    if (params.limit) search.set("limit", String(params.limit));
    if (params.offset) search.set("offset", String(params.offset));
    const query = search.toString();
    return request<AdminUserListResponse>(`/admin/users${query ? `?${query}` : ""}`);
  },
  getAdminUserStats: (days: number) =>
    request<AdminUserStats>(`/admin/user-stats?days=${encodeURIComponent(String(days))}`),
  grantPremium: (userId: number, payload: { expiresAt: string | null; note: string }) =>
    request<{ ok: boolean }>(`/admin/users/${userId}/premium`, { method: "PUT", body: JSON.stringify(payload) }),
  revokePremium: (userId: number) =>
    request<{ ok: boolean; revoked: boolean }>(`/admin/users/${userId}/premium`, { method: "DELETE" })
};
