import { describe, expect, it } from "vitest";
import type {
  FactCard,
  FactReviewRecord,
  QuestionCard,
} from "../cards/types";
import type { AttemptRecord } from "../../database";
import type { QuestionReviewRecord } from "./types";
import {
  getFactRevisionIntervalAfter,
  getFactRevisionPriority,
  getQuestionRevisionIntervalAfter,
  getQuestionRevisionPriority,
} from "./priority";

const now = Date.parse("2026-12-12T00:00:00.000Z");
const question: QuestionCard = {
  id: "question-1",
  syncStatus: "local",
  createdAt: new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(),
  updatedAt: new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(),
  subjectId: "maths",
  chapterId: "maths-u1",
  topicIds: [],
  promptText: "",
  timesSeen: 1,
  priorityBoost: 0,
};

const fact: FactCard = {
  id: "fact-1",
  syncStatus: "local",
  createdAt: new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(),
  updatedAt: new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(),
  subjectId: "maths",
  chapterId: "maths-u1",
  topicIds: [],
  kind: "fact",
  promptText: "Prompt",
  contentText: "Answer",
  stage: 0,
  dueAt: new Date(now).toISOString(),
  reps: 0,
  lapses: 0,
  revisionIntervalDays: 2,
};

function getQuestionPriority(
  options: {
    question?: QuestionCard;
    attempts?: AttemptRecord[];
    questionReviews?: QuestionReviewRecord[];
    facts?: FactCard[];
    factReviews?: FactReviewRecord[];
    links?: Array<{
      questionId: string;
      factId: string;
      syncStatus: "local";
      createdAt: string;
      updatedAt: string;
    }>;
  } = {},
) {
  return getQuestionRevisionPriority({
    question: options.question ?? question,
    attempts: options.attempts ?? [],
    questionReviews: options.questionReviews ?? [],
    facts: options.facts ?? [],
    factReviews: options.factReviews ?? [],
    links: options.links ?? [],
    now,
  });
}

describe("revision interval updates", () => {
  it("uses the prescribed question interval progression and caps successful reviews", () => {
    expect(getQuestionRevisionIntervalAfter(undefined, "right")).toBe(5);
    expect(getQuestionRevisionIntervalAfter(8, "right")).toBe(10);
    expect(getQuestionRevisionIntervalAfter(10, "right")).toBe(10);
    expect(getQuestionRevisionIntervalAfter(8, "right_slow")).toBe(8);
    expect(getQuestionRevisionIntervalAfter(8, "wrong")).toBe(2);
    expect(getQuestionRevisionIntervalAfter(8, "couldnt_solve")).toBe(2);
  });

  it("uses the prescribed fact interval updates", () => {
    expect(getFactRevisionIntervalAfter(undefined, "again")).toBe(2);
    expect(getFactRevisionIntervalAfter(5, "hard")).toBe(5);
    expect(getFactRevisionIntervalAfter(5, "good")).toBe(8);
    expect(getFactRevisionIntervalAfter(5, "easy")).toBe(8);
  });
});

