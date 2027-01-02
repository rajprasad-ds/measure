import { describe, expect, it } from "vitest";
import type { AttemptRecord, SessionRecord } from "../database";
import {
  getRecentAccuracy,
  getRecentAvgTimePerQuestion,
  getPracticeActivity,
  getStreak,
  getSubjectTargets,
  getSyllabusCoverage,
} from "./homeStats";

const now = new Date(2026, 10, 25, 12, 0, 0).getTime();
const subjectMap = { maths: "Maths", physics: "Physics", chemistry: "Chemistry" };

function session(overrides: Partial<SessionRecord>): SessionRecord {
  return {
    id: "s1",
    ownerUserId: "u1",
    syncStatus: "synced",
    sessionKind: "practice",
    subject: "Maths",
    subjectId: "maths",
    chapter: "Calculus",
    chapterId: "maths-c01",
    syllabusExam: undefined,
    startedAt: new Date(now - 3600_000).toISOString(),
    endedAt: new Date(now).toISOString(),
    feedbackSubmittedAt: undefined,
    plannedDurationMinutes: 60,
    status: "completed",
    rightCount: 0,
    wrongCount: 0,
    couldntSolveCount: 0,
    timedQuestionCount: 0,
    activeTimeMs: 0,
    avgTimePerQuestionMs: null,
    weakTopics: [],
    ...overrides,
  };
}

function attempt(
  id: string,
  sessionId: string,
  subjectId: string | undefined,
  chapterId: string | undefined,
  result: AttemptRecord["result"],
): AttemptRecord {
  return {
    id,
    sessionId,
    subjectId,
    chapterId,
    syncStatus: "synced",
    timeMs: 30_000,
    result,
    topicIds: [],
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
  };
}

function atDaysAgo(daysAgo: number): string {
  return new Date(now - daysAgo * 24 * 60 * 60 * 1000).toISOString();
}

function onLocalDay(dayOffset: number, hour = 12): string {
  const date = new Date(now);
  date.setDate(date.getDate() + dayOffset);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
}

describe("getRecentAccuracy", () => {
  it("uses the specified 3-day half-life weighting", () => {
    const sessions = [
      session({ id: "today", rightCount: 8, wrongCount: 2, couldntSolveCount: 0, endedAt: atDaysAgo(0) }),
      session({ id: "six-days", rightCount: 20, wrongCount: 10, couldntSolveCount: 10, endedAt: atDaysAgo(6) }),
    ];
    const result = getRecentAccuracy(sessions, now);
    expect(result.value).toBeCloseTo(65, 5);
    expect(result.totalAttempts).toBe(50);
  });

  it("counts couldn't-solve as an attempt, but not as correct", () => {
    const result = getRecentAccuracy([
      session({ rightCount: 7, wrongCount: 2, couldntSolveCount: 1 }),
    ], now);
    expect(result.value).toBe(70);
  });

  it("includes question revision, excludes fact revision, future and old sessions", () => {
    const result = getRecentAccuracy([
      session({ id: "question-revision", sessionKind: "question_revision", rightCount: 10 }),
      session({ id: "fact-revision", sessionKind: "fact_revision", rightCount: 10 }),
      session({ id: "future", rightCount: 10, endedAt: atDaysAgo(-1) }),
      session({ id: "old", rightCount: 10, endedAt: atDaysAgo(8) }),
    ], now);
    expect(result.value).toBe(100);
    expect(result.totalAttempts).toBe(10);
  });

  it("returns null for zero attempts and flags fewer than 15 attempts", () => {
    const empty = getRecentAccuracy([session({})], now);
    expect(empty.value).toBeNull();
    const low = getRecentAccuracy([
      session({ rightCount: 5, wrongCount: 5, couldntSolveCount: 0 }),
    ], now);
    expect(low.value).toBe(50);
    expect(low.lowData).toBe(true);
    expect(low.totalAttempts).toBe(10);
  });
});

describe("getRecentAvgTimePerQuestion", () => {
  it("decay-weights per-session average times", () => {
    const result = getRecentAvgTimePerQuestion([
      session({ timedQuestionCount: 10, activeTimeMs: 1_200_000, endedAt: atDaysAgo(0) }),
      session({ timedQuestionCount: 40, activeTimeMs: 7_200_000, endedAt: atDaysAgo(6) }),
    ], now);
    expect(result.value).toBeCloseTo(150, 5);
    expect(result.totalTimedQuestions).toBe(50);
  });

  it("caps each session's average at 600 seconds", () => {
    const result = getRecentAvgTimePerQuestion([
      session({ timedQuestionCount: 2, activeTimeMs: 2_400_000 }),
    ], now);
    expect(result.value).toBe(600);
  });

  it("ignores zero-timed-question sessions and counts only question revisions", () => {
    const result = getRecentAvgTimePerQuestion([
      session({ id: "zero", timedQuestionCount: 0, activeTimeMs: 999_000 }),
      session({ id: "question-revision", sessionKind: "question_revision", timedQuestionCount: 5, activeTimeMs: 500_000 }),
      session({ id: "fact-revision", sessionKind: "fact_revision", timedQuestionCount: 5, activeTimeMs: 500_000 }),
    ], now);
    expect(result.value).toBe(100);
    expect(result.totalTimedQuestions).toBe(5);
  });
});

