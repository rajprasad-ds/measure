import { describe, expect, it } from "vitest";
import {
  FALLBACK_QUESTION_TIME_MS,
  generateRevisionPlan,
  getQuestionEstimateMinutes,
  type RevisionCandidate,
} from "./planner";

function candidates(
  prefix: string,
  count: number,
  estimatedMinutes = 2,
): RevisionCandidate[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index + 1}`,
    priority: count - index,
    estimatedMinutes,
    explanation: `Priority ${count - index}`,
  }));
}

describe("revision plan generation", () => {
  it("caps requested time and allocates 60/40 into separate sessions", () => {
    const plan = generateRevisionPlan({
      requestedMinutes: 60,
      remainingStudyMinutes: 50,
      questions: candidates("q", 30),
      facts: candidates("f", 30),
      idFactory: (() => {
        let next = 0;
        return () => `session-${++next}`;
      })(),
    });

    expect(plan).toMatchObject({
      requestedMinutes: 60,
      plannedMinutes: 50,
      questionMinutes: 30,
      factMinutes: 20,
    });
    expect(plan.sessions.map((session) => session.kind)).toEqual([
      "question_revision",
      "fact_revision",
    ]);
    expect(plan.sessions.map((session) => session.plannedDurationMinutes)).toEqual([
      30,
      20,
    ]);
  });

  it("transfers unused category time to the other queue without repeating cards", () => {
    const plan = generateRevisionPlan({
      requestedMinutes: 50,
      remainingStudyMinutes: 50,
      questions: [],
      facts: candidates("f", 30),
      idFactory: (() => {
        let next = 0;
        return () => `session-${++next}`;
      })(),
    });
    const selectedFactIds = plan.sessions.flatMap((session) => session.factIds);

    expect(plan.questionMinutes).toBe(0);
    expect(plan.factMinutes).toBe(50);
    expect(plan.sessions.map((session) => session.plannedDurationMinutes)).toEqual([
      30,
      20,
    ]);
    expect(new Set(selectedFactIds).size).toBe(selectedFactIds.length);
  });

  it("selects highest-priority cards first and keeps every block at or below 30 minutes", () => {
    const plan = generateRevisionPlan({
      requestedMinutes: 80,
      remainingStudyMinutes: 80,
      questions: candidates("q", 50),
      facts: [],
      idFactory: (() => {
        let next = 0;
        return () => `session-${++next}`;
      })(),
    });
    const questionIds = plan.sessions.flatMap((session) => session.questionIds);

    expect(questionIds.slice(0, 3)).toEqual(["q-1", "q-2", "q-3"]);
    expect(plan.sessions.every((session) => session.plannedDurationMinutes <= 30)).toBe(true);
    expect(new Set(questionIds).size).toBe(questionIds.length);
    expect(plan.sessions.every((session) => session.factIds.length === 0)).toBe(true);
  });

  it("does not select a duplicate card twice in one generated plan", () => {
    const duplicate = candidates("q", 1)[0];
    const plan = generateRevisionPlan({
      requestedMinutes: 30,
      remainingStudyMinutes: 30,
      questions: [duplicate, { ...duplicate, priority: duplicate.priority + 1 }],
      facts: [],
      idFactory: () => "session",
    });
    expect(plan.sessions.flatMap((session) => session.questionIds)).toEqual([
      duplicate.id,
    ]);
  });

  it("returns no sessions when no scheduled time remains", () => {
    expect(
      generateRevisionPlan({
        requestedMinutes: 30,
        remainingStudyMinutes: 0,
        questions: candidates("q", 3),
        facts: candidates("f", 3),
      }),
    ).toMatchObject({
      plannedMinutes: 0,
      questionMinutes: 0,
      factMinutes: 0,
      sessions: [],
    });
  });

  it("uses the prescribed question-time fallback", () => {
    expect(getQuestionEstimateMinutes(null)).toBe(2);
    expect(getQuestionEstimateMinutes(0)).toBe(2);
    expect(getQuestionEstimateMinutes(90_000)).toBe(1.5);
    expect(FALLBACK_QUESTION_TIME_MS).toBe(120_000);
  });
});
