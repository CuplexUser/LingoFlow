export const PAGE_PATHS = {
  bookmarks: "/bookmarks",
  knowledge: "/knowledge",
  learn: "/learn",
  practice: "/practice",
  story: "/story",
  contribute: "/contribute",
  setup: "/setup",
  stats: "/stats",
  admin: "/admin"
} as const;

export const AUTH_PATHS = {
  login: "/login",
  register: "/register",
  forgotPassword: "/forgot-password",
  resetPassword: "/reset-password",
  verifyEmail: "/verify-email"
} as const;

export const THEME_STORAGE_KEY = "lingoflow_theme_mode";
export const AUTH_TOKEN_STORAGE_KEY = "lingoflow_auth_token";

export const DEFAULT_DRAFT = {
  nativeLanguage: "english",
  targetLanguage: "spanish",
  dailyGoal: 30,
  dailyMinutes: 20,
  weeklyGoalSessions: 5,
  selfRatedLevel: "a1",
  learnerName: "Learner",
  learnerBio: "",
  focusArea: "",
  unlockAllLessons: false,
  speechRate: 0.92
} as const;

export type ThemeMode = "auto" | "light" | "dark";

// What a learner can say is wrong with an exercise, shared by the session's report panel
// and the admin Reports tab.
export const CONTENT_REPORT_REASONS = [
  { id: "several-answers", label: "My answer should be accepted" },
  { id: "wrong-answer", label: "The answer is wrong" },
  { id: "hint", label: "A translation or word hint is wrong" },
  { id: "typo", label: "Typo or grammar mistake" },
  { id: "other", label: "Something else" }
] as const;

export const CONTENT_REPORT_STATUSES = [
  { id: "open", label: "Open" },
  { id: "in_progress", label: "In progress" },
  { id: "resolved", label: "Resolved" },
  { id: "dismissed", label: "Dismissed" }
] as const;
