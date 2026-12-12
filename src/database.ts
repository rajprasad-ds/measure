import Dexie, { type EntityTable, type Table } from "dexie";
import type {
  ActiveSessionSnapshot,
  SessionChapterSelection,
} from "./features/practice/types";
import type { WeeklyStudySchedule } from "./features/study-interval/studyInterval";
import { getChapter } from "./syllabus";

export type WeeklyStudyScheduleRecord = {
  id: string;
  ownerUserId: string;
  schedule: WeeklyStudySchedule;
  feedbackGraceHours?: 2 | 6 | 12;
  timezone: string;
  updatedAt: string;
  syncStatus: "pending" | "synced";
};

export type StudyDaySnapshotRecord = {
  id: string;
  ownerUserId: string;
  dateKey: string;
  weekday: number;
  feedbackGraceHours?: 2 | 6 | 12;
  schedule: {
    off: boolean;
    intervals: Array<{ id: string; start: string; end: string }>;
  };
  timezone: string;
  capturedAt: string;
};

import type {
  AttemptResult,
  Cause,
  SlipSubtype,
} from "./lib/causes";
import type {
  FactCard,
  FactReviewRecord,
  QuestionCard,
  QuestionFactLink,
} from "./features/cards/types";
import type {
  ActiveRevisionSnapshot,
  QuestionReviewRecord,
  RevisionPlanRecord,
} from "./features/revision/types";

export type AttemptRecord = {
  id: string;
  ownerUserId?: string;
  syncStatus: "local" | "pending" | "synced";
  sessionId: string;
  subjectId?: string;
  chapterId?: string;
  questionId?: string;
  timeMs: number;
  result: AttemptResult;
  cause?: Cause;
  slipSubtype?: SlipSubtype;
  topicIds: string[];
  note?: string;
  createdAt: string;
  updatedAt: string;
};

export type SessionRecord = {
  id: string;
  ownerUserId?: string;
  syncStatus?: "local" | "pending" | "synced";
  sessionKind?: "practice" | "question_revision" | "fact_revision";
  subject: string;
  subjectId?: string;
  subjectIds?: string[];
  chapter: string;
  chapterId?: string;
  selectedChapters?: SessionChapterSelection[];
  syllabusExam?: string;
  startedAt: string;
  endedAt: string;
  /** Set when the complete feedback transaction is committed locally. */
  feedbackSubmittedAt?: string;
  activitySegments?: Array<{ startedAt: string; endedAt: string }>;
  plannedDurationMinutes: number;
  status: "completed" | "ended_early";
  rightCount: number;
  wrongCount: number;
  couldntSolveCount: number;
  timedQuestionCount: number;
  activeTimeMs: number;
  avgTimePerQuestionMs: number | null;
  weakTopics: Array<{
    topic: string;
    topicId?: string;
    subjectId?: string;
    chapterId?: string;
    questionCount: number;
  }>;
};

export type LocalImageRecord = {
  id: string;
  mime: string;
  width: number;
  height: number;
  bytes: number;
  status: "local" | "pending" | "uploading" | "uploaded" | "failed";
  remoteId?: string;
  ownerUserId?: string;
  syncStatus?: "local" | "pending" | "synced";
  attempts?: number;
  lastError?: string;
  createdAt: string;
};

class PracticeDatabase extends Dexie {
  sessions!: EntityTable<SessionRecord, "id">;
  activeSession!: EntityTable<ActiveSessionSnapshot, "id">;
  pendingFeedback!: EntityTable<PendingFeedbackRecord, "id">;
  attempts!: EntityTable<AttemptRecord, "id">;
  questions!: EntityTable<QuestionCard, "id">;
  factCards!: EntityTable<FactCard, "id">;
  questionFactLinks!: Table<QuestionFactLink, [string, string]>;
  factReviews!: EntityTable<FactReviewRecord, "id">;
  questionReviews!: EntityTable<QuestionReviewRecord, "id">;
  revisionPlans!: EntityTable<RevisionPlanRecord, "id">;
  activeRevision!: EntityTable<ActiveRevisionSnapshot, "ownerUserId">;
  localImages!: EntityTable<LocalImageRecord, "id">;
  localImageBlobs!: EntityTable<{ id: string; blob: Blob }, "id">;
  weeklySchedules!: EntityTable<WeeklyStudyScheduleRecord, "id">;
  studyDaySnapshots!: EntityTable<StudyDaySnapshotRecord, "id">;
  chapterThresholds!: EntityTable<ChapterThresholdRecord, "id">;

