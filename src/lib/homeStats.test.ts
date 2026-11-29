import { describe, expect, it } from "vitest";
import type { SessionRecord } from "../database";
import {
  getRecentAccuracy,
  getRecentAvgTimePerQuestion,
} from "./homeStats";
import {
  getSyllabusCoverage,
  getSubjectTargets,
  getStreak,
  type SubjectTarget,
} from "./homeStats";

const now = new Date(2026, 10, 25, 12, 0, 0).getTime();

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

function endedAtDaysAgo(daysAgo: number): string {
  return new Date(now - daysAgo * 24 * 60 * 60 * 1000).toISOString();
}

describe("getRecentAccuracy", () => {
  it("decay-weighted: today 10q/8r, 6 days ago 40q/20r -> 65%", () => {
    const sessions = [
      session({
        id: "s-today",
        rightCount: 8,
        wrongCount: 2,
        couldntSolveCount: 0,
        timedQuestionCount: 10,
        activeTimeMs: 1200_000,
        endedAt: endedAtDaysAgo(0),
      }),
      session({
        id: "s-6days",
        rightCount: 20,
        wrongCount: 10,
        couldntSolveCount: 10,
        timedQuestionCount: 40,
        activeTimeMs: 7200_000,
        endedAt: endedAtDaysAgo(6),
      }),
    ];
    const result = getRecentAccuracy(sessions, now);
    expect(result.value).toBeCloseTo(65, 0.1);
    expect(result.totalAttempts).toBe(50);
  });

  it("single session equals plain accuracy", () => {
    const sessions = [
      session({
        id: "s-single",
        rightCount: 7,
        wrongCount: 2,
        couldntSolveCount: 1,
        timedQuestionCount: 10,
        activeTimeMs: 600_000,
        endedAt: endedAtDaysAgo(0),
      }),
    ];
    const result = getRecentAccuracy(sessions, now);
    expect(result.value).toBeCloseTo(70, 0.1);
  });

  it("no sessions in window returns null", () => {
    const sessions = [
      session({
        id: "s-old",
        rightCount: 10,
        wrongCount: 0,
        couldntSolveCount: 0,
        timedQuestionCount: 10,
        activeTimeMs: 600_000,
        endedAt: endedAtDaysAgo(8),
      }),
    ];
    const result = getRecentAccuracy(sessions, now);
    expect(result.value).toBeNull();
    expect(result.totalAttempts).toBe(0);
  });
});

describe("getSyllabusCoverage", () => {
  const chapters = [
    { id: "maths-c01", name: "Calculus" },
    { id: "maths-c02", name: "Algebra" },
    { id: "physics-c01", name: "Mechanics" },
  ];

  it("chapter with 90+ right+wrong attempts is touched", () => {
    const sessions = [
      session({
        id: "s1",
        chapterId: "maths-c01",
        rightCount: 50,
        wrongCount: 40,
        couldntSolveCount: 0,
        timedQuestionCount: 90,
        activeTimeMs: 5400_000,
        endedAt: endedAtDaysAgo(0),
      }),
      session({
        id: "s2",
        chapterId: "maths-c02",
        rightCount: 30,
        wrongCount: 20,
        couldntSolveCount: 0,
        timedQuestionCount: 50,
        activeTimeMs: 3000_000,
        endedAt: endedAtDaysAgo(0),
      }),
    ];
    const result = getSyllabusCoverage(sessions, chapters as any, {});
    expect(result.touched).toBe(1);
    expect(result.total).toBe(3);
    expect(result.percentage).toBeCloseTo(33.33, 0.1);
  });

  it("couldntSolve does not count toward attempts", () => {
    const sessions = [
      session({
        id: "s1",
        chapterId: "maths-c01",
        rightCount: 0,
        wrongCount: 0,
        couldntSolveCount: 100,
        timedQuestionCount: 100,
        activeTimeMs: 6000_000,
        endedAt: endedAtDaysAgo(0),
      }),
    ];
    const result = getSyllabusCoverage(sessions, chapters as any, {});
    expect(result.touched).toBe(0);
  });
});