describe("getSyllabusCoverage", () => {
  const chapters = [
    { id: "maths-c01", name: "Calculus" },
    { id: "maths-c02", name: "Algebra" },
    { id: "physics-c01", name: "Mechanics" },
  ];

  it("uses right + wrong across all sessions and the per-chapter threshold", () => {
    const result = getSyllabusCoverage([
      session({ chapterId: "maths-c01", rightCount: 50, wrongCount: 40 }),
      session({ id: "revision", sessionKind: "question_revision", chapterId: "maths-c02", rightCount: 20, wrongCount: 30 }),
    ], chapters as any, { "maths-c02": 50 });
    expect(result.touched).toBe(2);
    expect(result.total).toBe(3);
    expect(result.percentage).toBeCloseTo(66.6667, 3);
  });

  it("excludes couldn't-solve attempts and defaults threshold to 90", () => {
    const result = getSyllabusCoverage([
      session({ rightCount: 0, wrongCount: 0, couldntSolveCount: 100 }),
    ], chapters as any, {});
    expect(result.touched).toBe(0);
  });

  it("returns zero coverage for an empty syllabus", () => {
    expect(getSyllabusCoverage([], [], {})).toEqual({ percentage: 0, touched: 0, total: 0 });
  });

  it("counts chapter coverage from per-attempt attribution in a multi-chapter session", () => {
    const multiChapterSession = session({
      id: "multi",
      subjectId: undefined,
      subjectIds: ["maths", "physics"],
      chapterId: undefined,
      selectedChapters: [
        { subjectId: "maths", chapterId: "maths-c01" },
        { subjectId: "physics", chapterId: "physics-c01" },
      ],
      rightCount: 2,
      wrongCount: 1,
      timedQuestionCount: 4,
    });
    const result = getSyllabusCoverage(
      [multiChapterSession],
      [
        { id: "maths-c01", subjectId: "maths", name: "Calculus" },
        { id: "maths-c02", subjectId: "maths", name: "Algebra" },
        { id: "physics-c01", subjectId: "physics", name: "Mechanics" },
      ] as any,
      { "maths-c01": 2, "physics-c01": 1 },
      [
        attempt("a1", "multi", "maths", "maths-c01", "right"),
        attempt("a2", "multi", "maths", "maths-c01", "wrong"),
        attempt("a3", "multi", "physics", "physics-c01", "wrong"),
        attempt("a4", "multi", undefined, undefined, "wrong_question"),
      ],
    );
    expect(result.touched).toBe(2);
  });

  it("does not guess a chapter from multi-chapter session totals when attempts are unavailable", () => {
    const result = getSyllabusCoverage([
      session({
        subjectId: undefined,
        subjectIds: ["maths", "physics"],
        chapterId: undefined,
        selectedChapters: [
          { subjectId: "maths", chapterId: "maths-c01" },
          { subjectId: "physics", chapterId: "physics-c01" },
        ],
        rightCount: 90,
      }),
    ], [
      { id: "maths-c01", subjectId: "maths", name: "Calculus" },
      { id: "physics-c01", subjectId: "physics", name: "Mechanics" },
    ] as any, {});
    expect(result.touched).toBe(0);
  });
});

describe("getSubjectTargets", () => {
  it("compares today with the previous working day, skipping day-offs", () => {
    // Nov 24 is the previous working day; Nov 23 is marked as a day off.
    const dayOffs = new Set(["2026-11-23"]);
    const sessions = [
      session({ endedAt: onLocalDay(-1), timedQuestionCount: 8 }),
      session({ endedAt: onLocalDay(0), timedQuestionCount: 5 }),
    ];
    const target = getSubjectTargets(sessions, now, subjectMap, dayOffs)
      .find((item) => item.subjectId === "maths");
    expect(target?.yesterdayCount).toBe(8);
    expect(target?.target).toBe(8);
    expect(target?.todayCount).toBe(5);
    expect(target?.met).toBe(false);
  });

  it("requires at least one question when the previous working day had zero", () => {
    const result = getSubjectTargets([
      session({ endedAt: onLocalDay(-2), timedQuestionCount: 5 }),
      session({ endedAt: onLocalDay(-1), timedQuestionCount: 0 }),
      session({ endedAt: onLocalDay(0), timedQuestionCount: 0 }),
    ], now, subjectMap);
    expect(result.find((item) => item.subjectId === "maths")?.met).toBe(false);
  });

  it("does not let revision sessions create subject targets", () => {
    const result = getSubjectTargets([
      session({ sessionKind: "question_revision", timedQuestionCount: 12 }),
    ], now, subjectMap);
    expect(result.find((item) => item.subjectId === "maths")?.hasHistory).toBe(false);
  });

  it("splits multi-subject daily targets by each attempt's subject", () => {
    const result = getSubjectTargets(
      [
        session({
          id: "multi",
          subjectId: undefined,
          subjectIds: ["maths", "physics"],
          chapterId: undefined,
          selectedChapters: [
            { subjectId: "maths", chapterId: "maths-c01" },
            { subjectId: "physics", chapterId: "physics-c01" },
          ],
          timedQuestionCount: 3,
          endedAt: onLocalDay(0),
        }),
      ],
      now,
      subjectMap,
      new Set<string>(),
      [
        attempt("a1", "multi", "maths", "maths-c01", "right"),
        attempt("a2", "multi", "maths", "maths-c01", "wrong"),
        attempt("a3", "multi", "physics", "physics-c01", "couldnt_solve"),
        attempt("a4", "multi", undefined, undefined, "wrong_question"),
      ],
    );
    expect(result.find((item) => item.subjectId === "maths")?.todayCount).toBe(2);
    expect(result.find((item) => item.subjectId === "physics")?.todayCount).toBe(1);
  });
});