  constructor() {
    super("jee-practice");
    this.version(2).stores({
      sessions: "&id, endedAt, subject, chapter, subjectId, chapterId",
    });
    this.version(3)
      .stores({
        sessions:
          "&id, endedAt, subject, chapter, subjectId, chapterId, ownerUserId, syncStatus",
      })
      .upgrade(async (transaction) => {
        await transaction.table("sessions").toCollection().modify((record) => {
          record.syncStatus = "local";
          const timedQuestionCount =
            record.timedQuestionCount ??
            record.rightCount + record.wrongCount + record.couldntSolveCount;
          record.timedQuestionCount = timedQuestionCount;
          record.avgTimePerQuestionMs =
            record.avgTimePerQuestionMs ??
            (timedQuestionCount > 0
              ? Math.round(record.activeTimeMs / timedQuestionCount)
              : null);
        });
      });
    this.version(4).stores({
      sessions:
        "&id, endedAt, subject, chapter, subjectId, chapterId, ownerUserId, syncStatus",
      activeSession: "&id",
    });
    this.version(5).stores({
      sessions:
        "&id, endedAt, subject, chapter, subjectId, chapterId, ownerUserId, syncStatus, sessionKind",
      activeSession: "&id",
      attempts:
        "&id, sessionId, questionId, result, cause, ownerUserId, syncStatus, updatedAt, *topicIds",
    });
    this.version(6).stores({
      sessions:
        "&id, endedAt, subject, chapter, subjectId, chapterId, ownerUserId, syncStatus, sessionKind",
      activeSession: "&id",
      attempts:
        "&id, sessionId, questionId, result, cause, ownerUserId, syncStatus, updatedAt, *topicIds",
      questions:
        "&id, ownerUserId, syncStatus, subjectId, chapterId, updatedAt, createdFromAttemptId, *topicIds",
      factCards:
        "&id, ownerUserId, syncStatus, subjectId, chapterId, kind, dueAt, updatedAt, createdFromAttemptId, *topicIds",
      questionFactLinks:
        "&[questionId+factId], questionId, factId, ownerUserId, syncStatus, updatedAt, deletedAt",
      factReviews:
        "&id, ownerUserId, syncStatus, factId, reviewedAt, updatedAt",
    });
    this.version(7)
      .stores({
        sessions:
          "&id, endedAt, subject, chapter, subjectId, chapterId, ownerUserId, syncStatus, sessionKind",
        activeSession: "&id",
        attempts:
          "&id, sessionId, questionId, result, cause, ownerUserId, syncStatus, updatedAt, *topicIds",
        questions:
          "&id, ownerUserId, syncStatus, subjectId, chapterId, updatedAt, createdFromAttemptId, *topicIds",
        factCards:
          "&id, ownerUserId, syncStatus, subjectId, chapterId, kind, dueAt, updatedAt, createdFromAttemptId, *topicIds",
        questionFactLinks:
          "&[questionId+factId], questionId, factId, ownerUserId, syncStatus, updatedAt, deletedAt",
        factReviews:
          "&id, ownerUserId, syncStatus, factId, reviewedAt, updatedAt",
        localImages: "&id, createdAt",
        localImageBlobs: "&id",
      })
      .upgrade(async (transaction) => {
        await transaction.table("activeSession").toCollection().modify((row) => {
          row.session.sessionKind ??= "practice";
        });
      });
    this.version(8)
      .stores({
        sessions:
          "&id, endedAt, subject, chapter, subjectId, chapterId, ownerUserId, syncStatus, sessionKind",
        activeSession: "&id",
        attempts:
          "&id, sessionId, questionId, result, cause, ownerUserId, syncStatus, updatedAt, *topicIds",
        questions:
          "&id, ownerUserId, syncStatus, subjectId, chapterId, updatedAt, createdFromAttemptId, *topicIds",
        factCards:
          "&id, ownerUserId, syncStatus, subjectId, chapterId, kind, dueAt, updatedAt, createdFromAttemptId, *topicIds",
        questionFactLinks:
          "&[questionId+factId], questionId, factId, ownerUserId, syncStatus, updatedAt, deletedAt",
        factReviews:
          "&id, ownerUserId, syncStatus, factId, reviewedAt, updatedAt",
        localImages:
          "&id, status, syncStatus, ownerUserId, remoteId, createdAt",
        localImageBlobs: "&id",
        meta: "&id",
      })
      .upgrade(async (transaction) => {
        await transaction.table("localImages").toCollection().modify((row) => {
          row.status = (row as LocalImageRecord).status ?? "uploaded";
          row.ownerUserId = (row as LocalImageRecord).ownerUserId ?? undefined;
          row.syncStatus = (row as LocalImageRecord).syncStatus ?? "synced";
          row.remoteId = (row as LocalImageRecord).remoteId ?? undefined;
          row.attempts = (row as LocalImageRecord).attempts ?? 0;
          row.lastError = (row as LocalImageRecord).lastError ?? undefined;
        });
      });
    this.version(9)
      .stores({
        sessions:
          "&id, endedAt, subject, chapter, subjectId, chapterId, ownerUserId, syncStatus, sessionKind",
        activeSession: "&id",
        attempts:
          "&id, sessionId, questionId, result, cause, ownerUserId, syncStatus, updatedAt, *topicIds",
        questions:
          "&id, ownerUserId, syncStatus, subjectId, chapterId, updatedAt, createdFromAttemptId, *topicIds",
        factCards:
          "&id, ownerUserId, syncStatus, subjectId, chapterId, kind, dueAt, updatedAt, createdFromAttemptId, *topicIds",
        questionFactLinks:
          "&[questionId+factId], questionId, factId, ownerUserId, syncStatus, updatedAt, deletedAt",
        factReviews:
          "&id, ownerUserId, syncStatus, factId, reviewedAt, updatedAt",
        localImages:
          "&id, status, syncStatus, ownerUserId, remoteId, createdAt",
        localImageBlobs: "&id",
        meta: "&id",
      })
      .upgrade(async (transaction) => {
        await transaction.table("localImages").toCollection().modify((row) => {
          row.status = (row as LocalImageRecord).status ?? "uploaded";
          row.ownerUserId = (row as LocalImageRecord).ownerUserId ?? undefined;
          row.syncStatus = (row as LocalImageRecord).syncStatus ?? "synced";
          row.remoteId = (row as LocalImageRecord).remoteId ?? undefined;
          row.attempts = (row as LocalImageRecord).attempts ?? 0;
          row.lastError = (row as LocalImageRecord).lastError ?? undefined;
        });
      });
    this.version(10).stores({
      sessions:
        "&id, endedAt, subject, chapter, subjectId, chapterId, ownerUserId, syncStatus, sessionKind",
      activeSession: "&id",
      attempts:
        "&id, sessionId, questionId, result, cause, ownerUserId, syncStatus, updatedAt, *topicIds",
      questions:
        "&id, ownerUserId, syncStatus, subjectId, chapterId, updatedAt, createdFromAttemptId, *topicIds",
      factCards:
        "&id, ownerUserId, syncStatus, subjectId, chapterId, kind, dueAt, updatedAt, createdFromAttemptId, *topicIds",
      questionFactLinks:
        "&[questionId+factId], questionId, factId, ownerUserId, syncStatus, updatedAt, deletedAt",
      factReviews:
        "&id, ownerUserId, syncStatus, factId, reviewedAt, updatedAt",
      localImages:
        "&id, status, syncStatus, ownerUserId, remoteId, createdAt",
      localImageBlobs: "&id",
      meta: "&id",
      weeklySchedules: "&id, ownerUserId, updatedAt, syncStatus",
      studyDaySnapshots: "&id, ownerUserId, dateKey, [ownerUserId+dateKey]",
    });
    this.version(11).stores({
      sessions:
        "&id, endedAt, subject, chapter, subjectId, chapterId, ownerUserId, syncStatus, sessionKind",
      activeSession: "&id",
      attempts:
        "&id, sessionId, questionId, result, cause, ownerUserId, syncStatus, updatedAt, *topicIds",
      questions:
        "&id, ownerUserId, syncStatus, subjectId, chapterId, updatedAt, createdFromAttemptId, *topicIds",
      factCards:
        "&id, ownerUserId, syncStatus, subjectId, chapterId, kind, dueAt, updatedAt, createdFromAttemptId, *topicIds",
      questionFactLinks:
        "&[questionId+factId], questionId, factId, ownerUserId, syncStatus, updatedAt, deletedAt",
      factReviews:
        "&id, ownerUserId, syncStatus, factId, reviewedAt, updatedAt",
      localImages:
        "&id, status, syncStatus, ownerUserId, remoteId, createdAt",
      localImageBlobs: "&id",
      meta: "&id",
      weeklySchedules: "&id, ownerUserId, updatedAt, syncStatus",
      studyDaySnapshots: "&id, ownerUserId, dateKey, [ownerUserId+dateKey]",
      chapterThresholds: "&id, ownerUserId, chapterId, syncStatus, updatedAt",
    });
    this.version(12).stores({
      sessions:
        "&id, endedAt, subject, chapter, subjectId, chapterId, ownerUserId, syncStatus, sessionKind",
      activeSession: "&id",
      pendingFeedback: "&id, ownerUserId, deadlineAt, savedAt",
      attempts:
        "&id, sessionId, questionId, result, cause, ownerUserId, syncStatus, updatedAt, *topicIds",
      questions:
        "&id, ownerUserId, syncStatus, subjectId, chapterId, updatedAt, createdFromAttemptId, *topicIds",
      factCards:
        "&id, ownerUserId, syncStatus, subjectId, chapterId, kind, dueAt, updatedAt, createdFromAttemptId, *topicIds",
      questionFactLinks:
        "&[questionId+factId], questionId, factId, ownerUserId, syncStatus, updatedAt, deletedAt",
      factReviews:
        "&id, ownerUserId, syncStatus, factId, reviewedAt, updatedAt",
      localImages:
        "&id, status, syncStatus, ownerUserId, remoteId, createdAt",
      localImageBlobs: "&id",
      meta: "&id",
      weeklySchedules: "&id, ownerUserId, updatedAt, syncStatus",
      studyDaySnapshots: "&id, ownerUserId, dateKey, [ownerUserId+dateKey]",
      chapterThresholds: "&id, ownerUserId, chapterId, syncStatus, updatedAt",
    });
    this.version(13)
      .stores({
        sessions:
          "&id, endedAt, subject, chapter, subjectId, chapterId, ownerUserId, syncStatus, sessionKind",
        activeSession: "&id",
        pendingFeedback: "&id, ownerUserId, deadlineAt, savedAt",
        attempts:
          "&id, sessionId, subjectId, chapterId, questionId, result, cause, ownerUserId, syncStatus, updatedAt, *topicIds",
        questions:
          "&id, ownerUserId, syncStatus, subjectId, chapterId, updatedAt, createdFromAttemptId, *topicIds",
        factCards:
          "&id, ownerUserId, syncStatus, subjectId, chapterId, kind, dueAt, updatedAt, createdFromAttemptId, *topicIds",
        questionFactLinks:
          "&[questionId+factId], questionId, factId, ownerUserId, syncStatus, updatedAt, deletedAt",
        factReviews:
          "&id, ownerUserId, syncStatus, factId, reviewedAt, updatedAt",
        localImages:
          "&id, status, syncStatus, ownerUserId, remoteId, createdAt",
        localImageBlobs: "&id",
        meta: "&id",
        weeklySchedules: "&id, ownerUserId, updatedAt, syncStatus",
        studyDaySnapshots: "&id, ownerUserId, dateKey, [ownerUserId+dateKey]",
        chapterThresholds: "&id, ownerUserId, chapterId, syncStatus, updatedAt",
      })
      .upgrade(async (transaction) => {
        const migrateSelectedChapters = (value: unknown) => {
          if (!value || typeof value !== "object") return;
          const snapshot = value as {
            session?: {
              selectedChapters?: SessionChapterSelection[];
              subjectId?: string;
              chapterId?: string;
            };
            subjectId?: string;
            chapterId?: string;
            selectedChapters?: SessionChapterSelection[];
          };
          const session = snapshot.session ?? snapshot;
          if (Array.isArray(session.selectedChapters) && session.selectedChapters.length > 0) {
            return;
          }
          if (
            typeof session.subjectId === "string" &&
            typeof session.chapterId === "string" &&
            getChapter(session.subjectId, session.chapterId)
          ) {
            session.selectedChapters = [{
              subjectId: session.subjectId as SessionChapterSelection["subjectId"],
              chapterId: session.chapterId,
            }];
          }
        };
        await transaction.table("sessions").toCollection().modify(migrateSelectedChapters);
        await transaction.table("activeSession").toCollection().modify(migrateSelectedChapters);
        await transaction.table("pendingFeedback").toCollection().modify(migrateSelectedChapters);
      });

    this.version(14)
      .stores({
      sessions:
        "&id, endedAt, subject, chapter, subjectId, chapterId, ownerUserId, syncStatus, sessionKind",
      activeSession: "&id",
      pendingFeedback: "&id, ownerUserId, deadlineAt, savedAt",
      attempts:
        "&id, sessionId, subjectId, chapterId, questionId, result, cause, ownerUserId, syncStatus, updatedAt, *topicIds",
      questions:
        "&id, ownerUserId, syncStatus, subjectId, chapterId, updatedAt, createdFromAttemptId, *topicIds",
      factCards:
        "&id, ownerUserId, syncStatus, subjectId, chapterId, kind, dueAt, updatedAt, createdFromAttemptId, *topicIds",
      questionFactLinks:
        "&[questionId+factId], questionId, factId, ownerUserId, syncStatus, updatedAt, deletedAt",
      factReviews:
        "&id, ownerUserId, syncStatus, factId, reviewedAt, updatedAt",
      questionReviews:
        "&id, ownerUserId, syncStatus, questionId, sessionId, reviewedAt, updatedAt",
      revisionPlans: "&id, ownerUserId, dateKey, generatedAt",
      activeRevision: "&ownerUserId",
      localImages:
        "&id, status, syncStatus, ownerUserId, remoteId, createdAt",
      localImageBlobs: "&id",
      meta: "&id",
      weeklySchedules: "&id, ownerUserId, updatedAt, syncStatus",
      studyDaySnapshots: "&id, ownerUserId, dateKey, [ownerUserId+dateKey]",
      chapterThresholds: "&id, ownerUserId, chapterId, syncStatus, updatedAt",
      })
      .upgrade(async (transaction) => {
        await transaction.table("factCards").toCollection().modify((row) => {
          const fact = row as FactCard;
          if (fact.revisionIntervalDays && fact.revisionIntervalDays > 0) return;
          const derived =
            fact.lastReviewedAt
              ? (Date.parse(fact.dueAt) - Date.parse(fact.lastReviewedAt)) /
                (24 * 60 * 60 * 1000)
              : Number.NaN;
          fact.revisionIntervalDays =
            Number.isFinite(derived) && derived > 0 ? derived : 2;
        });
      });
  }
}


export type PendingFeedbackRecord = Omit<ActiveSessionSnapshot, "id"> & {
  id: string;
  ownerUserId: string;
  deadlineAt: number | null;
};

export type ChapterThresholdRecord = {
  id: string;
  ownerUserId: string;
  chapterId: string;
  threshold: number;
  updatedAt: string;
  syncStatus: "pending" | "synced";
};

export const database = new PracticeDatabase();