describe("question revision priority", () => {
  it("matches the v1 Mathematics priority examples", () => {
    const result = {
      id: "review-1",
      syncStatus: "local" as const,
      questionId: question.id,
      sessionId: "session-1",
      reviewedAt: new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(),
      result: "couldnt_solve" as const,
      timeMs: 120_000,
      forgottenFactIds: [],
      updatedAt: new Date(now).toISOString(),
    };
    expect(getQuestionPriority({ questionReviews: [result] })).toBe(100);
    expect(
      getQuestionPriority({
        questionReviews: [{ ...result, result: "right" }],
      }),
    ).toBeCloseTo(10);
  });

  it("uses neutral evidence for new cards and excludes invalid practice attempts", () => {
    const invalidAttempt: AttemptRecord = {
      id: "attempt-1",
      syncStatus: "local",
      sessionId: "session-1",
      questionId: question.id,
      timeMs: 100_000,
      result: "wrong_question",
      topicIds: [],
      createdAt: new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(),
      updatedAt: new Date(now).toISOString(),
    };

    expect(getQuestionPriority()).toBeCloseTo(50);
    expect(getQuestionPriority({ attempts: [invalidAttempt] })).toBeCloseTo(50);
  });

  it("raises priority as new-question risk ages, then caps urgency", () => {
    const newQuestion = {
      ...question,
      createdAt: new Date(now - 12 * 60 * 60 * 1000).toISOString(),
    };
    const youngPriority = getQuestionPriority({ question: newQuestion });
    const oldPriority = getQuestionPriority();
    expect(youngPriority).toBeCloseTo(21.875);
    expect(oldPriority).toBeCloseTo(50);
  });

  it("gives Chemistry more retention weight than problem-solving weight", () => {
    const chemistry = {
      ...question,
      subjectId: "chemistry" as const,
    };
    const review: QuestionReviewRecord = {
      id: "review-1",
      syncStatus: "local",
      questionId: question.id,
      sessionId: "session-1",
      reviewedAt: new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(),
      result: "right_slow",
      timeMs: 120_000,
      forgottenFactIds: [],
      updatedAt: new Date(now).toISOString(),
    };
    expect(getQuestionPriority({ question, questionReviews: [review] })).toBeCloseTo(40);
    expect(getQuestionPriority({ question: chemistry, questionReviews: [review] })).toBeCloseTo(34);
  });

  it("lets a later revision replace earlier practice evidence", () => {
    const attempt: AttemptRecord = {
      id: "attempt-1",
      syncStatus: "local",
      sessionId: "practice-1",
      questionId: question.id,
      timeMs: 10_000,
      result: "wrong",
      topicIds: [],
      createdAt: new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString(),
      updatedAt: new Date(now).toISOString(),
    };
    const review: QuestionReviewRecord = {
      id: "review-1",
      syncStatus: "local",
      questionId: question.id,
      sessionId: "revision-1",
      reviewedAt: new Date(now).toISOString(),
      result: "right",
      timeMs: 20_000,
      forgottenFactIds: [],
      updatedAt: new Date(now).toISOString(),
    };
    expect(getQuestionPriority({ attempts: [attempt] })).toBeCloseTo(85);
    expect(
      getQuestionPriority({
        attempts: [attempt],
        questionReviews: [review],
      }),
    ).toBeCloseTo(2.5);
  });

  it("adds only the strongest latest linked-fact influence", () => {
    const link = {
      questionId: question.id,
      factId: fact.id,
      syncStatus: "local" as const,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    };
    const againReview: FactReviewRecord = {
      id: "fact-review-1",
      syncStatus: "local",
      factId: fact.id,
      reviewedAt: new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(),
      outcome: "forgot",
      rating: "again",
      intervalDaysBefore: 2,
      intervalDaysAfter: 2,
      stageBefore: 0,
      stageAfter: 0,
      source: "fact_revision",
      updatedAt: new Date(now).toISOString(),
    };
    const olderHardReview = {
      ...againReview,
      id: "old",
      rating: "hard" as const,
      reviewedAt: new Date(now - 4 * 24 * 60 * 60 * 1000).toISOString(),
    };
    expect(
      getQuestionPriority({
        links: [link],
        facts: [fact],
        factReviews: [againReview, olderHardReview],
      }),
    ).toBeCloseTo(65);
    const newerGoodReview = {
      ...againReview,
      id: "new-good",
      rating: "good" as const,
      outcome: "recalled" as const,
      reviewedAt: new Date(now).toISOString(),
    };
    expect(
      getQuestionPriority({
        links: [link],
        facts: [fact],
        factReviews: [againReview, newerGoodReview],
      }),
    ).toBeCloseTo(50);
  });
});

describe("fact revision priority", () => {
  const review = (
    id: string,
    rating: FactReviewRecord["rating"],
    reviewedDaysAgo: number,
    intervalDaysBefore: number | null = 2,
    intervalDaysAfter = 2,
  ): FactReviewRecord => ({
    id,
    syncStatus: "local",
    factId: fact.id,
    reviewedAt: new Date(now - reviewedDaysAgo * 24 * 60 * 60 * 1000).toISOString(),
    outcome: rating === "again" ? "forgot" : "recalled",
    rating,
    intervalDaysBefore,
    intervalDaysAfter,
    stageBefore: 0,
    stageAfter: 0,
    source: "fact_revision",
    updatedAt: new Date(now).toISOString(),
  });

  it("matches the v1 priority examples at the interval boundary", () => {
    expect(getFactRevisionPriority(fact, [review("r1", "again", 2)], now)).toBeCloseTo(100);
    expect(getFactRevisionPriority(fact, [review("r1", "hard", 2)], now)).toBeCloseTo(70);
    expect(getFactRevisionPriority(fact, [review("r1", "good", 2)], now)).toBeCloseTo(35);
    expect(getFactRevisionPriority(fact, [review("r1", "easy", 2)], now)).toBeCloseTo(20);
  });

  it("applies successful recall gap evidence but not to Again", () => {
    const reviews = [
      review("r1", "good", 10, 2, 5),
      review("r2", "good", 5, 5, 8),
    ];
    const withLongerGap = getFactRevisionPriority(fact, reviews, now);
    const withoutHistory = getFactRevisionPriority(
      fact,
      [review("r2", "good", 5, 5, 8)],
      now,
    );
    expect(withLongerGap).toBeLessThan(withoutHistory);

    const againReviews = [
      review("r1", "again", 10, 2, 2),
      review("r2", "again", 5, 2, 2),
    ];
    expect(getFactRevisionPriority(fact, againReviews, now)).toBe(100);
  });

  it("uses neutral risk for unrated legacy recalled reviews", () => {
    const legacy: FactReviewRecord = {
      ...review("legacy", undefined, 2),
      rating: undefined,
    };
    expect(getFactRevisionPriority(fact, [legacy], now)).toBeCloseTo(50);
  });
});
