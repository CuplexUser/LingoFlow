const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { db, getDriver, resetDriver } = require("./db/driver.ts");

// The SQLite driver owns the on-disk location; this is only needed so the
// one-time legacy JSON import can look beside the database file. On Postgres
// there is no local data directory and the legacy import does not run.
function legacyJsonPath(): string | null {
  const driver = getDriver();
  if (driver.dialect !== "sqlite") return null;
  return path.join(path.dirname(driver.dbPath), "lingoflow.db.json");
}

async function tableExists(tableName: string) {
  return db.tableExists(tableName);
}

async function tableHasColumn(tableName: string, columnName: string) {
  const columns = await db.columnInfo(tableName);
  return columns.some((column: any) => column.name === columnName);
}

async function createUsersTable() {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT 'Learner',
      email_verified INTEGER NOT NULL DEFAULT 0,
      auth_provider TEXT NOT NULL DEFAULT 'local',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

async function ensureUsersColumns() {
  const columns = await db.columnInfo("users");
  const names = new Set(columns.map((column) => column.name));

  if (!names.has("email_verified")) {
    await db.exec("ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0");
  }

  if (!names.has("auth_provider")) {
    await db.exec("ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'local'");
  }
}

async function migrateLegacySingleUserSchema() {
  if (!await tableExists("settings") || await tableHasColumn("settings", "user_id")) return;

  const runMigration = db.transaction(async () => {
    await createUsersTable();
    await db.prepare(`
      INSERT INTO users (id, email, password_hash, display_name)
      VALUES (1, 'local@lingoflow.dev', 'local-user-no-password', 'Learner')
      ON CONFLICT (id) DO NOTHING
    `).run();

    await db.exec(`
      ALTER TABLE settings RENAME TO settings_legacy;
      CREATE TABLE settings (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        native_language TEXT NOT NULL DEFAULT 'english',
        target_language TEXT NOT NULL DEFAULT 'spanish',
        daily_goal INTEGER NOT NULL DEFAULT 30,
        daily_minutes INTEGER NOT NULL DEFAULT 20,
        weekly_goal_sessions INTEGER NOT NULL DEFAULT 5,
        self_rated_level TEXT NOT NULL DEFAULT 'a1',
        learner_name TEXT NOT NULL DEFAULT 'Learner',
        learner_bio TEXT NOT NULL DEFAULT '',
        focus_area TEXT NOT NULL DEFAULT '',
        unlock_all_lessons INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO settings (
        user_id, native_language, target_language, daily_goal, daily_minutes, weekly_goal_sessions,
        self_rated_level, learner_name, learner_bio, focus_area, unlock_all_lessons, updated_at
      )
      SELECT
        1,
        native_language,
        target_language,
        daily_goal,
        COALESCE(daily_minutes, 20),
        COALESCE(weekly_goal_sessions, 5),
        COALESCE(self_rated_level, 'a1'),
        COALESCE(learner_name, 'Learner'),
        COALESCE(learner_bio, ''),
        COALESCE(focus_area, ''),
        0,
        COALESCE(updated_at, CURRENT_TIMESTAMP)
      FROM settings_legacy
      LIMIT 1;
      DROP TABLE settings_legacy;
    `);

    await db.exec(`
      ALTER TABLE progress RENAME TO progress_legacy;
      CREATE TABLE progress (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        total_xp INTEGER NOT NULL DEFAULT 0,
        streak INTEGER NOT NULL DEFAULT 0,
        learner_level INTEGER NOT NULL DEFAULT 1,
        last_completed_date TEXT,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO progress (
        user_id, total_xp, streak, learner_level, last_completed_date, updated_at
      )
      SELECT
        1,
        COALESCE(total_xp, 0),
        COALESCE(streak, 0),
        COALESCE(learner_level, 1),
        last_completed_date,
        COALESCE(updated_at, CURRENT_TIMESTAMP)
      FROM progress_legacy
      LIMIT 1;
      DROP TABLE progress_legacy;
    `);

    if (await tableExists("category_progress")) {
      await db.exec(`
        ALTER TABLE category_progress RENAME TO category_progress_legacy;
        CREATE TABLE category_progress (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          language TEXT NOT NULL,
          category TEXT NOT NULL,
          mastery REAL NOT NULL DEFAULT 0,
          attempts INTEGER NOT NULL DEFAULT 0,
          total_answers INTEGER NOT NULL DEFAULT 0,
          correct_answers INTEGER NOT NULL DEFAULT 0,
          level_unlocked TEXT NOT NULL DEFAULT 'a1',
          last_practiced_at TEXT,
          UNIQUE(user_id, language, category)
        );
        INSERT INTO category_progress (
          user_id, language, category, mastery, attempts, total_answers, correct_answers, level_unlocked, last_practiced_at
        )
        SELECT
          1, language, category, mastery, attempts, total_answers, correct_answers, level_unlocked, last_practiced_at
        FROM category_progress_legacy;
        DROP TABLE category_progress_legacy;
      `);
    }

    if (await tableExists("session_history")) {
      await db.exec(`
        ALTER TABLE session_history RENAME TO session_history_legacy;
        CREATE TABLE session_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          language TEXT NOT NULL,
          category TEXT NOT NULL,
          score INTEGER NOT NULL,
          max_score INTEGER NOT NULL,
          accuracy REAL NOT NULL,
          xp_gained INTEGER NOT NULL,
          difficulty_level TEXT NOT NULL,
          completed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO session_history (
          user_id, language, category, score, max_score, accuracy, xp_gained, difficulty_level, completed_at
        )
        SELECT
          1, language, category, score, max_score, accuracy, xp_gained, difficulty_level, completed_at
        FROM session_history_legacy;
        DROP TABLE session_history_legacy;
      `);
    }

    if (await tableExists("active_sessions")) {
      await db.exec(`
        ALTER TABLE active_sessions RENAME TO active_sessions_legacy;
        CREATE TABLE active_sessions (
          session_id TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          language TEXT NOT NULL,
          category TEXT NOT NULL,
          difficulty_level TEXT NOT NULL,
          questions_json TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          completed INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          completed_at TEXT
        );
        INSERT INTO active_sessions (
          session_id, user_id, language, category, difficulty_level, questions_json, expires_at, completed, created_at, completed_at
        )
        SELECT
          session_id, 1, language, category, difficulty_level, questions_json, expires_at, completed, created_at, completed_at
        FROM active_sessions_legacy;
        DROP TABLE active_sessions_legacy;
      `);
    }

    if (await tableExists("daily_xp")) {
      await db.exec(`
        ALTER TABLE daily_xp RENAME TO daily_xp_legacy;
        CREATE TABLE daily_xp (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          language TEXT NOT NULL,
          date TEXT NOT NULL,
          xp INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(user_id, language, date)
        );
        INSERT INTO daily_xp (user_id, language, date, xp)
        SELECT 1, language, date, xp
        FROM daily_xp_legacy;
        DROP TABLE daily_xp_legacy;
      `);
    }

    if (await tableExists("item_progress")) {
      await db.exec(`
        ALTER TABLE item_progress RENAME TO item_progress_legacy;
        CREATE TABLE item_progress (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          language TEXT NOT NULL,
          category TEXT NOT NULL,
          item_id TEXT NOT NULL,
          objective TEXT NOT NULL,
          ease REAL NOT NULL DEFAULT 1.8,
          streak INTEGER NOT NULL DEFAULT 0,
          attempts INTEGER NOT NULL DEFAULT 0,
          correct INTEGER NOT NULL DEFAULT 0,
          error_count INTEGER NOT NULL DEFAULT 0,
          last_error_type TEXT NOT NULL DEFAULT '',
          last_seen_date TEXT,
          next_due_date TEXT,
          UNIQUE(user_id, language, category, item_id)
        );
        INSERT INTO item_progress (
          user_id, language, category, item_id, objective, ease, streak, attempts, correct, error_count, last_error_type, last_seen_date, next_due_date
        )
        SELECT
          1, language, category, item_id, objective, ease, streak, attempts, correct, error_count, last_error_type, last_seen_date, next_due_date
        FROM item_progress_legacy;
        DROP TABLE item_progress_legacy;
      `);
    }

    if (await tableExists("attempt_history")) {
      await db.exec(`
        ALTER TABLE attempt_history RENAME TO attempt_history_legacy;
        CREATE TABLE attempt_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id TEXT NOT NULL,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          language TEXT NOT NULL,
          category TEXT NOT NULL,
          item_id TEXT NOT NULL,
          objective TEXT NOT NULL,
          question_type TEXT NOT NULL,
          correct INTEGER NOT NULL,
          error_type TEXT NOT NULL DEFAULT 'none',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO attempt_history (
          session_id, user_id, language, category, item_id, objective, question_type, correct, error_type, created_at
        )
        SELECT
          session_id, 1, language, category, item_id, objective, question_type, correct, error_type, created_at
        FROM attempt_history_legacy;
        DROP TABLE attempt_history_legacy;
      `);
    }
  });

  await runMigration();
}


async function createCoreTables() {
  await db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    native_language TEXT NOT NULL DEFAULT 'english',
    target_language TEXT NOT NULL DEFAULT 'spanish',
    daily_goal INTEGER NOT NULL DEFAULT 30,
    daily_minutes INTEGER NOT NULL DEFAULT 20,
    weekly_goal_sessions INTEGER NOT NULL DEFAULT 5,
    self_rated_level TEXT NOT NULL DEFAULT 'a1',
    learner_name TEXT NOT NULL DEFAULT 'Learner',
    learner_bio TEXT NOT NULL DEFAULT '',
    focus_area TEXT NOT NULL DEFAULT '',
    unlock_all_lessons INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS progress (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    total_xp INTEGER NOT NULL DEFAULT 0,
    streak INTEGER NOT NULL DEFAULT 0,
    learner_level INTEGER NOT NULL DEFAULT 1,
    last_completed_date TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS language_progress (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    total_xp INTEGER NOT NULL DEFAULT 0,
    streak INTEGER NOT NULL DEFAULT 0,
    learner_level INTEGER NOT NULL DEFAULT 1,
    last_completed_date TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, language)
  );

  CREATE TABLE IF NOT EXISTS category_progress (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    category TEXT NOT NULL,
    mastery REAL NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    total_answers INTEGER NOT NULL DEFAULT 0,
    correct_answers INTEGER NOT NULL DEFAULT 0,
    level_unlocked TEXT NOT NULL DEFAULT 'a1',
    last_practiced_at TEXT,
    UNIQUE(user_id, language, category)
  );

  CREATE TABLE IF NOT EXISTS session_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    category TEXT NOT NULL,
    score INTEGER NOT NULL,
    max_score INTEGER NOT NULL,
    accuracy REAL NOT NULL,
    xp_gained INTEGER NOT NULL,
    difficulty_level TEXT NOT NULL,
    completed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS active_sessions (
    session_id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    category TEXT NOT NULL,
    difficulty_level TEXT NOT NULL,
    questions_json TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    completed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS daily_xp (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    date TEXT NOT NULL,
    xp INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(user_id, language, date)
  );

  CREATE TABLE IF NOT EXISTS item_progress (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    category TEXT NOT NULL,
    item_id TEXT NOT NULL,
    objective TEXT NOT NULL,
    ease REAL NOT NULL DEFAULT 1.8,
    streak INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    correct INTEGER NOT NULL DEFAULT 0,
    error_count INTEGER NOT NULL DEFAULT 0,
    last_error_type TEXT NOT NULL DEFAULT '',
    last_seen_date TEXT,
    next_due_date TEXT,
    UNIQUE(user_id, language, category, item_id)
  );

  CREATE TABLE IF NOT EXISTS attempt_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    category TEXT NOT NULL,
    item_id TEXT NOT NULL,
    objective TEXT NOT NULL,
    question_type TEXT NOT NULL,
    correct INTEGER NOT NULL,
    error_type TEXT NOT NULL DEFAULT 'none',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS email_verifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    consumed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS password_resets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    consumed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS exercise_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    category TEXT NOT NULL,
    item_id TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    correct_attempts INTEGER NOT NULL DEFAULT 0,
    completion_rate REAL NOT NULL DEFAULT 0,
    last_used_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, language, category, item_id)
  );

  CREATE TABLE IF NOT EXISTS community_exercises (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    category TEXT NOT NULL,
    prompt TEXT NOT NULL,
    correct_answer TEXT NOT NULL,
    hints_json TEXT NOT NULL DEFAULT '[]',
    difficulty TEXT NOT NULL DEFAULT 'a1',
    audio_url TEXT NOT NULL DEFAULT '',
    image_url TEXT NOT NULL DEFAULT '',
    cultural_note TEXT NOT NULL DEFAULT '',
    exercise_type TEXT NOT NULL DEFAULT 'build_sentence',
    moderation_status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS login_page_daily_stats (
    date TEXT PRIMARY KEY,
    total_visits INTEGER NOT NULL DEFAULT 0,
    unique_visitors INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS login_page_unique_visitors (
    date TEXT NOT NULL,
    visitor_hash TEXT NOT NULL,
    first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(date, visitor_hash)
  );

  CREATE TABLE IF NOT EXISTS bookmarks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    question_id TEXT NOT NULL,
    prompt TEXT NOT NULL,
    answer TEXT NOT NULL,
    language TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, question_id)
  );

  CREATE TABLE IF NOT EXISTS saved_words (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    word TEXT NOT NULL,
    translation TEXT NOT NULL DEFAULT '',
    story_id TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, language, word)
  );

  CREATE TABLE IF NOT EXISTS story_completions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    story_id TEXT NOT NULL,
    started_at TEXT,
    last_sentence_index INTEGER NOT NULL DEFAULT 0,
    quiz_score INTEGER,
    quiz_total INTEGER,
    xp_awarded INTEGER NOT NULL DEFAULT 0,
    completed_at TEXT,
    UNIQUE(user_id, story_id)
  );

  CREATE TABLE IF NOT EXISTS achievements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    achievement_id TEXT NOT NULL,
    earned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    UNIQUE(user_id, achievement_id)
  );

  CREATE TABLE IF NOT EXISTS content_versions (
    language TEXT NOT NULL,
    category TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(language, category)
  );