describe("getSubjectTargets", () => {
  const subjectMap = { maths: "Maths", physics: "Physics", chemistry: "Chemistry" };

  it("target = yesterday's count per subject", () => {
    const sessions = [
      session({
        id: "s-yesterday-maths",
        subjectId: "maths",
        subject: "Maths",
        rightCount: 20,
        wrongCount: 10,
        couldntSolveCount: 0,
        timedQuestionCount: 30,
        activeTimeMs: 1800_000,
        endedAt: endedAtDaysAgo(1),
      }),
      session({
        id: "s-today-maths",
        subjectId: "maths",
        subject: "Maths",
        rightCount: 15,
        wrongCount: 5,
        couldntSolveCount: 0,
        timedQuestionCount: 20,
        activeTimeMs: 1200_000,
        endedAt: endedAtDaysAgo(0),
      }),
    ];
    const targets = getSubjectTargets(sessions, now, subjectMap);
    const maths = targets.find((t) => t.subjectId === "maths");
    expect(maths?.yesterdayCount).toBe(30);
    expect(maths?.todayCount).toBe(20);
    expect(maths?.target).toBe(30);
    expect(maths?.met).toBe(false);
  });

  it("yesterday zero means any practice today meets target", () => {
    const sessions = [
      session({
        id: "s-today-physics",
        subjectId: "physics",
        subject: "Physics",
        rightCount: 5,
        wrongCount: 0,
        couldntSolveCount: 0,
        timedQuestionCount: 5,
        activeTimeMs: 300_000,
        endedAt: endedAtDaysAgo(0),
      }),
    ];
    const targets = getSubjectTargets(sessions, now, subjectMap);
    const physics = targets.find((t) => t.subjectId === "physics");
    expect(physics?.yesterdayCount).toBe(0);
    expect(physics?.todayCount).toBe(5);
    expect(physics?.met).toBe(true);
  });

  it("subjects with no history have no target", () => {
    const sessions: SessionRecord[] = [];
    const targets = getSubjectTargets(sessions, now, subjectMap);
    const chem = targets.find((t) => t.subjectId === "chemistry");
    expect(chem?.hasHistory).toBe(false);
    expect(chem?.met).toBe(true);
  });
});

describe("getStreak", () => {
  it("paused on day off", () => {
    const targets: SubjectTarget[] = [
      { subjectId: "maths", subjectName: "Maths", yesterdayCount: 10, todayCount: 0, target: 10, met: false, hasHistory: true },
    ];
    const dayOffs = new Set(["2026-11-25"]);
    const result = getStreak(targets, dayOffs, now);
    expect(result.paused).toBe(true);
  });

  it("met today gives streak 1", () => {
    const targets: SubjectTarget[] = [
      { subjectId: "maths", subjectName: "Maths", yesterdayCount: 10, todayCount: 10, target: 10, met: true, hasHistory: true },
    ];
    const dayOffs = new Set<string>();
    const result = getStreak(targets, dayOffs, now);
    expect(result.paused).toBe(false);
    expect(result.metToday).toBe(true);
    expect(result.count).toBe(1);
  });
});

describe("getRecentAccuracy edge cases", () => {
  it("session with zero attempts is ignored", () => {
    const sessions = [
      session({
        id: "s-zero",
        rightCount: 0,
        wrongCount: 0,
        couldntSolveCount: 0,
        timedQuestionCount: 0,
        activeTimeMs: 0,
        endedAt: endedAtDaysAgo(0),
      }),
      session({
        id: "s-valid",
        rightCount: 5,
        wrongCount: 5,
        couldntSolveCount: 0,
        timedQuestionCount: 10,
        activeTimeMs: 600_000,
        endedAt: endedAtDaysAgo(1),
      }),
    ];
    const result = getRecentAccuracy(sessions, now);
    expect(result.value).toBeCloseTo(50, 0.1);
    expect(result.totalAttempts).toBe(10);
  });

  it("low data flag when attempts below 15", () => {
    const sessions = [
      session({
        id: "s-low",
        rightCount: 5,
        wrongCount: 5,
        couldntSolveCount: 0,
        timedQuestionCount: 10,
        activeTimeMs: 600_000,
        endedAt: endedAtDaysAgo(0),
      }),
    ];
    const result = getRecentAccuracy(sessions, now);
    expect(result.value).toBeCloseTo(50, 0.1);
    expect(result.lowData).toBe(true);
    expect(result.totalAttempts).toBe(10);
  });
});

describe("getRecentAvgTimePerQuestion", () => {
  it("decay-weighted: today 10q/1200s, 6 days ago 40q/7200s -> 150s", () => {
    const sessions = [
      session({
        id: "s-today",
        rightCount: 8,
        wrongCount: 2,
        couldntSolveCount: 0,
        timedQuestionCount: 10,
        activeTimeMs: 1200_000,
        endedAt: endedAtDaysAgo(0),
      }),
      session({
        id: "s-6days",
        rightCount: 20,
        wrongCount: 10,
        couldntSolveCount: 10,
        timedQuestionCount: 40,
        activeTimeMs: 7200_000,
        endedAt: endedAtDaysAgo(6),
      }),
    ];
    const result = getRecentAvgTimePerQuestion(sessions, now);
    expect(result.value).toBeCloseTo(150, 0.1);
    expect(result.totalTimedQuestions).toBe(50);
  });

  it("no timed questions returns null", () => {
    const sessions = [
      session({
        id: "s-none",
        rightCount: 0,
        wrongCount: 0,
        couldntSolveCount: 0,
        timedQuestionCount: 0,
        activeTimeMs: 0,
        endedAt: endedAtDaysAgo(0),
      }),
    ];
    const result = getRecentAvgTimePerQuestion(sessions, now);
    expect(result.value).toBeNull();
  });
});