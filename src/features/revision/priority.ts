import type { AttemptRecord } from "../../database";
import type {
  FactCard,
  FactReviewRecord,
  QuestionCard,
} from "../cards/types";
import {
  SMARTER_APPROACH_THRESHOLD_MS,
} from "../practice/feedbackFlow";
import type {
  FactRevisionRating,
  QuestionReviewRecord,
  QuestionRevisionResult,
  RevisionPriorityInputs,
} from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;
const INITIAL_INTERVAL_DAYS = 2;

const QUESTION_RISKS: Record<QuestionRevisionResult, [number, number]> = {
  right: [0.1, 0.1],
  right_slow: [0.2, 0.6],
  wrong: [0.85, 0.85],
  couldnt_solve: [1, 1],
};

const FACT_RISKS: Record<FactRevisionRating, number> = {
  again: 1,
  hard: 0.7,
  good: 0.35,
  easy: 0.2,
};

function daysBetween(start: string | number, end: number): number {
  const startAt = typeof start === "number" ? start : Date.parse(start);
  if (!Number.isFinite(startAt)) return 0;
  return Math.max(0, (end - startAt) / DAY_MS);
}

function latestBy<T>(items: T[], timestamp: (item: T) => string): T | undefined {
  return [...items].sort(
    (left, right) =>
      Date.parse(timestamp(right)) - Date.parse(timestamp(left)),
  )[0];
}

export function getQuestionRevisionIntervalAfter(
  currentIntervalDays: number | undefined,
  result: QuestionRevisionResult,
): number {
  const current = Math.max(
    1,
    currentIntervalDays ?? INITIAL_INTERVAL_DAYS,
  );
  if (result === "wrong" || result === "couldnt_solve") {
    return INITIAL_INTERVAL_DAYS;
  }
  if (result === "right") return Math.min(10, current + 3);
  return current;
}

export function getFactRevisionIntervalAfter(
  currentIntervalDays: number | undefined,
  rating: FactRevisionRating,
): number {
  const current = Math.max(
    1,
    currentIntervalDays ?? INITIAL_INTERVAL_DAYS,
  );
  if (rating === "again") return INITIAL_INTERVAL_DAYS;
  if (rating === "hard") return current;
  return current + 3;
}

function getFactIntervalDays(
  fact: FactCard,
  latestReview?: FactReviewRecord,
): number {
  if (fact.revisionIntervalDays && fact.revisionIntervalDays > 0) {
    return fact.revisionIntervalDays;
  }
  if (latestReview?.intervalDaysAfter && latestReview.intervalDaysAfter > 0) {
    return latestReview.intervalDaysAfter;
  }
  if (fact.lastReviewedAt) {
    const derived =
      (Date.parse(fact.dueAt) - Date.parse(fact.lastReviewedAt)) / DAY_MS;
    if (Number.isFinite(derived) && derived > 0) return derived;
  }
  return INITIAL_INTERVAL_DAYS;
}

function getFactReviewRating(
  review: FactReviewRecord | undefined,
): FactRevisionRating | undefined {
  if (review?.rating) return review.rating;
  if (review?.outcome === "forgot") return "again";
  return undefined;
}

function getFactUrgency(
  fact: FactCard,
  reviews: FactReviewRecord[],
  now: number,
): number {
  const latestReview = latestBy(
    reviews.filter((review) => review.factId === fact.id),
    (review) => review.reviewedAt,
  );
  const intervalDays = getFactIntervalDays(fact, latestReview);
  const reviewedAt = latestReview?.reviewedAt ?? fact.lastReviewedAt ?? fact.createdAt;
  return Math.min(daysBetween(reviewedAt, now) / intervalDays, 1);
}

function getFactPriorityInfluence(
  fact: FactCard,
  reviews: FactReviewRecord[],
  now: number,
): number {
  const factReviews = reviews
    .filter((review) => review.factId === fact.id)
    .sort(
      (left, right) =>
        Date.parse(left.reviewedAt) - Date.parse(right.reviewedAt),
    );
  const latestReview = factReviews.at(-1);
  const rating = getFactReviewRating(latestReview);
  const influence = rating === "again" ? 15 : rating === "hard" ? 7 : 0;
  if (influence === 0) return 0;
  return influence * (0.25 + 0.75 * getFactUrgency(fact, factReviews, now));
}