`);
}

async function createIndexes() {
  await db.exec(`
  CREATE INDEX IF NOT EXISTS idx_session_history_user_language_completed
  ON session_history(user_id, language, completed_at DESC);
  CREATE INDEX IF NOT EXISTS idx_attempt_history_user_language_created
  ON attempt_history(user_id, language, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_category_progress_user_language
  ON category_progress(user_id, language);
  CREATE INDEX IF NOT EXISTS idx_language_progress_user_language
  ON language_progress(user_id, language);
  CREATE INDEX IF NOT EXISTS idx_item_progress_user_language_category
  ON item_progress(user_id, language, category);
  CREATE INDEX IF NOT EXISTS idx_saved_words_user_language
  ON saved_words(user_id, language);
  CREATE INDEX IF NOT EXISTS idx_active_sessions_user
  ON active_sessions(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_email_verifications_token
  ON email_verifications(token);
  CREATE INDEX IF NOT EXISTS idx_password_resets_token
  ON password_resets(token);
  CREATE INDEX IF NOT EXISTS idx_exercise_usage_user_language_category
  ON exercise_usage(user_id, language, category, last_used_at DESC);
  CREATE INDEX IF NOT EXISTS idx_community_exercises_user_status
  ON community_exercises(user_id, moderation_status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_login_page_unique_visitors_date
  ON login_page_unique_visitors(date);
  CREATE INDEX IF NOT EXISTS idx_daily_xp_user_date
  ON daily_xp(user_id, date DESC);
  CREATE INDEX IF NOT EXISTS idx_daily_xp_user_language_date
  ON daily_xp(user_id, language, date DESC);
  CREATE INDEX IF NOT EXISTS idx_progress_user
  ON progress(user_id);
  CREATE INDEX IF NOT EXISTS idx_bookmarks_user
  ON bookmarks(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_achievements_user
  ON achievements(user_id, earned_at DESC);
  CREATE INDEX IF NOT EXISTS idx_story_completions_user_language
  ON story_completions(user_id, language);
`);
}

async function ensureSettingsColumns() {
  const columns = await db.columnInfo("settings");
  const names = new Set(columns.map((column) => column.name));

  if (!names.has("learner_name")) {
    await db.exec("ALTER TABLE settings ADD COLUMN learner_name TEXT NOT NULL DEFAULT 'Learner'");
  }

  if (!names.has("learner_bio")) {
    await db.exec("ALTER TABLE settings ADD COLUMN learner_bio TEXT NOT NULL DEFAULT ''");
  }

  if (!names.has("focus_area")) {
    await db.exec("ALTER TABLE settings ADD COLUMN focus_area TEXT NOT NULL DEFAULT ''");
  }

  if (!names.has("daily_minutes")) {
    await db.exec("ALTER TABLE settings ADD COLUMN daily_minutes INTEGER NOT NULL DEFAULT 20");
  }

  if (!names.has("weekly_goal_sessions")) {
    await db.exec("ALTER TABLE settings ADD COLUMN weekly_goal_sessions INTEGER NOT NULL DEFAULT 5");
  }

  if (!names.has("self_rated_level")) {
    await db.exec("ALTER TABLE settings ADD COLUMN self_rated_level TEXT NOT NULL DEFAULT 'a1'");
  }

  if (!names.has("unlock_all_lessons")) {
    await db.exec("ALTER TABLE settings ADD COLUMN unlock_all_lessons INTEGER NOT NULL DEFAULT 0");
  }

  if (!names.has("speech_rate")) {
    await db.exec("ALTER TABLE settings ADD COLUMN speech_rate REAL NOT NULL DEFAULT 0.92");
  }
}


async function ensureCommunityExercisesColumns() {
  const columns = await db.columnInfo("community_exercises");
  const names = new Set(columns.map((column: any) => column.name));

  if (!names.has("reviewer_comment")) {
    await db.exec("ALTER TABLE community_exercises ADD COLUMN reviewer_comment TEXT NOT NULL DEFAULT ''");
  }
  if (!names.has("reviewed_by")) {
    await db.exec("ALTER TABLE community_exercises ADD COLUMN reviewed_by INTEGER REFERENCES users(id)");
  }
  if (!names.has("reviewed_at")) {
    await db.exec("ALTER TABLE community_exercises ADD COLUMN reviewed_at TEXT");
  }
}


async function ensureItemProgressColumns() {
  const columns = await db.columnInfo("item_progress");
  const names = new Set(columns.map((column: any) => column.name));

  if (!names.has("flashcard_known")) {
    await db.exec("ALTER TABLE item_progress ADD COLUMN flashcard_known INTEGER NOT NULL DEFAULT 0");
  }
}


async function ensureLanguageProgressColumns() {
  const columns = await db.columnInfo("language_progress");
  const names = new Set(columns.map((column: any) => column.name));

  if (!names.has("speed_match_highscore")) {
    await db.exec("ALTER TABLE language_progress ADD COLUMN speed_match_highscore INTEGER NOT NULL DEFAULT 0");
  }
}


// Existing databases predate the Story Reader progress/quiz columns. The original
// table also had completed_at NOT NULL DEFAULT CURRENT_TIMESTAMP, but in-progress
// (resume) rows are inserted with completed_at NULL. SQLite cannot drop a column
// constraint via ALTER, so a legacy table is rebuilt; otherwise we just add columns.
async function ensureStoryCompletionsColumns() {
  if (!await tableExists("story_completions")) return;
  const info = () => db.columnInfo("story_completions");
  const completedAt = (await info()).find((column: any) => column.name === "completed_at");
  // Rebuilding a table to drop a NOT NULL is a SQLite workaround; Postgres
  // databases are always created fresh by this code and never hit the legacy shape.
  const legacyNotNull = db.dialect === "sqlite" && completedAt && completedAt.notNull;

  if (legacyNotNull) {
    // Rebuild with a nullable completed_at, preserving whatever columns already exist.
    const existing = new Set((await info()).map((column: any) => column.name));
    const carried = [
      "id",
      "user_id",
      "language",
      "story_id",
      "started_at",
      "last_sentence_index",
      "quiz_score",
      "quiz_total",
      "xp_awarded",
      "completed_at"
    ].filter((column) => existing.has(column));
    const rebuild = db.transaction(async () => {
      await db.exec(`
        CREATE TABLE story_completions_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          language TEXT NOT NULL,
          story_id TEXT NOT NULL,
          started_at TEXT,
          last_sentence_index INTEGER NOT NULL DEFAULT 0,
          quiz_score INTEGER,
          quiz_total INTEGER,
          xp_awarded INTEGER NOT NULL DEFAULT 0,
          completed_at TEXT,
          UNIQUE(user_id, story_id)
        );
      `);
      await db.exec(
        `INSERT INTO story_completions_new (${carried.join(", ")}) ` +
          `SELECT ${carried.join(", ")} FROM story_completions;`
      );
      await db.exec("DROP TABLE story_completions;");
      await db.exec("ALTER TABLE story_completions_new RENAME TO story_completions;");
    });
    await rebuild();
    await db.exec(
      "CREATE INDEX IF NOT EXISTS idx_story_completions_user_language ON story_completions(user_id, language);"
    );
    return;
  }

  const names = new Set((await info()).map((column: any) => column.name));
  if (!names.has("started_at")) {
    await db.exec("ALTER TABLE story_completions ADD COLUMN started_at TEXT");
  }
  if (!names.has("last_sentence_index")) {
    await db.exec("ALTER TABLE story_completions ADD COLUMN last_sentence_index INTEGER NOT NULL DEFAULT 0");
  }
  if (!names.has("quiz_score")) {
    await db.exec("ALTER TABLE story_completions ADD COLUMN quiz_score INTEGER");
  }
  if (!names.has("quiz_total")) {
    await db.exec("ALTER TABLE story_completions ADD COLUMN quiz_total INTEGER");
  }
  if (!names.has("xp_awarded")) {
    await db.exec("ALTER TABLE story_completions ADD COLUMN xp_awarded INTEGER NOT NULL DEFAULT 0");
  }
}

// The id=1 "local" account predates multi-user support; a fresh database still
// gets it so single-user installs and the content tooling have a user to attach to.
async function seedDefaultUser() {
  await db.prepare(`
    INSERT INTO users (id, email, password_hash, display_name, email_verified, auth_provider)
    VALUES (1, 'local@lingoflow.dev', 'local-user-no-password', 'Learner', 1, 'local')
    ON CONFLICT (id) DO NOTHING
  `).run();
  await ensureUserState(1);
  await bootstrapLanguageProgress();
  await db.prepare("UPDATE users SET email_verified = 1, auth_provider = 'local' WHERE id = 1").run();
  await resyncUsersSequence();
}

// A Postgres identity column does not advance when a row supplies its own id,
// so the seed row above leaves the users sequence at 1 and the first real
// registration collides on the primary key. SQLite's AUTOINCREMENT tracks
// MAX(id) on its own and needs nothing here.
async function resyncUsersSequence() {
  if (db.dialect !== "postgres") return;
  await db.prepare(
    "SELECT setval(pg_get_serial_sequence('users', 'id'), COALESCE((SELECT MAX(id) FROM users), 1))"
  ).get();
}

// Learners always study from English: prompts, hints and the UI are in English. The
// native_language column and the nativeLanguage settings field remain for older clients,
// but the value is fixed.
const NATIVE_LANGUAGE = "english";

function isValidLanguageId(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized) return false;
  return /^[a-z][a-z0-9-]*$/.test(normalized);
}

function normalizeLanguageId(value, fallback = "spanish") {
  const normalized = String(value || "").trim().toLowerCase();
  if (isValidLanguageId(normalized)) return normalized;
  const safeFallback = String(fallback || "").trim().toLowerCase();
  if (isValidLanguageId(safeFallback)) return safeFallback;
  return "spanish";
}

function normalizeTargetLanguageId(targetLanguage, nativeLanguage, fallback = "spanish") {
  const safeNativeLanguage = normalizeLanguageId(nativeLanguage, "english");
  const safeTargetLanguage = normalizeLanguageId(targetLanguage, fallback);
  if (safeTargetLanguage !== safeNativeLanguage) return safeTargetLanguage;

  const safeFallback = normalizeLanguageId(fallback, "spanish");
  if (safeFallback !== safeNativeLanguage) return safeFallback;
  return safeNativeLanguage === "english" ? "spanish" : "english";
}

async function ensureLanguageProgress(userId = 1, language = "spanish") {
  const safeLanguage = normalizeLanguageId(language, "spanish");
  await db.prepare(`
    INSERT INTO language_progress (
      user_id, language, total_xp, streak, learner_level
    )
    VALUES (?, ?, 0, 0, 1)
    ON CONFLICT (user_id, language) DO NOTHING
  `).run(userId, safeLanguage);
}

function computeStreakFromDatesDesc(datesDesc) {
  if (!Array.isArray(datesDesc) || !datesDesc.length) return 0;
  // If the most recent date is more than 1 day old the streak is already broken.
  const todayUtc = new Date();
  todayUtc.setUTCHours(0, 0, 0, 0);
  const mostRecent = new Date(`${datesDesc[0]}T00:00:00Z`);
  const diffFromToday = Math.floor((todayUtc.getTime() - mostRecent.getTime()) / 86400000);
  if (diffFromToday > 1) return 0;

  let streak = 1;
  let previous = mostRecent;
  for (let i = 1; i < datesDesc.length; i += 1) {
    const current = new Date(`${datesDesc[i]}T00:00:00Z`);
    const diffDays = Math.floor((previous.getTime() - current.getTime()) / (24 * 60 * 60 * 1000));
    if (diffDays !== 1) break;
    streak += 1;
    previous = current;
  }
  return streak;
}

// Returns the stored streak only if last_completed_date is today or yesterday.
// Prevents stale streaks from persisting when the user hasn't played in days.
function liveStreak(stored: number, lastCompletedDate: string | null): number {
  if (!lastCompletedDate || !stored) return 0;
  const todayUtc = new Date();
  todayUtc.setUTCHours(0, 0, 0, 0);
  const last = new Date(lastCompletedDate + "T00:00:00Z");
  const diffDays = Math.floor((todayUtc.getTime() - last.getTime()) / 86400000);
  return diffDays <= 1 ? stored : 0;
}

async function refreshAggregateProgressFromLanguageProgress(userId = 1) {
  const rows = await db.prepare(`
    SELECT total_xp, streak, learner_level, last_completed_date
    FROM language_progress
    WHERE user_id = ?
  `).all(userId);

  if (!rows.length) return;

  const totalXp = rows.reduce((sum, row) => sum + row.total_xp, 0);
  const streak = rows.reduce((max, row) => Math.max(max, row.streak || 0), 0);
  const lastCompletedDate = rows
    .map((row) => row.last_completed_date)
    .filter(Boolean)
    .sort((a, b) => (a < b ? 1 : -1))[0] || null;

  await db.prepare(`
    UPDATE progress
    SET total_xp = ?,
        streak = ?,
        learner_level = ?,
        last_completed_date = ?,
        updated_at = CURRENT_TIMESTAMP
    WHERE user_id = ?
  `).run(totalXp, streak, levelFromXp(totalXp), lastCompletedDate, userId);
}

async function sanitizeLanguageProgressRowsForUser(userId = 1) {
  const settingsRow = await db.prepare(`
    SELECT target_language
    FROM settings
    WHERE user_id = ?
  `).get(userId);
  const fallbackLanguage = normalizeLanguageId(settingsRow?.target_language, "spanish");

  const rows = await db.prepare(`
    SELECT id, language, total_xp, streak, learner_level, last_completed_date
    FROM language_progress
    WHERE user_id = ?
  `).all(userId);

  const invalidRows = rows.filter((row) => !isValidLanguageId(row.language));
  if (!invalidRows.length) return;

  const tx = db.transaction(async () => {
    await ensureLanguageProgress(userId, fallbackLanguage);

    const targetRow = await db.prepare(`
      SELECT id, total_xp, streak, learner_level, last_completed_date
      FROM language_progress
      WHERE user_id = ? AND language = ?
    `).get(userId, fallbackLanguage);

    const merged = invalidRows.reduce((acc, row) => ({
      totalXp: acc.totalXp + Number(row.total_xp || 0),
      streak: Math.max(acc.streak, Number(row.streak || 0)),
      learnerLevel: Math.max(acc.learnerLevel, Number(row.learner_level || 1)),
      lastCompletedDate: !acc.lastCompletedDate || (row.last_completed_date && row.last_completed_date > acc.lastCompletedDate)
        ? (row.last_completed_date || acc.lastCompletedDate)
        : acc.lastCompletedDate
    }), {
      totalXp: Number(targetRow.total_xp || 0),
      streak: Number(targetRow.streak || 0),
      learnerLevel: Number(targetRow.learner_level || 1),
      lastCompletedDate: targetRow.last_completed_date || null
    });

    await db.prepare(`
      UPDATE language_progress
      SET total_xp = ?,
          streak = ?,
          learner_level = ?,
          last_completed_date = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(
      merged.totalXp,
      merged.streak,
      merged.learnerLevel,
      merged.lastCompletedDate,
      targetRow.id
    );

    const invalidIds = invalidRows.map((row) => row.id);
    const placeholders = invalidIds.map(() => "?").join(", ");
    await db.prepare(`
      DELETE FROM language_progress
      WHERE user_id = ? AND id IN (${placeholders})
    `).run(userId, ...invalidIds);
  });

  await tx();
}

// Runs on every cold start. total_xp/streak/last_completed_date on language_progress (and
// the progress aggregate) are kept correct incrementally by real session completions -- see
// completeSession / completeStoryReading, which already update both tables directly. This
// function only needs to handle what those incremental updates cannot: backfilling rows for
// legacy session_history data, ensuring a row exists for every user's current target
// language, decaying a streak when a day passes with no activity (nothing else notices that),
// and repairing rows left over from old invalid language ids. Each step is batched across all
// users in one or two round trips rather than looping per user/row, since looping here used to
// cost seconds of sequential round trips per cold start once real users existed.
async function bootstrapLanguageProgress() {
  // 1. Backfill language_progress for any session_history rows that predate it. RETURNING
  // isolates just the newly-created rows so the per-row streak computation below (day-gap
  // logic that isn't portable SQL across SQLite/Postgres) only runs for genuinely new legacy
  // data, not for every row on every cold start.
  const backfilled = await db.prepare(`
    INSERT INTO language_progress (
      user_id, language, total_xp, streak, learner_level, last_completed_date
    )
    SELECT
      sh.user_id,
      sh.language,
      COALESCE(SUM(sh.xp_gained), 0),
      0,
      1,
      MAX(substr(sh.completed_at, 1, 10))
    FROM session_history sh
    GROUP BY sh.user_id, sh.language
    ON CONFLICT (user_id, language) DO NOTHING
    RETURNING user_id, language
  `).all();

  for (const row of backfilled) {
    const dates = await db.prepare(`
      SELECT DISTINCT substr(completed_at, 1, 10) AS completed_day
      FROM session_history
      WHERE user_id = ? AND language = ?
      ORDER BY completed_day DESC
    `).all(row.user_id, row.language);
    const streak = computeStreakFromDatesDesc(dates.map((entry) => entry.completed_day));
    if (streak > 0) {
      await db.prepare(`
        UPDATE language_progress SET streak = ?, updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND language = ?
      `).run(streak, row.user_id, row.language);
    }
  }

  // 2. Ensure every user has a language_progress row for their current target language, even
  // with zero sessions so far -- one batched insert instead of one round trip per user.
  const targetRows = await db.prepare(`SELECT user_id, target_language FROM settings`).all();
  const TARGET_CHUNK = 400; // 2 params/row, well under Postgres' 65535 bind limit
  for (let offset = 0; offset < targetRows.length; offset += TARGET_CHUNK) {
    const chunk = targetRows.slice(offset, offset + TARGET_CHUNK);
    const params: any[] = [];
    for (const row of chunk) params.push(row.user_id, normalizeLanguageId(row.target_language, "spanish"));
    const tuples = chunk.map(() => "(?, ?, 0, 0, 1)").join(", ");
    await db.prepare(`
      INSERT INTO language_progress (user_id, language, total_xp, streak, learner_level)
      VALUES ${tuples}
      ON CONFLICT (user_id, language) DO NOTHING
    `).run(...params);
  }

  // 3. Streak decay: a day can pass with no activity and nothing else notices, since decay
  // isn't triggered by an event the way an XP gain is. Reconcile that in one batched
  // statement instead of recomputing every row's full history on every cold start.
  const yesterday = toIsoDate(new Date(Date.now() - 86400000));
  const decayed = await db.prepare(`
    UPDATE language_progress
    SET streak = 0, updated_at = CURRENT_TIMESTAMP
    WHERE streak != 0 AND last_completed_date IS NOT NULL AND last_completed_date < ?
    RETURNING user_id
  `).all(yesterday);

  // 4. Data-integrity repair for legacy invalid language ids: checked in one query across all
  // rows instead of two round trips per user. The actual repair (rare in steady state -- it
  // only fires for users a bad language id was ever written for) stays in the existing helper.
  const allRows = await db.prepare(`SELECT user_id, language FROM language_progress`).all();
  const usersWithInvalidRows = new Set<number>();
  for (const row of allRows) {
    if (!isValidLanguageId(row.language)) usersWithInvalidRows.add(row.user_id);
  }
  for (const userId of usersWithInvalidRows) {
    await sanitizeLanguageProgressRowsForUser(userId);
  }

  // 5. Refresh the aggregate `progress` row only for users this run actually touched --
  // everyone else's aggregate is already correct from the incremental update path.
  const affectedUsers = new Set<number>([
    ...backfilled.map((row: any) => row.user_id),
    ...decayed.map((row: any) => row.user_id),
    ...usersWithInvalidRows
  ]);
  for (const userId of affectedUsers) {
    await refreshAggregateProgressFromLanguageProgress(userId);
  }
}

async function ensureUserState(userId = 1, preferredLearnerName = "Learner") {
  const initialLearnerName = normalizeDisplayName(preferredLearnerName);
  await db.prepare(`
    INSERT INTO settings (
      user_id, native_language, target_language, daily_goal, daily_minutes, weekly_goal_sessions,
      self_rated_level, learner_name, learner_bio, focus_area
    )
    VALUES (?, 'english', 'spanish', 30, 20, 5, 'a1', ?, '', '')
    ON CONFLICT (user_id) DO NOTHING
  `).run(userId, initialLearnerName);

  await db.prepare(`
    INSERT INTO progress (user_id, total_xp, streak, learner_level)
    VALUES (?, 0, 0, 1)
    ON CONFLICT (user_id) DO NOTHING
  `).run(userId);

  const row = await db.prepare("SELECT target_language FROM settings WHERE user_id = ?").get(userId);
  await ensureLanguageProgress(userId, row?.target_language || "spanish");
}


function toIsoDate(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function toIsoDateTime(date = new Date()) {
  return date.toISOString();
}

function normalizeDisplayName(displayName) {
  return String(displayName || "Learner").trim() || "Learner";
}

function addDaysIso(isoDate, days) {
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return toIsoDate(parsed);
}

function levelFromMastery(mastery) {
  if (mastery >= 75) return "b2";
  if (mastery >= 50) return "b1";
  if (mastery >= 25) return "a2";
  return "a1";
}

function levelFromXp(totalXp) {
  return Math.max(1, 1 + Math.floor(totalXp / 150));
}

async function maybeMigrateLegacyJson() {
  const jsonPath = legacyJsonPath();
  if (!jsonPath || !fs.existsSync(jsonPath)) return;

  await ensureUserState(1);

  const hasAnySessions = (await db.prepare(`
    SELECT COUNT(1) AS count
    FROM session_history
    WHERE user_id = 1
  `).get()).count > 0;
  const progress = await db.prepare("SELECT total_xp FROM progress WHERE user_id = 1").get();
  if (hasAnySessions || (progress && progress.total_xp > 0)) return;

  try {
    const legacy = JSON.parse(fs.readFileSync(jsonPath, "utf-8"));
    const settings = legacy.settings || {};
    const prog = legacy.progress || {};

    await db.prepare(`
      UPDATE settings
      SET native_language = ?,
          target_language = ?,
          daily_goal = ?,
          daily_minutes = 20,
          weekly_goal_sessions = 5,
          self_rated_level = 'a1',
          updated_at = CURRENT_TIMESTAMP
      WHERE user_id = 1
    `).run(
      NATIVE_LANGUAGE,
      normalizeTargetLanguageId(settings.targetLanguage, NATIVE_LANGUAGE, "spanish"),
      Number.isInteger(settings.dailyGoal) ? settings.dailyGoal : 30
    );

    const totalXp = Number(prog.totalXp || 0);
    await db.prepare(`
      UPDATE progress
      SET total_xp = ?, streak = ?, learner_level = ?, last_completed_date = ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = 1
    `).run(
      totalXp,
      Number(prog.streak || 0),
      levelFromXp(totalXp),
      prog.lastCompletedDate || null
    );

    const targetLanguage = normalizeLanguageId(settings.targetLanguage, "spanish");
    await ensureLanguageProgress(1, targetLanguage);
    await db.prepare(`
      UPDATE language_progress
      SET total_xp = ?,
          streak = ?,
          learner_level = ?,
          last_completed_date = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE user_id = 1 AND language = ?
    `).run(
      totalXp,
      Number(prog.streak || 0),
      levelFromXp(totalXp),
      prog.lastCompletedDate || null,
      targetLanguage
    );
  } catch (_err) {
    // Ignore migration errors and continue with clean sqlite state.
  }
}


function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

async function getUserByEmail(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  const row = await db.prepare(`
    SELECT id, email, password_hash, display_name, email_verified, auth_provider
    FROM users
    WHERE email = ?
  `).get(normalized);
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    displayName: row.display_name,
    emailVerified: Boolean(row.email_verified),
    authProvider: row.auth_provider
  };
}

async function getUserById(userId) {
  const row = await db.prepare(`
    SELECT id, email, display_name, email_verified, auth_provider
    FROM users
    WHERE id = ?
  `).get(userId);
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    emailVerified: Boolean(row.email_verified),
    authProvider: row.auth_provider
  };
}

