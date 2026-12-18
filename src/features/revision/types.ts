import type {
  FactCard,
  FactReviewRecord,
  QuestionCard,
  QuestionFactLink,
} from "../cards/types";
import type { AttemptRecord, SessionRecord } from "../../database";
import type { Cause } from "../../lib/causes";

export type QuestionRevisionResult =
  | "right"
  | "right_slow"
  | "wrong"
  | "couldnt_solve";

export type FactRevisionRating = "again" | "hard" | "good" | "easy";

export type QuestionReviewRecord = {
  id: string;
  ownerUserId?: string;
  syncStatus: "local" | "pending" | "synced";
  questionId: string;
  sessionId: string;
  reviewedAt: string;
  result: QuestionRevisionResult;
  cause?: Cause;
  timeMs: number | null;
  forgottenFactIds: string[];
  updatedAt: string;
};

export type PlannedRevisionSession = {
  id: string;
  kind: "question_revision" | "fact_revision";
  plannedDurationMinutes: number;
  questionIds: string[];
  factIds: string[];
  explanationByCardId: Record<string, string>;
  status: "planned" | "created" | "completed";
  createdSessionId?: string;
  completedSessionId?: string;
};

export type RevisionPlanRecord = {
  id: string;
  ownerUserId: string;
  dateKey: string;
  generatedAt: string;
  requestedMinutes: number;
  sessions: PlannedRevisionSession[];
};

export type ActiveQuestionRevision = {
  kind: "question_revision";
  ownerUserId: string;
  planId: string;
  plannedSessionId: string;
  sessionId: string;
  phase: "solving" | "feedback";
  endedEarly: boolean;
  startedAt: number;
  endsAt: number;
  questionIds: string[];
  currentQuestionIndex: number;
  timeByQuestionId: Record<string, number>;
  questionStartedAt: number | null;
  activitySegments: Array<{ startedAt: number; endedAt: number }>;
  activeSegmentStartedAt: number | null;
  feedbackByQuestionId: Record<string, QuestionRevisionResult>;
  forgottenFactIdsByQuestionId: Record<string, string[]>;
  causeByQuestionId?: Record<string, Cause>;
  newFactDraftsByQuestionId: Record<
    string,
    Array<{ promptText: string; contentText: string }>
  >;
};

export type ActiveFactRevision = {
  kind: "fact_revision";
  ownerUserId: string;
  planId: string;
  plannedSessionId: string;
  sessionId: string;
  dateKey: string;
  startedAt: number;
  factIds: string[];
  currentFactIndex: number;
  revealedFactIds: string[];
  ratingsByFactId: Record<string, FactRevisionRating>;
  activitySegments: Array<{ startedAt: number; endedAt: number }>;
  activeSegmentStartedAt: number | null;
};

export type ActiveRevisionSnapshot =
  | ActiveQuestionRevision
  | ActiveFactRevision;

export type RevisionHistoryRecord = SessionRecord & {
  sessionKind: "question_revision" | "fact_revision";
};

export type RevisionPriorityInputs = {
  question: QuestionCard;
  attempts: AttemptRecord[];
  questionReviews: QuestionReviewRecord[];
  links: QuestionFactLink[];
  facts: FactCard[];
  factReviews: FactReviewRecord[];
  now: number;
};