function getLatestQuestionEvidence(
  question: QuestionCard,
  attempts: AttemptRecord[],
  questionReviews: QuestionReviewRecord[],
): { result?: QuestionRevisionResult; referenceAt: string } {
  const latestQuestionReview = latestBy(
    questionReviews.filter((review) => review.questionId === question.id),
    (review) => review.reviewedAt,
  );
  if (latestQuestionReview) {
    return {
      result: latestQuestionReview.result,
      referenceAt: latestQuestionReview.reviewedAt,
    };
  }

  const latestAttempt = latestBy(
    attempts.filter(
      (attempt) =>
        attempt.questionId === question.id &&
        attempt.result !== "wrong_question",
    ),
    (attempt) => attempt.createdAt,
  );
  if (!latestAttempt) {
    return { referenceAt: question.createdAt };
  }
  const result: QuestionRevisionResult =
    latestAttempt.result === "right"
      ? latestAttempt.timeMs > SMARTER_APPROACH_THRESHOLD_MS
        ? "right_slow"
        : "right"
      : latestAttempt.result === "wrong"
        ? "wrong"
        : "couldnt_solve";
  return { result, referenceAt: latestAttempt.createdAt };
}

export function getQuestionRevisionPriority({
  question,
  attempts,
  questionReviews,
  links,
  facts,
  factReviews,
  now,
}: RevisionPriorityInputs): number {
  const evidence = getLatestQuestionEvidence(
    question,
    attempts,
    questionReviews,
  );
  const [retentionRisk, solvingRisk] = evidence.result
    ? QUESTION_RISKS[evidence.result]
    : [0.5, 0.5];
  const retentionWeight = question.subjectId === "chemistry" ? 0.65 : 0.5;
  const problemSolvingWeight = 1 - retentionWeight;
  const weakness =
    retentionWeight * retentionRisk + problemSolvingWeight * solvingRisk;
  const intervalDays = Math.max(
    1,
    question.revisionIntervalDays ?? INITIAL_INTERVAL_DAYS,
  );
  const urgency = Math.min(
    daysBetween(evidence.referenceAt, now) / intervalDays,
    1,
  );
  const basePriority = 100 * weakness * (0.25 + 0.75 * urgency);

  const linkedFactIds = new Set(
    links
      .filter((link) => link.questionId === question.id && !link.deletedAt)
      .map((link) => link.factId),
  );
  const strongestFactInfluence = facts
    .filter((fact) => linkedFactIds.has(fact.id))
    .reduce(
      (strongest, fact) =>
        Math.max(
          strongest,
          getFactPriorityInfluence(fact, factReviews, now),
        ),
      0,
    );
  return Math.min(100, basePriority + strongestFactInfluence);
}

export function getFactRevisionPriority(
  fact: FactCard,
  reviews: FactReviewRecord[],
  now: number,
): number {
  const factReviews = reviews
    .filter((review) => review.factId === fact.id)
    .sort(
      (left, right) =>
        Date.parse(left.reviewedAt) - Date.parse(right.reviewedAt),
    );
  const latestReview = factReviews.at(-1);
  const rating = getFactReviewRating(latestReview);
  const baseRisk = rating ? FACT_RISKS[rating] : 0.5;
  let evidenceFactor = 1;

  if (rating && rating !== "again" && latestReview) {
    const priorReview = factReviews.at(-2);
    if (priorReview) {
      const gapDays = daysBetween(priorReview.reviewedAt, Date.parse(latestReview.reviewedAt));
      const previousIntervalDays = Math.max(
        1,
        latestReview.intervalDaysBefore ??
          priorReview.intervalDaysAfter ??
          INITIAL_INTERVAL_DAYS,
      );
      const gapRatio = gapDays / previousIntervalDays;
      evidenceFactor = 1 / (1 + 0.2 * Math.log(1 + gapRatio));
    }
  }

  const currentIntervalDays = getFactIntervalDays(fact, latestReview);
  const latestReviewedAt =
    latestReview?.reviewedAt ?? fact.lastReviewedAt ?? fact.createdAt;
  const urgency = Math.min(
    daysBetween(latestReviewedAt, now) / currentIntervalDays,
    1,
  );
  return (
    100 *
    baseRisk *
    evidenceFactor *
    (0.25 + 0.75 * urgency)
  );
}