async function createUser({ email, passwordHash, displayName, emailVerified = false, authProvider = "local" }) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail || !passwordHash) return null;
  const safeName = normalizeDisplayName(displayName);
  const inserted = await db.prepare(`
    INSERT INTO users (email, password_hash, display_name, email_verified, auth_provider)
    VALUES (?, ?, ?, ?, ?)
    RETURNING id
  `).get(normalizedEmail, passwordHash, safeName, emailVerified ? 1 : 0, authProvider);
  const userId = Number(inserted.id);
  await ensureUserState(userId, safeName);
  return await getUserById(userId);
}

async function deleteUserById(userId) {
  if (!Number.isInteger(userId) || userId <= 0) return false;
  const tx = db.transaction(async () => {
    // Everything the user owns cascades. These two only point at the user: keep the
    // reviewed exercises and the webhook ids (needed for idempotency), drop the link.
    await db.prepare("UPDATE community_exercises SET reviewed_by = NULL WHERE reviewed_by = ?").run(userId);
    await db.prepare("UPDATE billing_events SET user_id = NULL WHERE user_id = ?").run(userId);
    const result = await db.prepare(`
      DELETE FROM users
      WHERE id = ?
    `).run(userId);
    return result.changes > 0;
  });
  return tx();
}

async function createEmailVerification({ userId, token, expiresAt }) {
  await db.prepare(`
    INSERT INTO email_verifications (user_id, token, expires_at)
    VALUES (?, ?, ?)
  `).run(userId, token, expiresAt);
}

async function replaceEmailVerification({ userId, token, expiresAt, nowIso = toIsoDateTime() }) {
  const tx = db.transaction(async () => {
    await db.prepare(`
      UPDATE email_verifications
      SET consumed_at = ?
      WHERE user_id = ? AND consumed_at IS NULL
    `).run(nowIso, userId);

    await db.prepare(`
      INSERT INTO email_verifications (user_id, token, expires_at)
      VALUES (?, ?, ?)
    `).run(userId, token, expiresAt);
  });

  await tx();
}