describe("getStreak", () => {
  it("counts consecutive successful working days", () => {
    const sessions = [
      session({ endedAt: onLocalDay(-2), timedQuestionCount: 4 }),
      session({ endedAt: onLocalDay(-1), timedQuestionCount: 4 }),
      session({ endedAt: onLocalDay(0), timedQuestionCount: 5 }),
    ];
    const result = getStreak(sessions, subjectMap, new Set<string>(), now);
    expect(result.count).toBe(3);
    expect(result.metToday).toBe(true);
  });

  it("skips day-offs without breaking the streak", () => {
    const dayOffs = new Set(["2026-11-24"]);
    const sessions = [
      session({ endedAt: onLocalDay(-2), timedQuestionCount: 4 }),
      session({ endedAt: onLocalDay(0), timedQuestionCount: 4 }),
    ];
    const result = getStreak(sessions, subjectMap, dayOffs, now);
    expect(result.count).toBe(2);
    expect(result.metToday).toBe(true);
  });

  it("reports paused on a day off and retains the previous working-day streak", () => {
    const dayOffs = new Set(["2026-11-25"]);
    const sessions = [
      session({ endedAt: onLocalDay(-2), timedQuestionCount: 4 }),
      session({ endedAt: onLocalDay(-1), timedQuestionCount: 4 }),
    ];
    const result = getStreak(sessions, subjectMap, dayOffs, now);
    expect(result.paused).toBe(true);
    expect(result.count).toBe(2);
    expect(result.metToday).toBe(false);
  });

  it("does not let subjects with no history block the streak", () => {
    const sessions = [
      session({ subjectId: "maths", endedAt: onLocalDay(-1), timedQuestionCount: 3 }),
      session({ subjectId: "maths", endedAt: onLocalDay(0), timedQuestionCount: 3 }),
    ];
    const result = getStreak(sessions, subjectMap, new Set<string>(), now);
    expect(result.count).toBe(2);
  });

  it("returns no streak when the current working day misses a target", () => {
    const result = getStreak([
      session({ endedAt: onLocalDay(-1), timedQuestionCount: 10 }),
      session({ endedAt: onLocalDay(0), timedQuestionCount: 5 }),
    ], subjectMap, new Set<string>(), now);
    expect(result.count).toBe(0);
    expect(result.metToday).toBe(false);
  });
});

describe("getPracticeActivity", () => {
  it("counts valid practice and question-revision attempts, but not fact revisions", () => {
    const result = getPracticeActivity(
      [
        session({ id: "today", timedQuestionCount: 20, endedAt: onLocalDay(0) }),
        session({
          id: "revision",
          sessionKind: "question_revision",
          timedQuestionCount: 3,
          endedAt: onLocalDay(-1),
        }),
        session({
          id: "facts",
          sessionKind: "fact_revision",
          timedQuestionCount: 10,
          endedAt: onLocalDay(0),
        }),
        session({ id: "old", timedQuestionCount: 10, endedAt: onLocalDay(-366) }),
        session({ id: "future", timedQuestionCount: 10, endedAt: onLocalDay(1) }),
      ],
      [
        attempt("valid", "today", "maths", "maths-c01", "right"),
        attempt("invalid", "today", "maths", "maths-c01", "wrong_question"),
      ],
      now,
    );

    expect(result.totalQuestions).toBe(4);
    expect(result.days).toHaveLength(148);
    expect(result.activeDays).toBe(2);
    expect(result.currentStreak).toBe(2);
    expect(result.longestStreak).toBe(2);
    expect(result.days.at(-1)?.questionCount).toBe(1);
  });

  it("uses the last completed day for the current run when today is still quiet", () => {
    const result = getPracticeActivity([
      session({ endedAt: onLocalDay(-1), timedQuestionCount: 2 }),
      session({ endedAt: onLocalDay(-3), timedQuestionCount: 5 }),
    ], [], now);

    expect(result.currentStreak).toBe(1);
    expect(result.longestStreak).toBe(1);
  });
});