async function consumeEmailVerificationToken(token, nowIso = toIsoDateTime()) {
  const row = await db.prepare(`
    SELECT id, user_id, expires_at, consumed_at
    FROM email_verifications
    WHERE token = ?
  `).get(String(token || ""));
  if (!row) return null;
  if (row.consumed_at) return null;
  if (row.expires_at < nowIso) return null;

  const tx = db.transaction(async () => {
    await db.prepare(`
      UPDATE email_verifications
      SET consumed_at = ?
      WHERE id = ?
    `).run(nowIso, row.id);

    await db.prepare(`
      UPDATE users
      SET email_verified = 1,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(row.user_id);
  });

  await tx();
  return await getUserById(row.user_id);
}

async function markUserEmailVerified(userId) {
  await db.prepare(`
    UPDATE users
    SET email_verified = 1,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(userId);
}

async function syncLearnerNameFromProfile(userId, displayName) {
  const safeName = normalizeDisplayName(displayName);
  const tx = db.transaction(async () => {
    await ensureUserState(userId, safeName);
    await db.prepare(`
      UPDATE settings
      SET learner_name = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ?
        AND (TRIM(COALESCE(learner_name, '')) = '' OR learner_name = 'Learner')
    `).run(safeName, userId);
  });
  await tx();
  return await getSettings(userId);
}

async function replacePasswordResetToken({ userId, token, expiresAt, nowIso = toIsoDateTime() }) {
  const tx = db.transaction(async () => {
    await db.prepare(`
      UPDATE password_resets
      SET consumed_at = ?
      WHERE user_id = ? AND consumed_at IS NULL
    `).run(nowIso, userId);

    await db.prepare(`
      INSERT INTO password_resets (user_id, token, expires_at)
      VALUES (?, ?, ?)
    `).run(userId, token, expiresAt);
  });
  await tx();
}

async function consumePasswordResetToken(token, passwordHash, nowIso = toIsoDateTime()) {
  const row = await db.prepare(`
    SELECT id, user_id, expires_at, consumed_at
    FROM password_resets
    WHERE token = ?
  `).get(String(token || ""));
  if (!row) return null;
  if (row.consumed_at) return null;
  if (row.expires_at < nowIso) return null;
  if (!passwordHash) return null;

  const tx = db.transaction(async () => {
    await db.prepare(`
      UPDATE password_resets
      SET consumed_at = ?
      WHERE id = ?
    `).run(nowIso, row.id);

    await db.prepare(`
      UPDATE users
      SET password_hash = ?,
          auth_provider = 'local',
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(passwordHash, row.user_id);
  });
  await tx();
  return await getUserById(row.user_id);
}

// A signed-in password change. Outstanding reset links stop working, since they were
// issued for the old password.
async function updateUserPassword(userId, passwordHash, nowIso = toIsoDateTime()) {
  if (!passwordHash) return false;
  const tx = db.transaction(async () => {
    await db.prepare(`
      UPDATE password_resets
      SET consumed_at = ?
      WHERE user_id = ? AND consumed_at IS NULL
    `).run(nowIso, userId);

    const result = await db.prepare(`
      UPDATE users
      SET password_hash = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(passwordHash, userId);
    return result.changes > 0;
  });
  return tx();
}

// Clamps the shared text-to-speech rate to a sane, audible range. Defaults to the
// historic 0.92 when callers omit or send a non-numeric value.
function normalizeSpeechRate(value) {
  const rate = Number(value);
  if (!Number.isFinite(rate)) return 0.92;
  return Math.min(1.5, Math.max(0.5, rate));
}

async function getSettings(userId = 1) {
  await ensureUserState(userId);
  const row: any = await db.prepare(`
    SELECT native_language, target_language, daily_goal, daily_minutes, weekly_goal_sessions,
           self_rated_level, learner_name, learner_bio, focus_area, unlock_all_lessons, speech_rate
    FROM settings
    WHERE user_id = ?
  `).get(userId);
  const normalizedTargetLanguage = normalizeTargetLanguageId(
    row.target_language,
    NATIVE_LANGUAGE,
    "spanish"
  );
  return {
    nativeLanguage: NATIVE_LANGUAGE,
    targetLanguage: normalizedTargetLanguage,
    dailyGoal: row.daily_goal,
    dailyMinutes: row.daily_minutes,
    weeklyGoalSessions: row.weekly_goal_sessions,
    selfRatedLevel: row.self_rated_level,
    learnerName: row.learner_name,
    learnerBio: row.learner_bio,
    focusArea: row.focus_area,
    unlockAllLessons: Boolean(row.unlock_all_lessons),
    speechRate: typeof row.speech_rate === "number" ? row.speech_rate : 0.92
  };
}

async function saveSettings(userId = 1, nextSettings = {}) {
  await ensureUserState(userId);
  const safeSettings = nextSettings as any;
  const existingSettings = await db.prepare("SELECT target_language FROM settings WHERE user_id = ?").get(userId);
  const fallbackLanguage = normalizeLanguageId(existingSettings?.target_language, "spanish");
  const nextTargetLanguage = normalizeTargetLanguageId(
    safeSettings.targetLanguage,
    NATIVE_LANGUAGE,
    fallbackLanguage
  );
  await db.prepare(`
    UPDATE settings
    SET native_language = ?,
        target_language = ?,
        daily_goal = ?,
        daily_minutes = ?,
        weekly_goal_sessions = ?,
        self_rated_level = ?,
        learner_name = ?,
        learner_bio = ?,
        focus_area = ?,
        unlock_all_lessons = ?,
        speech_rate = ?,
        updated_at = CURRENT_TIMESTAMP
    WHERE user_id = ?
  `).run(
    NATIVE_LANGUAGE,
    nextTargetLanguage,
    Number.isInteger(safeSettings.dailyGoal) ? safeSettings.dailyGoal : 30,
    Number.isInteger(safeSettings.dailyMinutes) ? safeSettings.dailyMinutes : 20,
    Number.isInteger(safeSettings.weeklyGoalSessions) ? safeSettings.weeklyGoalSessions : 5,
    ["a1", "a2", "b1", "b2"].includes(safeSettings.selfRatedLevel)
      ? safeSettings.selfRatedLevel
      : "a1",
    String(safeSettings.learnerName || "Learner").trim() || "Learner",
    String(safeSettings.learnerBio || "").trim(),
    String(safeSettings.focusArea || "").trim(),
    safeSettings.unlockAllLessons ? 1 : 0,
    normalizeSpeechRate(safeSettings.speechRate),
    userId
  );

  await ensureLanguageProgress(userId, nextTargetLanguage);
  return await getSettings(userId);
}

async function getCategoryMastery(userId = 1, language, category) {
  const row = await db
    .prepare("SELECT mastery FROM category_progress WHERE user_id = ? AND language = ? AND category = ?")
    .get(userId, language, category);
  return row ? row.mastery : 0;
}

async function getCategoryProgress(userId = 1, language) {
  return (await db
    .prepare(`
      SELECT category, mastery, attempts, total_answers, correct_answers, level_unlocked, last_practiced_at
      FROM category_progress
      WHERE user_id = ? AND language = ?
    `)
    .all(userId, language))
    .map((row) => ({
      category: row.category,
      mastery: Number(row.mastery.toFixed(1)),
      attempts: row.attempts,
      totalAnswers: row.total_answers,
      correctAnswers: row.correct_answers,
      accuracy: row.total_answers ? Number(((row.correct_answers / row.total_answers) * 100).toFixed(1)) : 0,
      levelUnlocked: row.level_unlocked,
      lastPracticedAt: row.last_practiced_at
    }));
}

async function getTotalTodayXpAllLanguages(userId = 1, today = toIsoDate()) {
  const row = await db.prepare(`
    SELECT COALESCE(SUM(xp), 0) AS total_xp
    FROM daily_xp
    WHERE user_id = ? AND date = ?
  `).get(userId, today);
  return row ? row.total_xp : 0;
}

async function getProgress(userId = 1, language) {
  await ensureUserState(userId);
  const safeLanguage = language ? normalizeLanguageId(language, "") : "";

  if (safeLanguage) {
    // ensureLanguageProgress must resolve before the row it guarantees is read, but is
    // independent of the other three queries below -- so it only blocks its own read, not
    // the whole batch, and everything runs in one round trip's worth of wall time instead of
    // four sequential ones.
    const languageRowPromise = ensureLanguageProgress(userId, safeLanguage).then(() =>
      db.prepare(`
        SELECT streak, learner_level, last_completed_date
        FROM language_progress
        WHERE user_id = ? AND language = ?
      `).get(userId, safeLanguage)
    );

    const [categories, languageRow, historyTotals, todayXp] = await Promise.all([
      getCategoryProgress(userId, safeLanguage),
      languageRowPromise,
      db.prepare(`
        SELECT COALESCE(SUM(xp_gained), 0) AS total_xp
        FROM session_history
        WHERE user_id = ? AND language = ?
      `).get(userId, safeLanguage),
      getTodayXp(userId, safeLanguage)
    ]);

    return {
      language: safeLanguage,
      totalXp: Number(historyTotals.total_xp),
      todayXp,
      streak: liveStreak(languageRow.streak, languageRow.last_completed_date),
      learnerLevel: languageRow.learner_level,
      lastCompletedDate: languageRow.last_completed_date,
      categories
    };
  }

  const [row, todayXp] = await Promise.all([
    db.prepare(`
      SELECT total_xp, streak, learner_level, last_completed_date
      FROM progress
      WHERE user_id = ?
    `).get(userId),
    getTotalTodayXpAllLanguages(userId)
  ]);

  return {
    language: null,
    totalXp: row.total_xp,
    todayXp,
    streak: liveStreak(row.streak, row.last_completed_date),
    learnerLevel: row.learner_level,
    lastCompletedDate: row.last_completed_date,
    categories: []
  };
}

async function getProgressOverview(userId = 1) {
  await ensureUserState(userId);
  await sanitizeLanguageProgressRowsForUser(userId);
  const rows = await db.prepare(`
    SELECT language, total_xp, streak, learner_level, last_completed_date
    FROM language_progress
    WHERE user_id = ?
    ORDER BY updated_at DESC, language ASC
  `).all(userId);

  const languages = await Promise.all(
    rows.map(async (row) => ({
      language: row.language,
      totalXp: row.total_xp,
      todayXp: await getTodayXp(userId, row.language),
      streak: liveStreak(row.streak, row.last_completed_date),
      learnerLevel: row.learner_level,
      lastCompletedDate: row.last_completed_date
    }))
  );

  return {
    totalXp: rows.reduce((sum, row) => sum + row.total_xp, 0),
    languages
  };
}

async function getRecentCategoryAccuracy(userId = 1, language, category, limit = 5) {
  const safeLimit = Number.isInteger(limit) ? Math.max(1, Math.min(limit, 15)) : 5;
  const rows = await db
    .prepare(`
      SELECT accuracy
      FROM session_history
      WHERE user_id = ? AND language = ? AND category = ?
      ORDER BY completed_at DESC
      LIMIT ?
    `)
    .all(userId, language, category, safeLimit);

  if (!rows.length) return null;
  const avg = rows.reduce((sum, row) => sum + row.accuracy, 0) / rows.length;
  return Number(avg.toFixed(4));
}

async function createActiveSession({
  userId = 1,
  sessionId,
  language,
  category,
  difficultyLevel,
  questions,
  expiresAt
}) {
  await ensureUserState(userId);
  await db.prepare(`
    INSERT INTO active_sessions (
      session_id, user_id, language, category, difficulty_level, questions_json, expires_at, completed
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, 0)
  `).run(
    sessionId,
    userId,
    language,
    category,
    difficultyLevel,
    JSON.stringify(questions),
    expiresAt
  );
}

async function getActiveSession(sessionId, userId = 1) {
  const row = await db.prepare(`
    SELECT session_id, user_id, language, category, difficulty_level, questions_json, expires_at, completed
    FROM active_sessions
    WHERE session_id = ? AND user_id = ?
  `).get(sessionId, userId);
  if (!row) return null;
  return {
    sessionId: row.session_id,
    userId: row.user_id,
    language: row.language,
    category: row.category,
    difficultyLevel: row.difficulty_level,
    questions: JSON.parse(row.questions_json),
    expiresAt: row.expires_at,
    completed: Boolean(row.completed)
  };
}

async function markActiveSessionCompleted(sessionId, userId = 1) {
  await db.prepare(`
    UPDATE active_sessions
    SET completed = 1,
        completed_at = CURRENT_TIMESTAMP
    WHERE session_id = ? AND user_id = ?
  `).run(sessionId, userId);
}

async function pruneExpiredActiveSessions(userId = 1, todayIso = toIsoDate()) {
  await db.prepare(`
    DELETE FROM active_sessions
    WHERE user_id = ? AND (completed = 1 OR expires_at < ?)
  `).run(userId, todayIso);
}

async function upsertItemProgressAttempt({
  userId = 1,
  language,
  category,
  itemId,
  objective,
  correct,
  errorType,
  today,
  flashcardKnown = false
}) {
  const existing = await db.prepare(`
    SELECT ease, streak, attempts, correct, error_count, flashcard_known
    FROM item_progress
    WHERE user_id = ? AND language = ? AND category = ? AND item_id = ?
  `).get(userId, language, category, itemId);

  // Once an item is explicitly marked "known" via a flashcard it stays known.
  const nextKnown = (flashcardKnown && correct) || (existing && existing.flashcard_known) ? 1 : 0;

  const previousEase = existing ? existing.ease : 1.8;
  const previousStreak = existing ? existing.streak : 0;
  const nextEase = correct
    ? Math.min(2.5, Number((previousEase + 0.05).toFixed(2)))
    : Math.max(1.3, Number((previousEase - 0.2).toFixed(2)));
  // Flashcards marked "known" jump to streak 4 so future reviews keep growing naturally
  const nextStreak = flashcardKnown && correct ? Math.max(4, previousStreak + 1) : correct ? previousStreak + 1 : 0;
  const intervalDays = flashcardKnown && correct
    ? Math.max(30, Math.round((nextStreak - 1) * nextEase))
    : correct
    ? nextStreak === 1 ? 1
    : nextStreak === 2 ? 6
    : Math.round((nextStreak - 1) * nextEase)
    : 1;
  const nextDueDate = addDaysIso(today, intervalDays);

  if (!existing) {
    await db.prepare(`
      INSERT INTO item_progress (
        user_id, language, category, item_id, objective, ease, streak, attempts, correct, error_count,
        last_error_type, last_seen_date, next_due_date, flashcard_known
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
    `).run(
      userId,
      language,
      category,
      itemId,
      objective || "",
      nextEase,
      nextStreak,
      correct ? 1 : 0,
      correct ? 0 : 1,
      correct ? "" : (errorType || "unknown"),
      today,
      nextDueDate,
      nextKnown
    );
    return;
  }

  await db.prepare(`
    UPDATE item_progress
    SET objective = ?,
        ease = ?,
        streak = ?,
        attempts = ?,
        correct = ?,
        error_count = ?,
        last_error_type = ?,
        last_seen_date = ?,
        next_due_date = ?,
        flashcard_known = ?
    WHERE user_id = ? AND language = ? AND category = ? AND item_id = ?
  `).run(
    objective || "",
    nextEase,
    nextStreak,
    existing.attempts + 1,
    existing.correct + (correct ? 1 : 0),
    existing.error_count + (correct ? 0 : 1),
    correct ? "" : (errorType || "unknown"),
    today,
    nextDueDate,
    nextKnown,
    userId,
    language,
    category,
    itemId
  );
}

async function recordAttemptHistory({
  userId = 1,
  sessionId,
  language,
  category,
  itemId,
  objective,
  questionType,
  correct,
  errorType
}) {
  await db.prepare(`
    INSERT INTO attempt_history (
      session_id, user_id, language, category, item_id, objective, question_type, correct, error_type
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    sessionId,
    userId,
    language,
    category,
    itemId,
    objective || "",
    questionType || "",
    correct ? 1 : 0,
    errorType || (correct ? "none" : "unknown")
  );
}

async function addDailyXp(userId = 1, language, date, xpGained) {
  const safeXp = Number.isFinite(xpGained) ? Math.max(0, Math.floor(xpGained)) : 0;
  await db.prepare(`
    INSERT INTO daily_xp (user_id, language, date, xp)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, language, date) DO UPDATE SET xp = daily_xp.xp + excluded.xp
  `).run(userId, language, date, safeXp);
}

async function getTodayXp(userId = 1, language, today = toIsoDate()) {
  const row = await db.prepare(`
    SELECT xp
    FROM daily_xp
    WHERE user_id = ? AND language = ? AND date = ?
  `).get(userId, language, today);
  return row ? row.xp : 0;
}

async function getItemSelectionHints(userId = 1, language, category, today = toIsoDate()) {
  const dueRows = await db.prepare(`
    SELECT item_id
    FROM item_progress
    WHERE user_id = ? AND language = ? AND category = ? AND (next_due_date IS NULL OR next_due_date <= ?)
    -- The WHERE admits rows with no scheduled date, and the dialects disagree on
    -- where those sort: SQLite puts NULLs first in ASC, Postgres puts them last.
    -- Left implicit, an unscheduled item would lead the queue on SQLite and be
    -- truncated away by the LIMIT on Postgres. Say which one we mean.
    ORDER BY next_due_date ASC NULLS FIRST, error_count DESC
    LIMIT 20
  `).all(userId, language, category, today);

  const weakRows = await db.prepare(`
    SELECT item_id
    FROM item_progress
    WHERE user_id = ? AND language = ? AND category = ?
    ORDER BY
      CASE WHEN attempts > 0 THEN CAST(correct AS REAL) / attempts ELSE 0 END ASC,
      error_count DESC
    LIMIT 20
  `).all(userId, language, category);

  const notDueRows = await db.prepare(`
    SELECT item_id, flashcard_known
    FROM item_progress
    WHERE user_id = ? AND language = ? AND category = ? AND next_due_date > ?
  `).all(userId, language, category, today);

  return {
    dueItemIds: dueRows.map((row) => row.item_id),
    weakItemIds: weakRows.map((row) => row.item_id),
    notDueItemIds: notDueRows.map((row) => row.item_id),
    // Marked "I knew this" on a flashcard and not due yet: left out even when a session
    // runs short and falls back to reviewing items it has seen.
    knownItemIds: notDueRows.filter((row) => Number(row.flashcard_known) === 1).map((row) => row.item_id)
  };
}

// The language-wide form of knownItemIds, for sessions that span categories (the daily
// challenge).
async function getKnownNotDueItemIds(userId: number, language: string, today = toIsoDate()) {
  const rows = await db.prepare(`
    SELECT item_id
    FROM item_progress
    WHERE user_id = ? AND language = ? AND flashcard_known = 1 AND next_due_date > ?
  `).all(userId, language, today);
  return rows.map((row: any) => row.item_id);
}

// Where every item a learner has met in a language stands, for the knowledge map.
async function getItemProgressForLanguage(userId: number, language: string) {
  const rows = await db.prepare(`
    SELECT item_id, streak, attempts, correct, error_count, last_seen_date, next_due_date, flashcard_known
    FROM item_progress
    WHERE user_id = ? AND language = ?
  `).all(userId, language);
  return rows.map((row: any) => ({
    itemId: String(row.item_id),
    streak: Number(row.streak) || 0,
    attempts: Number(row.attempts) || 0,
    correct: Number(row.correct) || 0,
    errorCount: Number(row.error_count) || 0,
    lastSeenDate: row.last_seen_date || null,
    nextDueDate: row.next_due_date || null,
    flashcardKnown: Number(row.flashcard_known) === 1
  }));
}

// A learner's latest answers in a language, newest first.
async function getRecentAttempts(userId: number, language: string, limit = 3000) {
  const rows = await db.prepare(`
    SELECT item_id, question_type, correct, created_at
    FROM attempt_history
    WHERE user_id = ? AND language = ?
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `).all(userId, language, limit);
  return rows.map((row: any) => ({
    itemId: String(row.item_id),
    questionType: String(row.question_type || ""),
    correct: Number(row.correct) === 1,
    createdAt: row.created_at
  }));
}

async function getMistakeReviewSelection(userId = 1, language, limit = 10) {
  const safeLimit = Number.isInteger(limit) ? Math.max(1, Math.min(20, limit)) : 10;
  // Fetch a larger pool so we can randomise without losing the worst items
  const fetchLimit = Math.min(safeLimit * 3, 60);
  const rows = await db.prepare(`
    SELECT
      item_id,
      category,
      attempts,
      correct,
      error_count,
      last_error_type,
      last_seen_date
    FROM item_progress
    WHERE user_id = ?
      AND language = ?
      AND attempts > 0
      AND error_count > 0
      AND streak = 0
    ORDER BY
      error_count DESC,
      CASE WHEN attempts > 0 THEN CAST(correct AS REAL) / attempts ELSE 0 END ASC
    LIMIT ?
  `).all(userId, language, fetchLimit);

  // Shuffle the candidate pool so the same items don't always appear
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  const selected = rows.slice(0, safeLimit);

  return {
    itemIds: selected.map((row) => row.item_id),
    count: rows.length,
    categories: Array.from(new Set(selected.map((row) => row.category).filter(Boolean)))
  };
}

async function recordExerciseUsage({
  userId = 1,
  language,
  category,
  itemId,
  correct
}) {
  const existing = await db.prepare(`
    SELECT attempts, correct_attempts
    FROM exercise_usage
    WHERE user_id = ? AND language = ? AND category = ? AND item_id = ?
  `).get(userId, language, category, itemId);

  const attempts = (existing?.attempts || 0) + 1;
  const correctAttempts = (existing?.correct_attempts || 0) + (correct ? 1 : 0);
  const completionRate = attempts > 0 ? Number((correctAttempts / attempts).toFixed(4)) : 0;

  await db.prepare(`
    INSERT INTO exercise_usage (
      user_id, language, category, item_id, attempts, correct_attempts, completion_rate, last_used_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(user_id, language, category, item_id) DO UPDATE SET
      attempts = excluded.attempts,
      correct_attempts = excluded.correct_attempts,
      completion_rate = excluded.completion_rate,
      last_used_at = CURRENT_TIMESTAMP
  `).run(userId, language, category, itemId, attempts, correctAttempts, completionRate);
}

async function getCategoryRecommendations(userId = 1, language) {
  const categoryProgress = await getCategoryProgress(userId, language);
  const sortedWeak = [...categoryProgress]
    .filter((item) => item.attempts > 0)
    .sort((a, b) => a.accuracy - b.accuracy || a.mastery - b.mastery);

  const strongest = [...categoryProgress]
    .filter((item) => item.attempts > 0)
    .sort((a, b) => b.accuracy - a.accuracy || b.mastery - a.mastery)[0];

  const recommendedIds = [];
  if (strongest?.category === "grammar") {
    recommendedIds.push("conversation");
  }
  sortedWeak.slice(0, 2).forEach((item) => recommendedIds.push(item.category));
  if (!recommendedIds.length) {
    recommendedIds.push("essentials", "conversation");
  }

  return Array.from(new Set(recommendedIds));
}

async function createCommunityExercise({
  userId = 1,
  language,
  category,
  prompt,
  correctAnswer,
  hints = [],
  difficulty = "a1",
  audioUrl = "",
  imageUrl = "",
  culturalNote = "",
  exerciseType = "build_sentence"
}) {
  return await db.prepare(`
    INSERT INTO community_exercises (
      user_id, language, category, prompt, correct_answer, hints_json, difficulty,
      audio_url, image_url, cultural_note, exercise_type, moderation_status
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
    RETURNING id, language, category, prompt, correct_answer, hints_json, difficulty,
              audio_url, image_url, cultural_note, exercise_type, moderation_status, created_at
  `).get(
    userId,
    String(language || "").trim().toLowerCase(),
    String(category || "").trim(),
    String(prompt || "").trim(),
    String(correctAnswer || "").trim(),
    JSON.stringify(Array.isArray(hints) ? hints : []),
    String(difficulty || "a1").trim().toLowerCase(),
    String(audioUrl || "").trim(),
    String(imageUrl || "").trim(),
    String(culturalNote || "").trim(),
    String(exerciseType || "build_sentence").trim().toLowerCase()
  );
}

function parseCommunityExerciseRow(row) {
  if (!row) return null;
  let hints;
  try {
    hints = JSON.parse(row.hints_json || "[]");
  } catch (_error) {
    hints = [];
  }

  return {
    id: row.id,
    language: row.language,
    category: row.category,
    prompt: row.prompt,
    correctAnswer: row.correct_answer,
    hints: Array.isArray(hints) ? hints : [],
    difficulty: row.difficulty,
    audioUrl: row.audio_url,
    imageUrl: row.image_url,
    culturalNote: row.cultural_note,
    exerciseType: row.exercise_type,
    moderationStatus: row.moderation_status,
    createdAt: row.created_at,
    reviewerComment: row.reviewer_comment || "",
    reviewedAt: row.reviewed_at || null,
    reviewedBy: row.reviewer_id
      ? { id: row.reviewer_id, displayName: row.reviewer_name }
      : null,
    submitter: row.submitter_id
      ? {
          id: row.submitter_id,
          email: row.submitter_email,
          displayName: row.submitter_name
        }
      : null
  };
}

async function listCommunityExercises({
  userId = 1,
  includeAll = false,
  language = "",
  category = "",
  moderationStatus = "",
  limit = 50
}) {
  const safeLimit = Number.isInteger(limit) ? Math.max(1, Math.min(limit, 200)) : 50;
  const filters = [];
  const params = [];

  if (!includeAll) {
    filters.push("ce.user_id = ?");
    params.push(userId);
  }
  if (language) {
    filters.push("ce.language = ?");
    params.push(String(language).trim().toLowerCase());
  }
  if (category) {
    filters.push("ce.category = ?");
    params.push(String(category).trim());
  }
  if (moderationStatus) {
    filters.push("ce.moderation_status = ?");
    params.push(String(moderationStatus).trim().toLowerCase());
  }

  const whereClause = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
  const rows = await db.prepare(`
    SELECT
      ce.id,
      ce.language,
      ce.category,
      ce.prompt,
      ce.correct_answer,
      ce.hints_json,
      ce.difficulty,
      ce.audio_url,
      ce.image_url,
      ce.cultural_note,
      ce.exercise_type,
      ce.moderation_status,
      ce.created_at,
      ce.reviewer_comment,
      ce.reviewed_by,
      ce.reviewed_at,
      u.id AS submitter_id,
      u.email AS submitter_email,
      u.display_name AS submitter_name,
      r.id AS reviewer_id,
      r.display_name AS reviewer_name
    FROM community_exercises ce
    JOIN users u ON u.id = ce.user_id
    LEFT JOIN users r ON r.id = ce.reviewed_by
    ${whereClause}
    ORDER BY
      CASE ce.moderation_status
        WHEN 'pending' THEN 0
        WHEN 'approved' THEN 1
        WHEN 'rejected' THEN 2
        ELSE 3
      END,
      ce.created_at DESC
    LIMIT ?
  `).all(...params, safeLimit);

  return rows.map(parseCommunityExerciseRow);
}

async function updateCommunityExerciseModerationStatus({
  id,
  moderationStatus,
  reviewerComment = "",
  reviewedBy = null
}: {
  id: number;
  moderationStatus: string;
  reviewerComment?: string;
  reviewedBy?: number | null;
}) {
  const safeStatus = String(moderationStatus || "pending").trim().toLowerCase();
  const safeComment = String(reviewerComment || "").trim();
  await db.prepare(`
    UPDATE community_exercises
    SET moderation_status = ?,
        reviewer_comment = ?,
        reviewed_by = ?,
        reviewed_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(safeStatus, safeComment, reviewedBy ?? null, Number(id));

  const row = await db.prepare(`
    SELECT
      ce.id,
      ce.language,
      ce.category,
      ce.prompt,
      ce.correct_answer,
      ce.hints_json,
      ce.difficulty,
      ce.audio_url,
      ce.image_url,
      ce.cultural_note,
      ce.exercise_type,
      ce.moderation_status,
      ce.created_at,
      ce.reviewer_comment,
      ce.reviewed_by,
      ce.reviewed_at,
      u.id AS submitter_id,
      u.email AS submitter_email,
      u.display_name AS submitter_name,
      r.id AS reviewer_id,
      r.display_name AS reviewer_name
    FROM community_exercises ce
    JOIN users u ON u.id = ce.user_id
    LEFT JOIN users r ON r.id = ce.reviewed_by
    WHERE ce.id = ?
  `).get(Number(id));

  return parseCommunityExerciseRow(row);
}

async function getPendingCommunityExerciseCount(): Promise<number> {
  const row: any = await db.prepare(`
    SELECT COUNT(1) AS cnt FROM community_exercises WHERE moderation_status = 'pending'
  `).get();
  return row?.cnt ?? 0;
}

async function getApprovedCommunityExercises() {
  const rows: any[] = await db.prepare(`
    SELECT id, language, category, prompt, correct_answer, hints_json,
           difficulty, audio_url, image_url, cultural_note, exercise_type
    FROM community_exercises
    WHERE moderation_status = 'approved'
  `).all();
  return rows.map((row) => {
    let hints: string[];
    try { hints = JSON.parse(row.hints_json || "[]"); } catch (_) { hints = []; }
    return {
      id: row.id as number,
      language: row.language as string,
      category: row.category as string,
      prompt: row.prompt as string,
      correctAnswer: row.correct_answer as string,
      hints: Array.isArray(hints) ? hints : [],
      difficulty: row.difficulty as string,
      audioUrl: row.audio_url as string,
      imageUrl: row.image_url as string,
      culturalNote: row.cultural_note as string,
      exerciseType: row.exercise_type as string
    };
  });
}

function hashVisitorIp(ipAddress) {
  const safeIpAddress = String(ipAddress || "").trim();
  if (!safeIpAddress) return "";
  const salt = String(process.env.VISITOR_HASH_SALT || "lingoflow-visitor-salt");
  return crypto
    .createHash("sha256")
    .update(`${salt}:${safeIpAddress}`)
    .digest("hex");
}

async function recordLoginPageVisit({ ipAddress }) {
  const visitorHash = hashVisitorIp(ipAddress);
  if (!visitorHash) return { ok: false };
  const today = toIsoDate();

  const tx = db.transaction(async () => {
    await db.prepare(`
      INSERT INTO login_page_daily_stats (date, total_visits, unique_visitors, updated_at)
      VALUES (?, 1, 0, CURRENT_TIMESTAMP)
      ON CONFLICT(date) DO UPDATE SET
        total_visits = login_page_daily_stats.total_visits + 1,
        updated_at = CURRENT_TIMESTAMP
    `).run(today);

    const insertedUnique = await db.prepare(`
      INSERT INTO login_page_unique_visitors (date, visitor_hash)
      VALUES (?, ?)
      ON CONFLICT (date, visitor_hash) DO NOTHING
    `).run(today, visitorHash);

    if (insertedUnique.changes > 0) {
      await db.prepare(`
        UPDATE login_page_daily_stats
        SET unique_visitors = unique_visitors + 1,
            updated_at = CURRENT_TIMESTAMP
        WHERE date = ?
      `).run(today);
    }
  });

  await tx();
  return { ok: true };
}

async function getVisitorStats({
  sinceDays = 30
} = {}) {
  const safeSinceDays = Number.isInteger(sinceDays)
    ? Math.max(1, Math.min(sinceDays, 365))
    : 30;
  const since = addDaysIso(toIsoDate(), -(safeSinceDays - 1));
  const limit = safeSinceDays;

  const totals = await db.prepare(`
    SELECT
      COALESCE(SUM(total_visits), 0) AS total_visits,
      COALESCE(SUM(unique_visitors), 0) AS unique_visitors
    FROM login_page_daily_stats
    WHERE date >= ?
  `).get(since);

  const dailyRows = (await db.prepare(`
    SELECT date, total_visits, unique_visitors
    FROM login_page_daily_stats
    WHERE date >= ?
    ORDER BY date DESC
    LIMIT ?
  `).all(since, limit)).map((row) => ({
    date: row.date,
    totalVisits: row.total_visits,
    uniqueVisitors: row.unique_visitors
  }));

  return {
    sinceDays: safeSinceDays,
    loginPage: {
      totalVisits: totals?.total_visits || 0,
      uniqueVisitors: totals?.unique_visitors || 0,
      daily: dailyRows
    }
  };
}

async function addBookmark(userId, { questionId, prompt, answer, language, category = "" }) {
  await db.prepare(`
    INSERT INTO bookmarks (user_id, question_id, prompt, answer, language, category)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id, question_id) DO NOTHING
  `).run(userId, String(questionId), String(prompt), String(answer), String(language), String(category));
}

async function removeBookmark(userId, questionId) {
  await db.prepare(`DELETE FROM bookmarks WHERE user_id = ? AND question_id = ?`).run(userId, String(questionId));
}

async function getBookmarks(userId, language?) {
  const safeLanguage = language ? normalizeLanguageId(language, "") : null;
  const rows = safeLanguage
    ? await db.prepare(`SELECT * FROM bookmarks WHERE user_id = ? AND language = ? ORDER BY created_at DESC`).all(userId, safeLanguage)
    : await db.prepare(`SELECT * FROM bookmarks WHERE user_id = ? ORDER BY created_at DESC`).all(userId);
  return rows.map((row) => ({
    id: row.id,
    questionId: row.question_id,
    prompt: row.prompt,
    answer: row.answer,
    language: row.language,
    category: row.category,
    createdAt: row.created_at
  }));
}

async function isBookmarked(userId, questionId) {
  const row = await db.prepare(`SELECT 1 FROM bookmarks WHERE user_id = ? AND question_id = ?`).get(userId, String(questionId));
  return Boolean(row);
}

// Items the user explicitly marked "Known" on a flashcard. Returns the
// identifying keys; callers resolve item_id -> prompt/answer text via content.
async function getKnownFlashcardItems(userId, language) {
  const safeLanguage = normalizeLanguageId(language, "");
  if (!safeLanguage) return [];
  const rows = await db.prepare(`
    SELECT category, item_id
    FROM item_progress
    WHERE user_id = ? AND language = ? AND flashcard_known = 1
  `).all(userId, safeLanguage);
  return rows.map((row) => ({ category: row.category, itemId: row.item_id }));
}

async function getSpeedMatchHighscore(userId = 1, language) {
  const safeLanguage = normalizeLanguageId(language, "spanish");
  await ensureLanguageProgress(userId, safeLanguage);
  const row = await db.prepare(`
    SELECT speed_match_highscore FROM language_progress WHERE user_id = ? AND language = ?
  `).get(userId, safeLanguage);
  return row ? Number(row.speed_match_highscore) || 0 : 0;
}

async function updateSpeedMatchHighscore(userId = 1, language, score) {
  const safeLanguage = normalizeLanguageId(language, "spanish");
  const safeScore = Number.isFinite(score) ? Math.max(0, Math.floor(score)) : 0;
  const current = await getSpeedMatchHighscore(userId, safeLanguage);
  if (safeScore > current) {
    await db.prepare(`
      UPDATE language_progress
      SET speed_match_highscore = ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND language = ?
    `).run(safeScore, userId, safeLanguage);
    return { highscore: safeScore, isNewBest: true };
  }
  return { highscore: current, isNewBest: false };
}

// Saved story words share a single synthetic item_progress category so the SRS
// UNIQUE(user, language, category, item_id) constraint keeps re-saves idempotent
// regardless of which story (and category) the word came from.
const SAVED_WORD_CATEGORY = "saved_words";

function savedWordItemId(word) {
  return `saved-word:${String(word || "").toLowerCase()}`;
}

// Idempotently records a saved word: a saved_words row for listing and a fresh
// item_progress row so the word enters the spaced-repetition queue. Re-saving the
// same word does not reset its existing schedule.
async function saveReviewWord(userId, { language, word, translation = "", storyId = "", category = "", today = toIsoDate() }) {
  const safeLanguage = normalizeLanguageId(language, "");
  const safeWord = String(word || "").trim().toLowerCase();
  if (!safeLanguage || !safeWord) return false;

  await db.prepare(`
    INSERT INTO saved_words (user_id, language, word, translation, story_id, category)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, language, word) DO UPDATE SET
      translation = CASE WHEN excluded.translation != '' THEN excluded.translation ELSE saved_words.translation END,
      story_id = CASE WHEN excluded.story_id != '' THEN excluded.story_id ELSE saved_words.story_id END,
      category = CASE WHEN excluded.category != '' THEN excluded.category ELSE saved_words.category END
  `).run(userId, safeLanguage, safeWord, String(translation || ""), String(storyId || ""), String(category || ""));

  const itemId = savedWordItemId(safeWord);
  const existing = await db.prepare(`
    SELECT 1 FROM item_progress
    WHERE user_id = ? AND language = ? AND category = ? AND item_id = ?
  `).get(userId, safeLanguage, SAVED_WORD_CATEGORY, itemId);

  if (!existing) {
    await db.prepare(`
      INSERT INTO item_progress (
        user_id, language, category, item_id, objective, ease, streak, attempts, correct, error_count,
        last_error_type, last_seen_date, next_due_date
      )
      VALUES (?, ?, ?, ?, ?, 1.8, 0, 0, 0, 0, '', NULL, ?)
    `).run(userId, safeLanguage, SAVED_WORD_CATEGORY, itemId, String(translation || ""), today);
  }
  return true;
}

async function removeReviewWord(userId, language, word) {
  const safeLanguage = normalizeLanguageId(language, "");
  const safeWord = String(word || "").trim().toLowerCase();
  if (!safeLanguage || !safeWord) return;
  await db.prepare(`DELETE FROM saved_words WHERE user_id = ? AND language = ? AND word = ?`)
    .run(userId, safeLanguage, safeWord);
  await db.prepare(`DELETE FROM item_progress WHERE user_id = ? AND language = ? AND category = ? AND item_id = ?`)
    .run(userId, safeLanguage, SAVED_WORD_CATEGORY, savedWordItemId(safeWord));
}

async function getSavedReviewWords(userId, language?) {
  const safeLanguage = language ? normalizeLanguageId(language, "") : null;
  const rows = safeLanguage
    ? await db.prepare(`SELECT * FROM saved_words WHERE user_id = ? AND language = ? ORDER BY created_at DESC`).all(userId, safeLanguage)
    : await db.prepare(`SELECT * FROM saved_words WHERE user_id = ? ORDER BY created_at DESC`).all(userId);
  return rows.map((row) => ({
    word: row.word,
    translation: row.translation,
    language: row.language,
    storyId: row.story_id,
    category: row.category,
    createdAt: row.created_at
  }));
}

// Surfaces saved words as practice-pool items (English prompt → target word) so
// they resurface in practice/speak/listen sessions. Item ids line up with the
// saved-word item_progress rows for future SRS scheduling.
async function getSavedWordPoolItems(userId, language) {
  const safeLanguage = normalizeLanguageId(language, "");
  if (!safeLanguage) return [];
  const rows = await db.prepare(`
    SELECT word, translation FROM saved_words WHERE user_id = ? AND language = ?
  `).all(userId, safeLanguage);
  return rows
    .filter((row) => String(row.translation || "").trim())
    .map((row) => ({
      id: savedWordItemId(row.word),
      level: "a1",
      difficulty: "a1",
      prompt: String(row.translation),
      correctAnswer: String(row.word),
      target: String(row.word)
    }));
}

// Saves how far through a story the learner has read so they can resume later.
// Never regresses the furthest sentence reached and never marks the story complete.
async function upsertStoryProgress(userId, { storyId, language, sentenceIndex }) {
  const safeStoryId = String(storyId || "").trim();
  const safeLanguage = normalizeLanguageId(language, "");
  if (!safeStoryId || !safeLanguage) return false;
  const idx = Number.isFinite(sentenceIndex) ? Math.max(0, Math.floor(sentenceIndex)) : 0;
  await db.prepare(`
    INSERT INTO story_completions (user_id, language, story_id, last_sentence_index, started_at, completed_at)
    VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, NULL)
    ON CONFLICT(user_id, story_id) DO UPDATE SET
      last_sentence_index = CASE
        WHEN excluded.last_sentence_index > story_completions.last_sentence_index
        THEN excluded.last_sentence_index
        ELSE story_completions.last_sentence_index
      END,
      started_at = COALESCE(story_completions.started_at, excluded.started_at)
  `).run(userId, safeLanguage, safeStoryId, idx);
  return true;
}

// Returns per-story reading state (resume point, completion, quiz score) for the
// Story Reader library, keyed by story id.
async function getStoryProgress(userId, language?) {
  const safeLanguage = language ? normalizeLanguageId(language, "") : null;
  const rows = safeLanguage
    ? await db.prepare(`SELECT story_id, last_sentence_index, completed_at, quiz_score, quiz_total FROM story_completions WHERE user_id = ? AND language = ?`).all(userId, safeLanguage)
    : await db.prepare(`SELECT story_id, last_sentence_index, completed_at, quiz_score, quiz_total FROM story_completions WHERE user_id = ?`).all(userId);
  const map = {};
  for (const row of rows) {
    map[row.story_id] = {
      lastSentenceIndex: row.last_sentence_index || 0,
      completedAt: row.completed_at || null,
      quizScore: row.quiz_score == null ? null : row.quiz_score,
      quizTotal: row.quiz_total == null ? null : row.quiz_total
    };
  }
  return map;
}

// Records that a learner finished reading a story, storing the quiz score when one
// was taken. Idempotent: re-finishing refreshes the timestamp without duplicating rows.
async function markStoryComplete(userId, { storyId, language, quizScore = null, quizTotal = null }) {
  const safeStoryId = String(storyId || "").trim();
  const safeLanguage = normalizeLanguageId(language, "");
  if (!safeStoryId || !safeLanguage) return false;
  const score = Number.isFinite(quizScore) ? Math.max(0, Math.floor(quizScore)) : null;
  const total = Number.isFinite(quizTotal) ? Math.max(0, Math.floor(quizTotal)) : null;
  await db.prepare(`
    INSERT INTO story_completions (user_id, language, story_id, completed_at, started_at, quiz_score, quiz_total)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?, ?)
    ON CONFLICT(user_id, story_id) DO UPDATE SET
      completed_at = CURRENT_TIMESTAMP,
      started_at = COALESCE(story_completions.started_at, CURRENT_TIMESTAMP),
      quiz_score = COALESCE(excluded.quiz_score, story_completions.quiz_score),
      quiz_total = COALESCE(excluded.quiz_total, story_completions.quiz_total)
  `).run(userId, safeLanguage, safeStoryId, score, total);
  return true;
}

// Awards XP for finishing a story exactly once per (user, story) and rolls the
// daily streak forward the same way a practice session does. Mirrors recordPracticeXp's
// streak math but does not write to session_history (reading is not a session).
async function awardStoryXp(userId, { storyId, language, xpGained, today = toIsoDate() }) {
  await ensureUserState(userId);
  const safeStoryId = String(storyId || "").trim();
  const safeLanguage = normalizeLanguageId(language, "spanish");
  if (!safeStoryId) {
    return { xpGained: 0, alreadyAwarded: false, todayXp: await getTodayXp(userId, safeLanguage, today) };
  }
  const existing = await db
    .prepare(`SELECT xp_awarded FROM story_completions WHERE user_id = ? AND story_id = ?`)
    .get(userId, safeStoryId);
  if (existing && existing.xp_awarded) {
    return { xpGained: 0, alreadyAwarded: true, todayXp: await getTodayXp(userId, safeLanguage, today) };
  }
  const gain = Number.isFinite(xpGained) ? Math.max(0, Math.floor(xpGained)) : 0;
  const tx = db.transaction(async () => {
    await ensureLanguageProgress(userId, safeLanguage);
    const progress = await db
      .prepare(`SELECT streak, last_completed_date FROM language_progress WHERE user_id = ? AND language = ?`)
      .get(userId, safeLanguage);
    let nextStreak = progress.streak;
    if (!progress.last_completed_date) {
      nextStreak = 1;
    } else {
      const last = new Date(progress.last_completed_date + "T00:00:00Z");
      const current = new Date(today + "T00:00:00Z");
      const diffDays = Math.floor((current.getTime() - last.getTime()) / (24 * 60 * 60 * 1000));
      if (diffDays === 1) nextStreak = progress.streak + 1;
      else if (diffDays > 1) nextStreak = 1;
    }
    await addDailyXp(userId, safeLanguage, today, gain);
    await db.prepare(`
      UPDATE language_progress
      SET streak = ?, last_completed_date = ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND language = ?
    `).run(nextStreak, today, userId, safeLanguage);
    await db.prepare(`UPDATE story_completions SET xp_awarded = 1 WHERE user_id = ? AND story_id = ?`)
      .run(userId, safeStoryId);
    await refreshAggregateProgressFromLanguageProgress(userId);
  });
  await tx();
  return { xpGained: gain, alreadyAwarded: false, todayXp: await getTodayXp(userId, safeLanguage, today) };
}

// Aggregates the learner's reading activity. Levels/themes are enriched in the
// route from in-memory story metadata, which the db layer cannot see.
async function getReadingStats(userId, language?) {
  const safeLanguage = language ? normalizeLanguageId(language, "") : null;
  const completedRows = safeLanguage
    ? await db.prepare(`SELECT story_id, quiz_score, quiz_total FROM story_completions WHERE user_id = ? AND language = ? AND completed_at IS NOT NULL`).all(userId, safeLanguage)
    : await db.prepare(`SELECT story_id, quiz_score, quiz_total FROM story_completions WHERE user_id = ? AND completed_at IS NOT NULL`).all(userId);
  const wordsRow = safeLanguage
    ? await db.prepare(`SELECT COUNT(1) AS c FROM saved_words WHERE user_id = ? AND language = ?`).get(userId, safeLanguage)
    : await db.prepare(`SELECT COUNT(1) AS c FROM saved_words WHERE user_id = ?`).get(userId);
  return {
    completedStoryIds: completedRows.map((row) => row.story_id),
    storiesRead: completedRows.length,
    wordsSaved: wordsRow ? wordsRow.c : 0,
    quizzesTaken: completedRows.filter((row) => row.quiz_total != null).length
  };
}

// Returns the set of story ids the learner has actually finished (a row may exist
// only to hold resume progress, so completion is gated on completed_at).
async function getCompletedStoryIds(userId, language?) {
  const safeLanguage = language ? normalizeLanguageId(language, "") : null;
  const rows = safeLanguage
    ? await db.prepare(`SELECT story_id FROM story_completions WHERE user_id = ? AND language = ? AND completed_at IS NOT NULL`).all(userId, safeLanguage)
    : await db.prepare(`SELECT story_id FROM story_completions WHERE user_id = ? AND completed_at IS NOT NULL`).all(userId);
  return rows.map((row) => row.story_id);
}

async function getStats(userId = 1, language) {
  const settings = await getSettings(userId);
  const safeLanguage = normalizeLanguageId(language, settings.targetLanguage || "spanish");

  // Date windows are computed here and bound as parameters rather than expressed
  // with SQLite's DATE('now', ...) modifiers, which have no Postgres equivalent.
  const today = toIsoDate();
  const sinceSevenDays = addDaysIso(today, -6);
  const sinceFourteenDays = addDaysIso(today, -13);
  const sinceHalfYear = addDaysIso(today, -186);

  // These 12 queries are independent reads (and one write-then-read, sanitize-only writes)
  // against disjoint or non-conflicting rows, so they run concurrently instead of one round
  // trip at a time -- sequentially this endpoint was taking 3+ seconds.
  const [
    progress,
    categoryProgress,
    totals,
    recentSessions,
    sessionsByDayRows,
    categoryStatsRows,
    errorTypeTrendRows,
    objectiveStatsRows,
    usageStatsRows,
    dailyXpHistoryRows,
    mistakeReviewCountRow,
    recommendedCategories
  ] = await Promise.all([
    getProgress(userId, safeLanguage),
    getCategoryProgress(userId, safeLanguage),
    db.prepare(`
      SELECT
        COUNT(1) AS sessions_completed,
        COALESCE(AVG(accuracy), 0) AS avg_accuracy,
        COALESCE(SUM(xp_gained), 0) AS total_xp_from_sessions
      FROM session_history
      WHERE user_id = ? AND language = ?
    `).get(userId, safeLanguage),
    db.prepare(`
      SELECT COUNT(1) AS sessions_last_7_days
      FROM session_history
      WHERE user_id = ? AND language = ? AND substr(completed_at, 1, 10) >= ?
    `).get(userId, safeLanguage, sinceSevenDays),
    db.prepare(`
      SELECT substr(completed_at, 1, 10) AS day, COUNT(1) AS sessions
      FROM session_history
      WHERE user_id = ? AND language = ? AND substr(completed_at, 1, 10) >= ?
      GROUP BY substr(completed_at, 1, 10)
      ORDER BY day ASC
    `).all(userId, safeLanguage, sinceSevenDays),
    db.prepare(`
      SELECT
        category,
        COUNT(1) AS sessions,
        COALESCE(AVG(accuracy), 0) AS accuracy,
        MAX(completed_at) AS last_completed_at
      FROM session_history
      WHERE user_id = ? AND language = ?
      GROUP BY category
      ORDER BY sessions DESC, accuracy DESC
    `).all(userId, safeLanguage),
    db.prepare(`
      SELECT error_type, COUNT(1) AS count
      FROM attempt_history
      WHERE user_id = ? AND language = ? AND correct = 0 AND substr(created_at, 1, 10) >= ?
      GROUP BY error_type
      ORDER BY count DESC
      LIMIT 6
    `).all(userId, safeLanguage, sinceFourteenDays),
    db.prepare(`
      SELECT
        objective,
        COUNT(1) AS attempts,
        SUM(correct) AS correct
      FROM attempt_history
      WHERE user_id = ? AND language = ? AND objective <> ''
      GROUP BY objective
      HAVING COUNT(1) > 0
      ORDER BY CAST(SUM(correct) AS REAL) / COUNT(1) ASC, COUNT(1) DESC
      LIMIT 8
    `).all(userId, safeLanguage),
    db.prepare(`
      SELECT item_id, attempts, correct_attempts, completion_rate, last_used_at
      FROM exercise_usage
      WHERE user_id = ? AND language = ?
      ORDER BY completion_rate ASC, attempts DESC, last_used_at DESC
      LIMIT 6
    `).all(userId, safeLanguage),
    db.prepare(`
      SELECT date, xp
      FROM daily_xp
      WHERE user_id = ? AND language = ? AND date >= ?
      ORDER BY date ASC
    `).all(userId, safeLanguage, sinceHalfYear),
    db.prepare(`
      SELECT COUNT(*) as count
      FROM item_progress
      WHERE user_id = ?
        AND language = ?
        AND attempts > 0
        AND error_count > 0
        AND streak = 0
    `).get(userId, safeLanguage) as Promise<{ count: number }>,
    getCategoryRecommendations(userId, safeLanguage)
  ]);

  const sessionsByDayMap = new Map(
    sessionsByDayRows.map((row) => [row.day, row.sessions])
  );
  const sessionsByDay = Array.from({ length: 7 }, (_, index) => {
    const offset = 6 - index;
    const date = toIsoDate(new Date(Date.now() - (offset * 24 * 60 * 60 * 1000)));
    return {
      date,
      sessions: sessionsByDayMap.get(date) || 0
    };
  });

  const categoryStats = categoryStatsRows.map((row) => ({
    category: row.category,
    sessions: row.sessions,
    accuracy: Number((row.accuracy * 100).toFixed(1)),
    lastCompletedAt: row.last_completed_at
  }));

  const errorTypeTrend = errorTypeTrendRows.map((row) => ({ errorType: row.error_type, count: row.count }));

  const objectiveStats = objectiveStatsRows.map((row) => ({
    objective: row.objective,
    attempts: row.attempts,
    accuracy: Number(((row.correct / row.attempts) * 100).toFixed(1))
  }));

  const usageStats = usageStatsRows.map((row) => ({
    itemId: row.item_id,
    attempts: row.attempts,
    correctAttempts: row.correct_attempts,
    completionRate: Number((row.completion_rate * 100).toFixed(1)),
    lastUsedAt: row.last_used_at
  }));
  const dailyXpHistory = dailyXpHistoryRows.map((row) => ({
    date: row.date,
    xp: row.xp
  }));

  const mistakeReviewCount = mistakeReviewCountRow.count;

  const masteredCount = categoryProgress.filter((item) => item.mastery >= 75).length;
  const completionPercent = categoryProgress.length
    ? Math.round(categoryProgress.reduce((sum, item) => sum + item.mastery, 0) / categoryProgress.length)
    : 0;
  const accuracyPercent = categoryProgress.length
    ? Math.round(categoryProgress.reduce((sum, item) => sum + item.accuracy, 0) / categoryProgress.length)
    : 0;

  const weakestCategories = [...categoryProgress]
    .filter((item) => item.attempts > 0)
    .sort((a, b) => a.accuracy - b.accuracy || a.mastery - b.mastery)
    .slice(0, 2)
    .map((item) => item.category);

  const weeklyGoalProgress = settings.weeklyGoalSessions > 0
    ? Math.min(100, Math.round((recentSessions.sessions_last_7_days / settings.weeklyGoalSessions) * 100))
    : 0;

  return {
    sessionsCompleted: totals.sessions_completed,
    sessionsLast7Days: recentSessions.sessions_last_7_days,
    avgSessionAccuracy: Number((totals.avg_accuracy * 100).toFixed(1)),
    totalXpFromSessions: totals.total_xp_from_sessions,
    completionPercent,
    accuracyPercent,
    masteredCount,
    categoryCount: categoryProgress.length,
    streak: progress.streak,
    weeklyGoalProgress,
    weeklyGoalSessions: settings.weeklyGoalSessions,
    sessionsByDay,
    weakestCategories,
    recommendedCategories,
    categoryStats,
    errorTypeTrend,
    objectiveStats,
    usageStats,
    dailyXpHistory,
    mistakeReviewCount
  };
}

async function recordSession({
  userId = 1,
  language,
  category,
  score,
  maxScore,
  mistakes: _mistakes,
  xpGained,
  difficultyLevel,
  today
}) {
  await ensureUserState(userId);
  const safeLanguage = normalizeLanguageId(language, "spanish");
  const accuracy = maxScore > 0 ? score / maxScore : 0;

  const existing = await db
    .prepare(`
      SELECT mastery, attempts, total_answers, correct_answers
      FROM category_progress
      WHERE user_id = ? AND language = ? AND category = ?
    `)
    .get(userId, safeLanguage, category);

  const oldMastery = existing ? existing.mastery : 0;
  const masteryDelta = ((accuracy - 0.6) * 28) + (difficultyLevel === "b2" ? 4 : difficultyLevel === "b1" ? 2 : 0);
  const newMastery = Math.max(0, Math.min(100, oldMastery + masteryDelta));
  const levelUnlocked = levelFromMastery(newMastery);

  if (!existing) {
    await db.prepare(`
      INSERT INTO category_progress (
        user_id, language, category, mastery, attempts, total_answers, correct_answers, level_unlocked, last_practiced_at
      )
      VALUES (?, ?, ?, ?, 1, ?, ?, ?, CURRENT_TIMESTAMP)
    `).run(userId, safeLanguage, category, newMastery, maxScore, score, levelUnlocked);
  } else {
    await db.prepare(`
      UPDATE category_progress
      SET mastery = ?,
          attempts = ?,
          total_answers = ?,
          correct_answers = ?,
          level_unlocked = ?,
          last_practiced_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND language = ? AND category = ?
    `).run(
      newMastery,
      existing.attempts + 1,
      existing.total_answers + maxScore,
      existing.correct_answers + score,
      levelUnlocked,
      userId,
      safeLanguage,
      category
    );
  }

  await db.prepare(`
    INSERT INTO session_history (user_id, language, category, score, max_score, accuracy, xp_gained, difficulty_level)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(userId, safeLanguage, category, score, maxScore, accuracy, xpGained, difficultyLevel);

  await ensureLanguageProgress(userId, safeLanguage);
  const progress = await db.prepare(`
    SELECT total_xp, streak, last_completed_date
    FROM language_progress
    WHERE user_id = ? AND language = ?
  `).get(userId, safeLanguage);

  let nextStreak = progress.streak;
  if (!progress.last_completed_date) {
    nextStreak = 1;
  } else {
    const last = new Date(progress.last_completed_date + "T00:00:00Z");
    const current = new Date(today + "T00:00:00Z");
    const diffDays = Math.floor((current.getTime() - last.getTime()) / (24 * 60 * 60 * 1000));
    if (diffDays === 1) {
      nextStreak = progress.streak + 1;
    } else if (diffDays > 1) {
      nextStreak = 1;
    }
  }

  const totalXp = progress.total_xp + xpGained;
  const learnerLevel = levelFromXp(totalXp);
  await addDailyXp(userId, safeLanguage, today, xpGained);

  await db.prepare(`
    UPDATE language_progress
    SET total_xp = ?,
        streak = ?,
        learner_level = ?,
        last_completed_date = ?,
        updated_at = CURRENT_TIMESTAMP
    WHERE user_id = ? AND language = ?
  `).run(totalXp, nextStreak, learnerLevel, today, userId, safeLanguage);

  await refreshAggregateProgressFromLanguageProgress(userId);

  return {
    xpGained,
    totalXp,
    streak: nextStreak,
    learnerLevel,
    mastery: Number(newMastery.toFixed(1)),
    levelUnlocked
  };
}

async function recordPracticeXp({
  userId = 1,
  language,
  category,
  score,
  maxScore,
  accuracy,
  difficultyLevel,
  xpGained,
  today
}) {
  await ensureUserState(userId);
  const safeLanguage = normalizeLanguageId(language, "spanish");
  await ensureLanguageProgress(userId, safeLanguage);

  const progress = await db.prepare(`
    SELECT total_xp, streak, last_completed_date
    FROM language_progress
    WHERE user_id = ? AND language = ?
  `).get(userId, safeLanguage);

  let nextStreak = progress.streak;
  if (!progress.last_completed_date) {
    nextStreak = 1;
  } else {
    const last = new Date(progress.last_completed_date + "T00:00:00Z");
    const current = new Date(today + "T00:00:00Z");
    const diffDays = Math.floor((current.getTime() - last.getTime()) / (24 * 60 * 60 * 1000));
    if (diffDays === 1) {
      nextStreak = progress.streak + 1;
    } else if (diffDays > 1) {
      nextStreak = 1;
    }
  }

  const totalXp = progress.total_xp + xpGained;
  const learnerLevel = levelFromXp(totalXp);
  await addDailyXp(userId, safeLanguage, today, xpGained);

  await db.prepare(`
    INSERT INTO session_history (user_id, language, category, score, max_score, accuracy, xp_gained, difficulty_level)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(userId, safeLanguage, category, score, maxScore, accuracy, xpGained, difficultyLevel);

  await db.prepare(`
    UPDATE language_progress
    SET total_xp = ?,
        streak = ?,
        learner_level = ?,
        last_completed_date = ?,
        updated_at = CURRENT_TIMESTAMP
    WHERE user_id = ? AND language = ?
  `).run(totalXp, nextStreak, learnerLevel, today, userId, safeLanguage);

  await refreshAggregateProgressFromLanguageProgress(userId);

  return {
    xpGained,
    streak: nextStreak,
    learnerLevel
  };
}

const ACHIEVEMENT_DEFS: Record<string, { name: string; description: string; icon: string }> = {
  streak_3:   { name: "On a Roll",         description: "Maintained a 3-day practice streak",       icon: "flame" },
  streak_7:   { name: "Weekly Warrior",    description: "Maintained a 7-day practice streak",       icon: "flame" },
  streak_30:  { name: "Monthly Master",    description: "Maintained a 30-day practice streak",      icon: "flame" },
  streak_100: { name: "Century Champion",  description: "Maintained a 100-day practice streak",     icon: "trophy" },
  xp_100:     { name: "Getting Started",   description: "Earned 100 XP",                            icon: "star" },
  xp_500:     { name: "Committed Learner", description: "Earned 500 XP",                            icon: "star" },
  xp_1000:    { name: "XP Milestone",      description: "Earned 1,000 XP",                          icon: "star" },
  xp_5000:    { name: "Elite Learner",     description: "Earned 5,000 XP",                          icon: "trophy" },
  polyglot:   { name: "Polyglot",          description: "Practiced 2 or more languages",            icon: "globe" },
  speed_demon:{ name: "Speed Demon",       description: "Perfect session (10+ questions, no hints)", icon: "lightning" },
  night_owl:  { name: "Night Owl",         description: "Practiced between midnight and 4 AM",      icon: "moon" },
  early_bird: { name: "Early Bird",        description: "Practiced between 5 AM and 7 AM",          icon: "sun" },
  unit_1:     { name: "First Unit",        description: "Finished every lesson in a unit",          icon: "graduate" },
  leap_ahead: { name: "Leap Ahead",        description: "Passed a checkpoint to jump ahead",        icon: "lightning" },
  story_1:    { name: "Bookworm",          description: "Read a story to the end",                  icon: "star" }
};

function resolveAchievementDef(achievementId: string) {
  if (ACHIEVEMENT_DEFS[achievementId]) return ACHIEVEMENT_DEFS[achievementId];
  if (achievementId.startsWith("mastery_")) {
    const parts = achievementId.split("_");
    const category = parts.slice(2).join("_");
    return { name: "Category Master", description: `Reached 80%+ mastery in ${category.replace(/_/g, " ")}`, icon: "graduate" };
  }
  if (achievementId.startsWith("completionist_")) {
    const lang = achievementId.replace("completionist_", "");
    return { name: "Completionist", description: `Mastered 10+ categories in ${lang}`, icon: "medal" };
  }
  return { name: achievementId, description: "", icon: "star" };
}

async function checkAndGrantAchievements(userId: number, params: {
  streak: number;
  totalXp: number;
  language: string;
  category: string;
  mastery: number;
  hintsUsed: number;
  revealedAnswers: number;
  score: number;
  maxScore: number;
  isPracticeSession?: boolean;
  // The learning-path result of the session, when it was a path lesson or checkpoint.
  path?: { kind: string; unitDone?: boolean; passed?: boolean } | null;
  now?: Date;
}) {
  const { streak, totalXp, language, category, mastery, hintsUsed, revealedAnswers, score, maxScore, isPracticeSession = false, path = null, now = new Date() } = params;
  const newlyUnlocked: Array<{ id: string; name: string; description: string; icon: string; earnedAt: string }> = [];

  const existingIds = new Set<string>(
    (await db.prepare("SELECT achievement_id FROM achievements WHERE user_id = ?").all(userId) as any[])
      .map((r: any) => String(r.achievement_id))
  );

  async function tryGrant(achievementId: string) {
    if (existingIds.has(achievementId)) return;
    try {
      const info = await db.prepare("INSERT INTO achievements (user_id, achievement_id) VALUES (?, ?) ON CONFLICT (user_id, achievement_id) DO NOTHING").run(userId, achievementId);
      if ((info as any).changes > 0) {
        const row: any = await db.prepare("SELECT earned_at FROM achievements WHERE user_id = ? AND achievement_id = ?").get(userId, achievementId);
        newlyUnlocked.push({ id: achievementId, ...resolveAchievementDef(achievementId), earnedAt: row?.earned_at || new Date().toISOString() });
      }
    } catch (_err) {
      // ignore constraint errors
    }
  }

  for (const days of [3, 7, 30, 100]) {
    if (streak >= days) await tryGrant(`streak_${days}`);
  }

  for (const xp of [100, 500, 1000, 5000]) {
    if (totalXp >= xp) await tryGrant(`xp_${xp}`);
  }

  if (!isPracticeSession && mastery >= 80) {
    await tryGrant(`mastery_${language}_${category}`);
  }

  if (!isPracticeSession) {
    const row: any = await db.prepare(
      "SELECT COUNT(*) as cnt FROM category_progress WHERE user_id = ? AND language = ? AND mastery >= 50"
    ).get(userId, language);
    if ((row?.cnt || 0) >= 10) await tryGrant(`completionist_${language}`);
  }

  const langRow: any = await db.prepare(
    "SELECT COUNT(DISTINCT language) as cnt FROM language_progress WHERE user_id = ? AND total_xp > 0"
  ).get(userId);
  if ((langRow?.cnt || 0) >= 2) await tryGrant("polyglot");

  if (!isPracticeSession && score >= 10 && score === maxScore && hintsUsed === 0 && revealedAnswers === 0) {
    await tryGrant("speed_demon");
  }

  const hour = now.getHours();
  if (hour >= 0 && hour < 4) await tryGrant("night_owl");
  if (hour >= 5 && hour <= 7) await tryGrant("early_bird");

  if (path?.kind === "lesson" && path.unitDone) await tryGrant("unit_1");
  if (path?.kind === "checkpoint" && path.passed) await tryGrant("leap_ahead");

  return newlyUnlocked;
}

// Grants one achievement outside a lesson (a finished story, say). Returns it in a list
// when it is new, so callers can pass it on as unlockedAchievements.
async function grantAchievement(userId: number, achievementId: string) {
  const info = await db.prepare("INSERT INTO achievements (user_id, achievement_id) VALUES (?, ?) ON CONFLICT (user_id, achievement_id) DO NOTHING").run(userId, achievementId);
  if (!((info as any).changes > 0)) return [];
  const row: any = await db.prepare("SELECT earned_at FROM achievements WHERE user_id = ? AND achievement_id = ?").get(userId, achievementId);
  return [{ id: achievementId, ...resolveAchievementDef(achievementId), earnedAt: row?.earned_at || new Date().toISOString() }];
}

async function getUserAchievements(userId: number) {
  const rows: any[] = await db.prepare(
    "SELECT achievement_id, earned_at, metadata_json FROM achievements WHERE user_id = ? ORDER BY earned_at DESC"
  ).all(userId) as any[];
  return rows.map((row: any) => ({
    id: row.achievement_id,
    ...resolveAchievementDef(row.achievement_id),
    earnedAt: row.earned_at
  }));
}

// Every fixed achievement, earned or not (earnedAt is null when not), plus the earned
// per-category and per-language ones, which have no fixed list. Locked counted ones carry
// progress, so a client can show "4 of 7 days". Streak and XP are granted per language,
// so the best language counts.
async function getAchievementCatalog(userId: number) {
  const earned = await getUserAchievements(userId);
  const earnedAt = new Map(earned.map((achievement) => [achievement.id, achievement.earnedAt]));
  const rows: any[] = await db.prepare(
    "SELECT total_xp, streak, last_completed_date FROM language_progress WHERE user_id = ?"
  ).all(userId) as any[];
  const bestXp = rows.reduce((max, row) => Math.max(max, Number(row.total_xp) || 0), 0);
  const bestStreak = rows.reduce(
    (max, row) => Math.max(max, liveStreak(Number(row.streak) || 0, row.last_completed_date || null)),
    0
  );
  const languages = rows.filter((row) => Number(row.total_xp) > 0).length;

  function progressFor(id: string) {
    const counted = /^(streak|xp)_(\d+)$/.exec(id);
    if (counted) {
      const target = Number(counted[2]);
      return { current: Math.min(counted[1] === "streak" ? bestStreak : bestXp, target), target };
    }
    if (id === "polyglot") return { current: Math.min(languages, 2), target: 2 };
    return null;
  }

  const fixed = Object.entries(ACHIEVEMENT_DEFS).map(([id, def]) => ({
    id,
    ...def,
    earnedAt: earnedAt.get(id) ?? null,
    progress: earnedAt.has(id) ? null : progressFor(id)
  }));
  const dynamic = earned
    .filter((achievement) => !ACHIEVEMENT_DEFS[achievement.id])
    .map((achievement) => ({ ...achievement, progress: null }));
  return [...fixed, ...dynamic];
}

async function runInTransaction(operation) {
  const tx = db.transaction(operation);
  return tx();
}

async function getContentFingerprints(): Promise<Record<string, string>> {
  const rows = await db.prepare("SELECT language, category, fingerprint FROM content_versions").all() as any[];
  const result: Record<string, string> = {};
  for (const row of rows) {
    result[`${row.language}:${row.category}`] = row.fingerprint;
  }
  return result;
}

async function upsertContentFingerprint(language: string, category: string, fingerprint: string): Promise<void> {
  await db.prepare(`
    INSERT INTO content_versions (language, category, fingerprint, updated_at)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(language, category) DO UPDATE SET fingerprint = excluded.fingerprint, updated_at = CURRENT_TIMESTAMP
  `).run(language, category, fingerprint);
}

// Batched form of upsertContentFingerprint for the startup reconciliation, which
// writes one row per language/category (~112 of them). Same reasoning as
// upsertWordTranslations: per-row round-trips are free on SQLite and slow on Neon.
async function upsertContentFingerprints(entries: any[]): Promise<number> {
  if (!Array.isArray(entries) || entries.length === 0) return 0;

  // A single INSERT ... ON CONFLICT cannot touch the same conflicting row twice.
  const deduped = new Map<string, any>();
  for (const entry of entries) {
    deduped.set(`${entry.language}::${entry.category}`, entry);
  }

  const rows = [...deduped.values()];
  const CHUNK = 400;

  for (let offset = 0; offset < rows.length; offset += CHUNK) {
    const chunk = rows.slice(offset, offset + CHUNK);
    const params: any[] = [];
    for (const row of chunk) params.push(row.language, row.category, row.fingerprint);
    const tuples = chunk.map(() => "(?, ?, ?, CURRENT_TIMESTAMP)").join(", ");
    await db.prepare(`
      INSERT INTO content_versions (language, category, fingerprint, updated_at)
      VALUES ${tuples}
      ON CONFLICT(language, category) DO UPDATE SET
        fingerprint = excluded.fingerprint,
        updated_at = CURRENT_TIMESTAMP
    `).run(...params);
  }

  return rows.length;
}

async function resetCategoryProgress(language: string, category: string) {
  await db.transaction(async () => {
    await db.prepare("DELETE FROM item_progress WHERE language = ? AND category = ?").run(language, category);
    await db.prepare("DELETE FROM category_progress WHERE language = ? AND category = ?").run(language, category);
  })();
}

async function createWordTranslationsTable(): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS word_translations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      language TEXT NOT NULL,
      word TEXT NOT NULL,
      translation TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'libretranslate',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(language, word)
    )
  `);
  // Add source column to existing databases that predate this field
  const cols = await db.columnInfo("word_translations") as { name: string }[];
  if (!cols.some((c) => c.name === "source")) {
    await db.exec("ALTER TABLE word_translations ADD COLUMN source TEXT NOT NULL DEFAULT 'libretranslate'");
  }
}

// Words LibreTranslate answered but couldn't translate usefully (it returned the word
// unchanged, or only punctuation). Kept apart from word_translations so a miss is never
// served as a translation, and skipped for WORD_MISS_TTL_MS so a word the service can't
// handle doesn't wake it up on every view.
async function createWordTranslationMissesTable(): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS word_translation_misses (
      language TEXT NOT NULL,
      word TEXT NOT NULL,
      checked_at TEXT NOT NULL,
      PRIMARY KEY (language, word)
    )
  `);
}

const WORD_MISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function wordMissCutoff(now: number): string {
  return new Date(now - WORD_MISS_TTL_MS).toISOString();
}

// Records words LibreTranslate couldn't translate, and prunes misses old enough to be
// retried anyway, so the table stays small.
async function recordWordTranslationMisses(
  language: string,
  words: string[],
  now: number = Date.now()
): Promise<number> {
  const unique = [...new Set(words.map((word) => String(word || "").trim().toLowerCase()))]
    .filter(Boolean);
  if (!unique.length) return 0;
  const checkedAt = new Date(now).toISOString();
  const CHUNK = 400;
  for (let offset = 0; offset < unique.length; offset += CHUNK) {
    const chunk = unique.slice(offset, offset + CHUNK);
    const params: any[] = [];
    for (const word of chunk) params.push(language, word, checkedAt);
    await db.prepare(`
      INSERT INTO word_translation_misses (language, word, checked_at)
      VALUES ${chunk.map(() => "(?, ?, ?)").join(", ")}
      ON CONFLICT(language, word) DO UPDATE SET checked_at = excluded.checked_at
    `).run(...params);
  }
  await db.prepare("DELETE FROM word_translation_misses WHERE checked_at < ?").run(wordMissCutoff(now));
  return unique.length;
}

// The words of a course that missed within the last WORD_MISS_TTL_MS: of `words` when
// given, otherwise all of them.
async function getRecentWordTranslationMisses(
  language: string,
  words: string[] | null = null,
  now: number = Date.now()
): Promise<Set<string>> {
  if (words && !words.length) return new Set();
  const wordFilter = words ? ` AND word IN (${words.map(() => "?").join(", ")})` : "";
  const rows = await db
    .prepare(
      `SELECT word FROM word_translation_misses WHERE language = ? AND checked_at >= ?${wordFilter}`
    )
    .all(language, wordMissCutoff(now), ...(words || [])) as { word: string }[];
  return new Set(rows.map((row) => row.word));
}

async function getCachedWordTranslations(language: string, words: string[]): Promise<Record<string, string>> {
  if (!words.length) return {};
  const placeholders = words.map(() => "?").join(", ");
  const rows = await db
    .prepare(
      `SELECT word, translation FROM word_translations WHERE language = ? AND word IN (${placeholders})`
    )
    .all(language, ...words) as { word: string; translation: string }[];
  const result: Record<string, string> = {};
  for (const row of rows) result[row.word] = row.translation;
  return result;
}

// Every word cached for a course, from content or LibreTranslate.
async function listCachedWords(language: string): Promise<Set<string>> {
  const rows = await db
    .prepare("SELECT word FROM word_translations WHERE language = ?")
    .all(language) as { word: string }[];
  return new Set(rows.map((row) => row.word));
}

async function upsertWordTranslation(language: string, word: string, translation: string, source = "libretranslate"): Promise<void> {
  await db.prepare(`
    INSERT INTO word_translations (language, word, translation, source)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(language, word) DO UPDATE SET
      translation = excluded.translation,
      source = excluded.source,
      created_at = CURRENT_TIMESTAMP
  `).run(language, word, translation, source);
}

// Batched form of upsertWordTranslation, used by the startup content seeding.
// One statement per chunk instead of one per word: seeding ~1000 words was a
// thousand sequential round-trips, which is free on local SQLite but takes about
// a minute against a hosted Postgres.
//
// Entries are de-duplicated on (language, word) with the last occurrence winning,
// matching what sequential upserts produced -- and required, because a single
// INSERT ... ON CONFLICT cannot touch the same conflicting row twice.
async function upsertWordTranslations(entries: any[]): Promise<number> {
  if (!Array.isArray(entries) || entries.length === 0) return 0;

  const deduped = new Map<string, any>();
  for (const entry of entries) {
    const language = String(entry.language || "").trim().toLowerCase();
    const word = String(entry.word || "").trim().toLowerCase();
    const translation = String(entry.translation || "").trim();
    if (!language || !word || !translation) continue;
    deduped.set(`${language}::${word}`, {
      language,
      word,
      translation,
      source: entry.source || "libretranslate"
    });
  }

  const rows = [...deduped.values()];
  const CHUNK = 400; // 4 params per row, well under Postgres' 65535 bind limit

  for (let offset = 0; offset < rows.length; offset += CHUNK) {
    const chunk = rows.slice(offset, offset + CHUNK);
    const params: any[] = [];
    for (const row of chunk) params.push(row.language, row.word, row.translation, row.source);
    const tuples = chunk.map(() => "(?, ?, ?, ?)").join(", ");
    await db.prepare(`
      INSERT INTO word_translations (language, word, translation, source)
      VALUES ${tuples}
      ON CONFLICT(language, word) DO UPDATE SET
        translation = excluded.translation,
        source = excluded.source,
        created_at = CURRENT_TIMESTAMP
    `).run(...params);
  }

  return rows.length;
}

async function clearContentWordTranslations(): Promise<void> {
  await db.exec("DELETE FROM word_translations WHERE source = 'content'");
}

// `total` counts translations only. `misses` counts the words currently being skipped
// because LibreTranslate couldn't translate them (and nothing else has since).
async function getWordTranslationCounts(
  now: number = Date.now()
): Promise<{ libretranslate: number; content: number; total: number; misses: number }> {
  const rows = await db
    .prepare("SELECT source, COUNT(*) AS count FROM word_translations GROUP BY source")
    .all() as { source: string; count: number | string }[];
  let libretranslate = 0;
  let content = 0;
  for (const row of rows) {
    if (row.source === "content") content += Number(row.count);
    else libretranslate += Number(row.count);
  }
  const missRow = await db.prepare(`
    SELECT COUNT(*) AS count FROM word_translation_misses m
    WHERE m.checked_at >= ?
      AND NOT EXISTS (
        SELECT 1 FROM word_translations t WHERE t.language = m.language AND t.word = m.word
      )
  `).get(wordMissCutoff(now)) as { count: number | string } | undefined;
  const misses = Number(missRow?.count || 0);
  return { libretranslate, content, total: libretranslate + content, misses };
}

// Empties the whole cache, LibreTranslate rows and misses included.
async function clearWordTranslations(): Promise<void> {
  await db.exec("DELETE FROM word_translations");
  await db.exec("DELETE FROM word_translation_misses");
}

// Store subscriptions (RevenueCat). One row per user and entitlement, overwritten
// from RevenueCat's subscriber record on every sync, so it is a cache of their state
// rather than a log. billing_events only exists to make webhook delivery idempotent.
async function createSubscriptionTables(): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS subscriptions (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      entitlement TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'revenuecat',
      product_id TEXT NOT NULL DEFAULT '',
      store TEXT NOT NULL DEFAULT '',
      expires_at TEXT,
      will_renew INTEGER NOT NULL DEFAULT 0,
      billing_issue INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(user_id, entitlement)
    );

    CREATE TABLE IF NOT EXISTS billing_events (
      event_id TEXT PRIMARY KEY,
      user_id INTEGER,
      event_type TEXT NOT NULL DEFAULT '',
      received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

async function upsertSubscription({
  userId,
  entitlement,
  provider = "revenuecat",
  productId = "",
  store = "",
  expiresAt = null,
  willRenew = false,
  billingIssue = false
}) {
  await db.prepare(`
    INSERT INTO subscriptions (
      user_id, entitlement, provider, product_id, store, expires_at, will_renew, billing_issue, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(user_id, entitlement) DO UPDATE SET
      provider = excluded.provider,
      product_id = excluded.product_id,
      store = excluded.store,
      expires_at = excluded.expires_at,
      will_renew = excluded.will_renew,
      billing_issue = excluded.billing_issue,
      updated_at = CURRENT_TIMESTAMP
  `).run(
    userId,
    entitlement,
    provider,
    productId,
    store,
    expiresAt,
    willRenew ? 1 : 0,
    billingIssue ? 1 : 0
  );
}

async function deleteSubscription(userId: number, entitlement: string) {
  await db.prepare(
    "DELETE FROM subscriptions WHERE user_id = ? AND entitlement = ?"
  ).run(userId, entitlement);
}

// A NULL expires_at is a non-expiring (lifetime/promotional) grant. ISO-8601 UTC
// strings compare correctly as text, so the cutoff is bound as a parameter.
async function getActiveSubscription(userId: number, entitlement: string, nowIso = toIsoDateTime()) {
  const row = await db.prepare(`
    SELECT entitlement, product_id, store, expires_at, will_renew, billing_issue
    FROM subscriptions
    WHERE user_id = ? AND entitlement = ? AND (expires_at IS NULL OR expires_at > ?)
  `).get(userId, entitlement, nowIso);
  if (!row) return null;
  return {
    entitlement: row.entitlement,
    productId: row.product_id,
    store: row.store,
    expiresAt: row.expires_at,
    willRenew: Boolean(row.will_renew),
    billingIssue: Boolean(row.billing_issue)
  };
}

// Returns false when the event id was already recorded (a webhook redelivery).
async function recordBillingEvent({ eventId, userId = null, eventType = "" }): Promise<boolean> {
  const inserted = await db.prepare(`
    INSERT INTO billing_events (event_id, user_id, event_type)
    VALUES (?, ?, ?)
    ON CONFLICT(event_id) DO NOTHING
    RETURNING event_id
  `).get(eventId, userId, eventType);
  return Boolean(inserted);
}

async function forgetBillingEvent(eventId: string) {
  await db.prepare("DELETE FROM billing_events WHERE event_id = ?").run(eventId);
}

// The placeholder account seedDefaultUser creates as id 1. Nobody signs in as it, so the
// admin user list and growth stats leave it out.
const SEED_USER_EMAIL = "local@lingoflow.dev";

// Admin tables. premium_grants is Premium an admin gives by hand; it is kept apart from
// subscriptions because every RevenueCat sync overwrites or deletes that row. login_events
// logs each sign-in, and user_activity records each day a user made an authenticated
// request, per client ("web" or "android").
async function createAdminTables(): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS premium_grants (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      note TEXT NOT NULL DEFAULT '',
      expires_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS login_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      method TEXT NOT NULL,
      client TEXT NOT NULL DEFAULT 'web',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_login_events_user
    ON login_events(user_id, created_at);

    CREATE INDEX IF NOT EXISTS idx_login_events_created
    ON login_events(created_at);

    CREATE TABLE IF NOT EXISTS user_activity (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day TEXT NOT NULL,
      client TEXT NOT NULL DEFAULT 'web',
      PRIMARY KEY(user_id, day, client)
    );

    CREATE INDEX IF NOT EXISTS idx_user_activity_day
    ON user_activity(day);
  `);
}

async function grantPremium({ userId, grantedBy = null, note = "", expiresAt = null }: {
  userId: number;
  grantedBy?: number | null;
  note?: string;
  expiresAt?: string | null;
}) {
  await db.prepare(`
    INSERT INTO premium_grants (user_id, granted_by, note, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      granted_by = excluded.granted_by,
      note = excluded.note,
      expires_at = excluded.expires_at,
      created_at = excluded.created_at
  `).run(userId, grantedBy, note, expiresAt, toIsoDateTime());
}

async function revokePremiumGrant(userId: number): Promise<boolean> {
  const result = await db.prepare("DELETE FROM premium_grants WHERE user_id = ?").run(userId);
  return result.changes > 0;
}

// A NULL expires_at never expires, as with subscriptions.
async function getActivePremiumGrant(userId: number, nowIso = toIsoDateTime()) {
  const row = await db.prepare(`
    SELECT note, expires_at, created_at
    FROM premium_grants
    WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?)
  `).get(userId, nowIso);
  if (!row) return null;
  return { note: row.note, expiresAt: row.expires_at, createdAt: row.created_at };
}

async function recordLogin({ userId, method, client = "web" }: {
  userId: number;
  method: string;
  client?: string;
}) {
  await db.prepare(`
    INSERT INTO login_events (user_id, method, client, created_at)
    VALUES (?, ?, ?, ?)
  `).run(userId, method, client, toIsoDateTime());
}

async function recordUserActivity({ userId, client = "web", day = toIsoDate() }: {
  userId: number;
  client?: string;
  day?: string;
}) {
  await db.prepare(`
    INSERT INTO user_activity (user_id, day, client)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id, day, client) DO NOTHING
  `).run(userId, day, client);
}

// SQLite's CURRENT_TIMESTAMP default is "YYYY-MM-DD HH:MM:SS" in UTC with no zone, which
// browsers parse as local time. The admin API returns ISO-8601 with an explicit Z.
function toUtcIso(value: unknown): string | null {
  if (!value) return null;
  const text = String(value);
  const parsed = new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text) ? `${text.replace(" ", "T")}Z` : text);
  return Number.isNaN(parsed.getTime()) ? text : parsed.toISOString();
}

const ADMIN_USER_SORTS: Record<string, string> = {
  created: "u.created_at DESC, u.id DESC",
  active: "COALESCE(a.last_active_day, '') DESC, u.id DESC",
  xp: "COALESCE(x.total_xp, 0) DESC, u.id DESC",
  logins: "COALESCE(l.login_count, 0) DESC, u.id DESC"
};

// One page of users with their sign-in, activity, XP and Premium state, for the admin
// Users tab. search matches email or display name.
async function listUsersForAdmin({
  search = "",
  sort = "created",
  limit = 50,
  offset = 0,
  entitlement = "premium",
  now = new Date()
}: {
  search?: string;
  sort?: string;
  limit?: number;
  offset?: number;
  entitlement?: string;
  now?: Date;
} = {}) {
  const nowIso = toIsoDateTime(now);
  const activeSince = addDaysIso(toIsoDate(now), -29);
  const term = String(search || "").trim().toLowerCase();
  const pattern = `%${term}%`;
  const safeLimit = Math.max(1, Math.min(200, Number.isInteger(limit) ? limit : 50));
  const safeOffset = Math.max(0, Number.isInteger(offset) ? offset : 0);
  const orderBy = ADMIN_USER_SORTS[sort] || ADMIN_USER_SORTS.created;
  const where = "u.email <> ? AND (? = '' OR LOWER(u.email) LIKE ? OR LOWER(u.display_name) LIKE ?)";
  const whereParams = [SEED_USER_EMAIL, term, pattern, pattern];

  const totalRow = await db.prepare(`SELECT COUNT(*) AS total FROM users u WHERE ${where}`)
    .get(...whereParams);

  const rows = await db.prepare(`
    SELECT
      u.id, u.email, u.display_name, u.auth_provider, u.email_verified, u.created_at,
      l.last_login_at, l.login_count,
      a.last_active_day, a.active_days,
      x.total_xp,
      g.expires_at AS grant_expires_at, g.note AS grant_note, g.created_at AS grant_created_at,
      s.expires_at AS subscription_expires_at, s.store AS subscription_store,
      s.product_id AS subscription_product_id,
      CASE WHEN s.user_id IS NULL THEN 0 ELSE 1 END AS has_subscription
    FROM users u
    LEFT JOIN (
      SELECT user_id, MAX(created_at) AS last_login_at, COUNT(*) AS login_count
      FROM login_events
      GROUP BY user_id
    ) l ON l.user_id = u.id
    LEFT JOIN (
      SELECT user_id, MAX(day) AS last_active_day,
        COUNT(DISTINCT CASE WHEN day >= ? THEN day END) AS active_days
      FROM user_activity
      GROUP BY user_id
    ) a ON a.user_id = u.id
    LEFT JOIN (
      SELECT user_id, SUM(xp) AS total_xp
      FROM daily_xp
      GROUP BY user_id
    ) x ON x.user_id = u.id
    LEFT JOIN premium_grants g
      ON g.user_id = u.id AND (g.expires_at IS NULL OR g.expires_at > ?)
    LEFT JOIN subscriptions s
      ON s.user_id = u.id AND s.entitlement = ? AND (s.expires_at IS NULL OR s.expires_at > ?)
    WHERE ${where}
    ORDER BY ${orderBy}
    LIMIT ? OFFSET ?
  `).all(activeSince, nowIso, entitlement, nowIso, ...whereParams, safeLimit, safeOffset);

  // The courses each user on this page has done lessons in, most recent first.
  const languagesByUser = new Map<number, Array<{ language: string; sessions: number; lastAt: string | null }>>();
  if (rows.length) {
    const ids = rows.map((row: any) => Number(row.id));
    const languageRows = await db.prepare(`
      SELECT user_id, language, COUNT(*) AS sessions, MAX(completed_at) AS last_at
      FROM session_history
      WHERE user_id IN (${ids.map(() => "?").join(", ")})
      GROUP BY user_id, language
      ORDER BY MAX(completed_at) DESC
    `).all(...ids);
    for (const row of languageRows) {
      const userId = Number(row.user_id);
      const list = languagesByUser.get(userId) || [];
      list.push({ language: row.language, sessions: Number(row.sessions) || 0, lastAt: toUtcIso(row.last_at) });
      languagesByUser.set(userId, list);
    }
  }

  return {
    total: Number(totalRow?.total) || 0,
    users: rows.map((row: any) => ({
      id: Number(row.id),
      email: row.email,
      displayName: row.display_name,
      authProvider: row.auth_provider,
      emailVerified: Boolean(row.email_verified),
      createdAt: toUtcIso(row.created_at),
      lastLoginAt: toUtcIso(row.last_login_at),
      loginCount: Number(row.login_count) || 0,
      lastActiveDay: row.last_active_day || null,
      activeDays30: Number(row.active_days) || 0,
      totalXp: Number(row.total_xp) || 0,
      languages: languagesByUser.get(Number(row.id)) || [],
      subscription: Number(row.has_subscription)
        ? {
          expiresAt: row.subscription_expires_at || null,
          store: row.subscription_store || "",
          productId: row.subscription_product_id || "",
          // A store purchase without an end date is Premium Lifetime, bought once.
          lifetime: !row.subscription_expires_at
        }
        : null,
      grant: row.grant_created_at
        ? {
          expiresAt: row.grant_expires_at || null,
          note: row.grant_note || "",
          createdAt: toUtcIso(row.grant_created_at)
        }
        : null
    }))
  };
}

// Registration growth, activity and sign-ins over the last `days` days (UTC), for the
// admin Users tab. Activity is only recorded from the release that added user_activity,
// so trackingSince says where that data starts.
async function getUserGrowthStats({
  days = 90,
  entitlement = "premium",
  now = new Date()
}: { days?: number; entitlement?: string; now?: Date } = {}) {
  const span = Math.max(7, Math.min(730, Number.isInteger(days) ? days : 90));
  const today = toIsoDate(now);
  const nowIso = toIsoDateTime(now);
  const windowStart = addDaysIso(today, -(span - 1));
  const weekStart = addDaysIso(today, -6);
  const monthStart = addDaysIso(today, -29);

  const totals = await db.prepare(`
    SELECT
      COUNT(*) AS users,
      SUM(CASE WHEN email_verified = 1 THEN 1 ELSE 0 END) AS verified,
      SUM(CASE WHEN auth_provider = 'google' THEN 1 ELSE 0 END) AS google,
      SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS new_week,
      SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS new_month,
      SUM(CASE WHEN created_at < ? THEN 1 ELSE 0 END) AS before_window
    FROM users
    WHERE email <> ?
  `).get(weekStart, monthStart, windowStart, SEED_USER_EMAIL);

  // Renewing subscriptions and lifetime purchases (no end date) are counted apart.
  const subscriptions = await db.prepare(`
    SELECT
      SUM(CASE WHEN expires_at IS NOT NULL THEN 1 ELSE 0 END) AS renewing,
      SUM(CASE WHEN expires_at IS NULL THEN 1 ELSE 0 END) AS lifetime
    FROM subscriptions
    WHERE entitlement = ? AND (expires_at IS NULL OR expires_at > ?)
  `).get(entitlement, nowIso);
  const grants = await db.prepare(`
    SELECT COUNT(*) AS n FROM premium_grants
    WHERE expires_at IS NULL OR expires_at > ?
  `).get(nowIso);

  const active = await db.prepare(`
    SELECT
      COUNT(DISTINCT CASE WHEN day = ? THEN user_id END) AS today,
      COUNT(DISTINCT CASE WHEN day >= ? THEN user_id END) AS week,
      COUNT(DISTINCT user_id) AS month,
      COUNT(DISTINCT CASE WHEN client = 'web' THEN user_id END) AS month_web,
      COUNT(DISTINCT CASE WHEN client = 'android' THEN user_id END) AS month_android
    FROM user_activity
    WHERE day >= ?
  `).get(today, weekStart, monthStart);

  const logins = await db.prepare(`
    SELECT
      SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS week,
      COUNT(*) AS month,
      COUNT(DISTINCT user_id) AS month_users
    FROM login_events
    WHERE created_at >= ?
  `).get(weekStart, monthStart);

  const trackingRow = await db.prepare("SELECT MIN(day) AS first_day FROM user_activity").get();

  // Lessons per course, all time and in the last 30 days, busiest course first.
  const languageRows = await db.prepare(`
    SELECT h.language,
      COUNT(DISTINCT h.user_id) AS users,
      COUNT(*) AS sessions,
      COUNT(DISTINCT CASE WHEN h.completed_at >= ? THEN h.user_id END) AS users_month,
      SUM(CASE WHEN h.completed_at >= ? THEN 1 ELSE 0 END) AS sessions_month
    FROM session_history h
    JOIN users u ON u.id = h.user_id
    WHERE u.email <> ?
    GROUP BY h.language
    ORDER BY COUNT(DISTINCT CASE WHEN h.completed_at >= ? THEN h.user_id END) DESC, COUNT(*) DESC
  `).all(monthStart, monthStart, SEED_USER_EMAIL, monthStart);

  const signupRows = await db.prepare(`
    SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n
    FROM users
    WHERE created_at >= ? AND email <> ?
    GROUP BY substr(created_at, 1, 10)
  `).all(windowStart, SEED_USER_EMAIL);
  const activeRows = await db.prepare(`
    SELECT day,
      COUNT(DISTINCT user_id) AS n,
      COUNT(DISTINCT CASE WHEN client = 'web' THEN user_id END) AS web,
      COUNT(DISTINCT CASE WHEN client = 'android' THEN user_id END) AS android
    FROM user_activity
    WHERE day >= ?
    GROUP BY day
  `).all(windowStart);
  const loginRows = await db.prepare(`
    SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n
    FROM login_events
    WHERE created_at >= ?
    GROUP BY substr(created_at, 1, 10)
  `).all(windowStart);

  const signupsByDay = new Map(signupRows.map((row: any) => [row.day, Number(row.n) || 0]));
  const activeByDay = new Map(activeRows.map((row: any) => [row.day, row]));
  const loginsByDay = new Map(loginRows.map((row: any) => [row.day, Number(row.n) || 0]));

  let cumulative = Number(totals?.before_window) || 0;
  const daily = [];
  for (let offset = 0; offset < span; offset += 1) {
    const date = addDaysIso(windowStart, offset);
    const signups = Number(signupsByDay.get(date)) || 0;
    const activeRow: any = activeByDay.get(date);
    cumulative += signups;
    daily.push({
      date,
      signups,
      totalUsers: cumulative,
      activeUsers: Number(activeRow?.n) || 0,
      activeWeb: Number(activeRow?.web) || 0,
      activeAndroid: Number(activeRow?.android) || 0,
      logins: Number(loginsByDay.get(date)) || 0
    });
  }

  return {
    days: span,
    trackingSince: trackingRow?.first_day || null,
    totals: {
      users: Number(totals?.users) || 0,
      verified: Number(totals?.verified) || 0,
      google: Number(totals?.google) || 0,
      newLast7Days: Number(totals?.new_week) || 0,
      newLast30Days: Number(totals?.new_month) || 0,
      premiumSubscriptions: Number(subscriptions?.renewing) || 0,
      premiumLifetime: Number(subscriptions?.lifetime) || 0,
      premiumGrants: Number(grants?.n) || 0
    },
    active: {
      today: Number(active?.today) || 0,
      last7Days: Number(active?.week) || 0,
      last30Days: Number(active?.month) || 0,
      last30DaysWeb: Number(active?.month_web) || 0,
      last30DaysAndroid: Number(active?.month_android) || 0
    },
    logins: {
      last7Days: Number(logins?.week) || 0,
      last30Days: Number(logins?.month) || 0,
      usersLast30Days: Number(logins?.month_users) || 0
    },
    languages: languageRows.map((row: any) => ({
      language: row.language,
      users: Number(row.users) || 0,
      sessions: Number(row.sessions) || 0,
      usersLast30Days: Number(row.users_month) || 0,
      sessionsLast30Days: Number(row.sessions_month) || 0
    })),
    daily
  };
}

// Problems learners report with an exercise ("more than one answer fits"). One row per
// learner, item and reason, so reporting twice counts once. A report is `open` until an
// admin moves the exercise to `in_progress` (being looked at), `resolved` (fixed) or
// `dismissed` (nothing wrong). Only open reports count toward the admin badge.
type ContentReportStatus = "open" | "in_progress" | "resolved" | "dismissed";

async function createContentReportsTable(): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS content_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      language TEXT NOT NULL,
      item_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, language, item_id, reason)
    );
  `);
  const names = new Set((await db.columnInfo("content_reports")).map((column) => column.name));
  if (!names.has("status")) {
    await db.exec("ALTER TABLE content_reports ADD COLUMN status TEXT NOT NULL DEFAULT 'open'");
  }
  if (!names.has("comment")) {
    await db.exec("ALTER TABLE content_reports ADD COLUMN comment TEXT NOT NULL DEFAULT ''");
  }
  if (!names.has("resolved_at")) {
    await db.exec("ALTER TABLE content_reports ADD COLUMN resolved_at TEXT");
  }
  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_content_reports_status
    ON content_reports(status, language, item_id);
  `);
}

// Reporting the same problem again reopens it (the exercise may have been marked fixed
// when it wasn't) and replaces the comment when a new one is given.
async function reportContent({ userId, language, itemId, reason, comment = "" }: {
  userId: number;
  language: string;
  itemId: string;
  reason: string;
  comment?: string;
}) {
  await db.prepare(`
    INSERT INTO content_reports (user_id, language, item_id, reason, comment, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, language, item_id, reason) DO UPDATE SET
      status = 'open',
      resolved_at = NULL,
      created_at = excluded.created_at,
      comment = CASE WHEN excluded.comment <> '' THEN excluded.comment ELSE content_reports.comment END
  `).run(userId, language, itemId, reason, comment, new Date().toISOString());
}

// Reported exercises with the given status, one entry per exercise: how many learners
// reported it, for which reasons, and what they wrote. Most reported first.
async function listContentReports(status: ContentReportStatus = "open") {
  const rows = await db.prepare(`
    SELECT user_id, language, item_id, reason, comment, created_at, resolved_at
    FROM content_reports
    WHERE status = ?
    ORDER BY created_at DESC
    LIMIT 2000
  `).all(status);

  const byItem = new Map<string, {
    language: string;
    itemId: string;
    status: ContentReportStatus;
    reporters: Set<number>;
    reasons: Record<string, number>;
    comments: { text: string; reason: string; createdAt: string }[];
    lastReportedAt: string;
    resolvedAt: string | null;
  }>();
  for (const row of rows as any[]) {
    const key = `${row.language}\u0000${row.item_id}`;
    let entry = byItem.get(key);
    if (!entry) {
      entry = {
        language: row.language,
        itemId: row.item_id,
        status,
        reporters: new Set(),
        reasons: {},
        comments: [],
        // Rows come newest first, so the first one seen is the latest report.
        lastReportedAt: String(row.created_at || ""),
        resolvedAt: row.resolved_at || null
      };
      byItem.set(key, entry);
    }
    entry.reporters.add(Number(row.user_id));
    entry.reasons[row.reason] = (entry.reasons[row.reason] || 0) + 1;
    const text = String(row.comment || "").trim();
    if (text) entry.comments.push({ text, reason: row.reason, createdAt: String(row.created_at || "") });
  }

  return [...byItem.values()]
    .map(({ reporters, ...entry }) => ({ ...entry, reports: reporters.size }))
    .sort((a, b) => b.reports - a.reports || b.lastReportedAt.localeCompare(a.lastReportedAt))
    .slice(0, 500);
}

// Marks every report on an exercise with the new status; returns how many rows changed.
async function setContentReportStatus({ language, itemId, status }: {
  language: string;
  itemId: string;
  status: ContentReportStatus;
}): Promise<number> {
  const resolvedAt = status === "resolved" || status === "dismissed" ? new Date().toISOString() : null;
  const result = await db.prepare(`
    UPDATE content_reports SET status = ?, resolved_at = ?
    WHERE language = ? AND item_id = ? AND status <> ?
  `).run(status, resolvedAt, language, itemId, status);
  return Number(result?.changes) || 0;
}

// Exercises with at least one open report, for the admin badge.
async function countOpenContentReports(): Promise<number> {
  const row = await db.prepare(`
    SELECT COUNT(*) AS count FROM (
      SELECT DISTINCT language, item_id FROM content_reports WHERE status = 'open'
    ) AS open_items
  `).get();
  return Number(row?.count) || 0;
}

// Learning path. A unit is one category at one CEFR level; path_units counts the lessons
// finished in each, path_state holds the level a language's path starts at (set by the
// placement check), and path_sessions tags the active sessions that belong to the path so
// completing one can advance it.
async function createPathTables(): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS path_units (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      language TEXT NOT NULL,
      level TEXT NOT NULL,
      category TEXT NOT NULL,
      lessons_done INTEGER NOT NULL DEFAULT 0,
      tested_out INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(user_id, language, level, category)
    );

    CREATE TABLE IF NOT EXISTS path_state (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      language TEXT NOT NULL,
      start_level TEXT NOT NULL DEFAULT 'a1',
      placement_done INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(user_id, language)
    );

    CREATE TABLE IF NOT EXISTS path_sessions (
      session_id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      level TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    -- Unit exams taken, for "Last exam" and which skills an exam has confirmed.
    -- per_skill_json maps each skill id to { correct, total }.
    CREATE TABLE IF NOT EXISTS unit_exams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      language TEXT NOT NULL,
      level TEXT NOT NULL,
      category TEXT NOT NULL,
      correct INTEGER NOT NULL,
      total INTEGER NOT NULL,
      passed INTEGER NOT NULL DEFAULT 0,
      per_skill_json TEXT NOT NULL DEFAULT '{}',
      taken_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_unit_exams_user_language
    ON unit_exams(user_id, language, taken_at);
  `);
}

async function getPathUnits(userId: number, language: string) {
  const rows = await db.prepare(`
    SELECT level, category, lessons_done, tested_out, updated_at
    FROM path_units
    WHERE user_id = ? AND language = ?
  `).all(userId, language);
  return rows.map((row: any) => ({
    level: row.level,
    category: row.category,
    lessonsDone: Number(row.lessons_done) || 0,
    testedOut: Boolean(row.tested_out),
    updatedAt: row.updated_at ? String(row.updated_at) : null
  }));
}

async function recordUnitExam({ userId, language, level, category, correct, total, passed, perSkill }: {
  userId: number;
  language: string;
  level: string;
  category: string;
  correct: number;
  total: number;
  passed: boolean;
  perSkill: Record<string, { correct: number; total: number }>;
}) {
  await db.prepare(`
    INSERT INTO unit_exams (user_id, language, level, category, correct, total, passed, per_skill_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(userId, language, level, category, correct, total, passed ? 1 : 0, JSON.stringify(perSkill));
}

// Every unit exam a learner has taken in a language, newest first.
async function getUnitExams(userId: number, language: string) {
  const rows = await db.prepare(`
    SELECT level, category, correct, total, passed, per_skill_json, taken_at
    FROM unit_exams
    WHERE user_id = ? AND language = ?
    ORDER BY taken_at DESC, id DESC
  `).all(userId, language);
  return rows.map((row: any) => {
    let perSkill: Record<string, { correct: number; total: number }>;
    try {
      perSkill = JSON.parse(row.per_skill_json || "{}");
    } catch (_error) {
      perSkill = {};
    }
    return {
      level: String(row.level),
      category: String(row.category),
      correct: Number(row.correct) || 0,
      total: Number(row.total) || 0,
      passed: Number(row.passed) === 1,
      perSkill,
      takenAt: String(row.taken_at)
    };
  });
}

async function recordPathLesson(
  userId: number,
  language: string,
  level: string,
  category: string,
  lessonCount: number
) {
  await db.prepare(`
    INSERT INTO path_units (user_id, language, level, category, lessons_done, tested_out, updated_at)
    VALUES (?, ?, ?, ?, 1, 0, CURRENT_TIMESTAMP)
    ON CONFLICT(user_id, language, level, category) DO UPDATE SET
      lessons_done = CASE
        WHEN path_units.lessons_done + 1 > ? THEN ?
        ELSE path_units.lessons_done + 1
      END,
      updated_at = CURRENT_TIMESTAMP
  `).run(userId, language, level, category, lessonCount, lessonCount);
}

async function markPathUnitsTestedOut(
  userId: number,
  language: string,
  level: string,
  categories: string[],
  lessonCount: number
) {
  for (const category of categories) {
    await db.prepare(`
      INSERT INTO path_units (user_id, language, level, category, lessons_done, tested_out, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id, language, level, category) DO UPDATE SET
        lessons_done = excluded.lessons_done,
        tested_out = 1,
        updated_at = CURRENT_TIMESTAMP
    `).run(userId, language, level, category, lessonCount);
  }
}

async function getPathState(userId: number, language: string) {
  const row = await db.prepare(`
    SELECT start_level, placement_done
    FROM path_state
    WHERE user_id = ? AND language = ?
  `).get(userId, language);
  if (!row) return null;
  return { startLevel: String(row.start_level), placementDone: Boolean(row.placement_done) };
}

async function savePathState(userId: number, language: string, startLevel: string) {
  await db.prepare(`
    INSERT INTO path_state (user_id, language, start_level, placement_done, updated_at)
    VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP)
    ON CONFLICT(user_id, language) DO UPDATE SET
      start_level = excluded.start_level,
      placement_done = 1,
      updated_at = CURRENT_TIMESTAMP
  `).run(userId, language, startLevel);
}

async function setSelfRatedLevel(userId: number, level: string) {
  await db.prepare("UPDATE settings SET self_rated_level = ? WHERE user_id = ?").run(level, userId);
}

async function createPathSession({ sessionId, userId, kind, level, details = {} }) {
  // Path sessions live as long as their active session (two days); older rows are dead weight.
  const cutoff = toIsoDate(new Date(Date.now() - 1000 * 60 * 60 * 24 * 3));
  await db.prepare("DELETE FROM path_sessions WHERE user_id = ? AND created_at < ?").run(userId, cutoff);
  await db.prepare(`
    INSERT INTO path_sessions (session_id, user_id, kind, level, details_json)
    VALUES (?, ?, ?, ?, ?)
  `).run(sessionId, userId, kind, level, JSON.stringify(details));
}

async function getPathSession(sessionId: string, userId: number) {
  const row = await db.prepare(`
    SELECT session_id, kind, level, details_json
    FROM path_sessions
    WHERE session_id = ? AND user_id = ?
  `).get(sessionId, userId);
  if (!row) return null;
  let details: any;
  try {
    details = JSON.parse(row.details_json || "{}");
  } catch (_error) {
    details = {};
  }
  return { sessionId: row.session_id, kind: String(row.kind), level: String(row.level), details };
}

// Schema creation and migrations.
//
// These used to run as import side effects. With an async driver they need an
// explicit awaited bootstrap, which index.ts calls once before the server starts
// serving. Idempotent: concurrent or repeated calls share the single run.
let schemaReady: Promise<void> | null = null;

// Bump this whenever a migration step below changes (a new/altered column, a new table, a
// new index). It gates the structural verification chain in runSchemaSetup: cold starts
// after this version was already recorded skip straight past ~20 idempotent existence
// checks (each a full round trip to a serverless Postgres endpoint -- seconds on a cold
// connection) instead of re-confirming a schema that hasn't changed since the last deploy.
// Forgetting to bump this after a real schema change means that change silently never runs
// against an already-deployed database.
const SCHEMA_VERSION = 8;

async function isSchemaCurrent(): Promise<boolean> {
  if (!(await db.tableExists("schema_meta"))) return false;
  const row = await db.prepare(
    "SELECT value FROM schema_meta WHERE key = 'schema_version'"
  ).get();
  return Boolean(row) && Number(row.value) === SCHEMA_VERSION;
}

async function markSchemaCurrent(): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);
  await db.prepare(`
    INSERT INTO schema_meta (key, value) VALUES ('schema_version', ?)
    ON CONFLICT (key) DO UPDATE SET value = excluded.value
  `).run(String(SCHEMA_VERSION));
}

async function runSchemaSetup(): Promise<void> {
  if (await isSchemaCurrent()) {
    // Structure is already verified as of this version -- only the per-boot data work
    // (backfill/decay/legacy-import, not schema structure) still needs to run.
    await seedDefaultUser();
    await maybeMigrateLegacyJson();
    return;
  }

  // Sequential, not Promise.all: a serverless Postgres pool pays real connection-setup cost
  // (hundreds of ms) for each *new* concurrent connection it has to open, but only ~tens of
  // ms to reuse an already-open one, so running these one after another on one connection
  // beats opening more connections to run them at once. This path only runs once per schema
  // version anyway (see isSchemaCurrent above), so it is not on the hot cold-start path.
  await migrateLegacySingleUserSchema();
  await createUsersTable();
  await ensureUsersColumns();
  await createCoreTables();
  await createIndexes();
  await ensureSettingsColumns();
  await ensureCommunityExercisesColumns();
  await ensureItemProgressColumns();
  await ensureLanguageProgressColumns();
  await ensureStoryCompletionsColumns();
  await createWordTranslationsTable();
  await createWordTranslationMissesTable();
  await createSubscriptionTables();
  await createPathTables();
  await createContentReportsTable();
  await createAdminTables();
  await markSchemaCurrent();
  await seedDefaultUser();
  await maybeMigrateLegacyJson();
}

function initSchema(): Promise<void> {
  if (!schemaReady) schemaReady = runSchemaSetup();
  return schemaReady;
}

async function closeDatabase() {
  try {
    await db.close();
  } catch (_error) {
    // Already closed or never opened — nothing to do.
  }
  // Drop the driver and the schema-bootstrap latch so a later initSchema() in the
  // same process (tests, scripts) opens a fresh connection.
  resetDriver();
  schemaReady = null;
}

module.exports = {
  initSchema,
  closeDatabase,
  getUserByEmail,
  getUserById,
  createUser,
  deleteUserById,
  createEmailVerification,
  replaceEmailVerification,
  consumeEmailVerificationToken,
  markUserEmailVerified,
  syncLearnerNameFromProfile,
  replacePasswordResetToken,
  consumePasswordResetToken,
  updateUserPassword,
  getSettings,
  saveSettings,
  getCategoryMastery,
  getCategoryProgress,
  getRecentCategoryAccuracy,
  createActiveSession,
  getActiveSession,
  markActiveSessionCompleted,
  pruneExpiredActiveSessions,
  upsertItemProgressAttempt,
  recordAttemptHistory,
  recordExerciseUsage,
  getItemSelectionHints,
  getMistakeReviewSelection,
  getCategoryRecommendations,
  createCommunityExercise,
  listCommunityExercises,
  updateCommunityExerciseModerationStatus,
  getPendingCommunityExerciseCount,
  getApprovedCommunityExercises,
  recordLoginPageVisit,
  getVisitorStats,
  addBookmark,
  removeBookmark,
  getBookmarks,
  isBookmarked,
  getKnownFlashcardItems,
  getKnownNotDueItemIds,
  getItemProgressForLanguage,
  getRecentAttempts,
  recordUnitExam,
  getUnitExams,
  getSpeedMatchHighscore,
  updateSpeedMatchHighscore,
  saveReviewWord,
  removeReviewWord,
  getSavedReviewWords,
  getSavedWordPoolItems,
  markStoryComplete,
  getCompletedStoryIds,
  upsertStoryProgress,
  getStoryProgress,
  awardStoryXp,
  getReadingStats,
  getTodayXp,
  getProgress,
  getProgressOverview,
  getStats,
  recordSession,
  recordPracticeXp,
  checkAndGrantAchievements,
  grantAchievement,
  getUserAchievements,
  getAchievementCatalog,
  runInTransaction,
  addDailyXp,
  toIsoDate,
  toIsoDateTime,
  getContentFingerprints,
  upsertContentFingerprint,
  upsertContentFingerprints,
  resetCategoryProgress,
  createWordTranslationsTable,
  createWordTranslationMissesTable,
  WORD_MISS_TTL_MS,
  recordWordTranslationMisses,
  getRecentWordTranslationMisses,
  getCachedWordTranslations,
  listCachedWords,
  upsertWordTranslation,
  upsertWordTranslations,
  clearContentWordTranslations,
  clearWordTranslations,
  getWordTranslationCounts,
  upsertSubscription,
  deleteSubscription,
  getActiveSubscription,
  recordBillingEvent,
  forgetBillingEvent,
  grantPremium,
  revokePremiumGrant,
  getActivePremiumGrant,
  recordLogin,
  recordUserActivity,
  listUsersForAdmin,
  getUserGrowthStats,
  getPathUnits,
  recordPathLesson,
  markPathUnitsTestedOut,
  getPathState,
  savePathState,
  setSelfRatedLevel,
  createPathSession,
  reportContent,
  setContentReportStatus,
  countOpenContentReports,
  listContentReports,
  getPathSession
};
