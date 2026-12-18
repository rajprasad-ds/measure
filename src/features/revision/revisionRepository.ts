import { database, type SessionRecord } from "../../database";
import type {
  FactCard,
  FactReviewRecord,
  QuestionCard,
} from "../cards/types";
import { buildFactCardRecord } from "../cards/cardRepository";
import { getLocalDateKey } from "../study-interval/studyInterval";
import {
  getFactRevisionIntervalAfter,
  getQuestionRevisionIntervalAfter,
} from "./priority";
import {
  FACT_REVISION_ESTIMATE_MINUTES,
  generateRevisionPlan,
  getQuestionEstimateMinutes,
} from "./planner";
import type {
  ActiveFactRevision,
  ActiveQuestionRevision,
  ActiveRevisionSnapshot,
  FactRevisionRating,
  PlannedRevisionSession,
  QuestionReviewRecord,
  QuestionRevisionResult,
  RevisionPlanRecord,
} from "./types";

type PlanOptions = {
  userId: string;
  requestedMinutes: number;
  remainingStudyMinutes: number;
  questions: Array<{
    card: QuestionCard;
    priority: number;
    explanation: string;
  }>;
  facts: Array<{
    card: FactCard;
    priority: number;
    explanation: string;
  }>;
  recentAverageQuestionTimeMs: number | null;
  now?: Date;
};

function requireUserId(userId: string) {
  if (!userId.trim()) throw new Error("Sign in to create a revision plan.");
}

function makeSessionRecord(
  snapshot: ActiveRevisionSnapshot,
  planned: PlannedRevisionSession,
  startedAt: string,
  endedAt: string,
): SessionRecord {
  const isQuestion = snapshot.kind === "question_revision";
  const questionCount = isQuestion
    ? Object.values(snapshot.timeByQuestionId).filter((time) => time > 0).length
    : 0;
  return {
    id: snapshot.sessionId,
    ownerUserId: snapshot.ownerUserId,
    syncStatus: "pending",
    sessionKind: snapshot.kind,
    subject: isQuestion ? "Question revision" : "Fact revision",
    chapter: isQuestion ? "Revision plan" : "Revision plan",
    startedAt,
    endedAt,
    activitySegments: (snapshot.activitySegments ?? []).map((segment) => ({
      startedAt: new Date(segment.startedAt).toISOString(),
      endedAt: new Date(segment.endedAt).toISOString(),
    })),
    plannedDurationMinutes: planned.plannedDurationMinutes,
    status:
      snapshot.kind === "question_revision" && snapshot.endedEarly
        ? "ended_early"
        : "completed",
    rightCount: 0,
    wrongCount: 0,
    couldntSolveCount: 0,
    timedQuestionCount: questionCount,
    activeTimeMs:
      isQuestion
        ? Object.values(snapshot.timeByQuestionId).reduce(
            (total, duration) => total + duration,
            0,
          )
        : snapshot.activitySegments.reduce(
            (total, segment) =>
              total +
              Math.max(
                0,
                Math.min(segment.endedAt, Date.parse(endedAt)) -
                  segment.startedAt,
              ),
            0,
          ),
    avgTimePerQuestionMs: null,
    weakTopics: [],
  };
}

export async function createRevisionPlan(options: PlanOptions): Promise<RevisionPlanRecord> {
  requireUserId(options.userId);
  const now = options.now ?? new Date();
  const recentAverage = getQuestionEstimateMinutes(
    options.recentAverageQuestionTimeMs,
  );
  const generated = generateRevisionPlan({
    requestedMinutes: options.requestedMinutes,
    remainingStudyMinutes: options.remainingStudyMinutes,
    questions: options.questions
      .filter(({ card }) => !card.deletedAt)
      .map(({ card, priority, explanation }) => ({
        id: card.id,
        priority,
        estimatedMinutes: recentAverage,
        explanation,
      })),
    facts: options.facts
      .filter(({ card }) => !card.deletedAt)
      .map(({ card, priority, explanation }) => ({
        id: card.id,
        priority,
        estimatedMinutes: FACT_REVISION_ESTIMATE_MINUTES,
        explanation,
      })),
  });
  const plan: RevisionPlanRecord = {
    id: crypto.randomUUID(),
    ownerUserId: options.userId,
    dateKey: getLocalDateKey(now),
    generatedAt: now.toISOString(),
    requestedMinutes: generated.requestedMinutes,
    sessions: generated.sessions,
  };
  await database.revisionPlans.add(plan);
  return plan;
}

export async function createPlannedRevisionSession(
  userId: string,
  planId: string,
  plannedSessionId: string,
): Promise<RevisionPlanRecord> {
  requireUserId(userId);
  return database.transaction("rw", database.revisionPlans, async () => {
    const plan = await database.revisionPlans.get(planId);
    if (!plan || plan.ownerUserId !== userId) throw new Error("That revision plan is unavailable.");
    const planned = plan.sessions.find((session) => session.id === plannedSessionId);
    if (!planned || planned.status === "completed") throw new Error("That revision session is no longer available.");
    if (planned.status === "created" && planned.createdSessionId) return plan;
    const updated: RevisionPlanRecord = {
      ...plan,
      sessions: plan.sessions.map((session) => session.id === plannedSessionId
        ? { ...session, status: "created", createdSessionId: crypto.randomUUID() }
        : session),
    };
    await database.revisionPlans.put(updated);
    return updated;
  });
}

function getPlannedSession(
  plan: RevisionPlanRecord,
  plannedSessionId: string,
): PlannedRevisionSession {
  const planned = plan.sessions.find((session) => session.id === plannedSessionId);
  if (!planned || planned.status !== "created" || !planned.createdSessionId) {
    throw new Error("That revision session is no longer available.");
  }
  return planned;
}

export async function startPlannedRevisionSession(
  userId: string,
  planId: string,
  plannedSessionId: string,
  now = Date.now(),
): Promise<ActiveRevisionSnapshot> {
  requireUserId(userId);
  return database.transaction(
    "rw",
    database.revisionPlans,
    database.activeRevision,
    database.activeSession,
    async () => {
      if (await database.activeRevision.get(userId)) {
        throw new Error("Finish or resume your active revision session first.");
      }
      const activePractice = await database.activeSession.get(`current:${userId}`);
      if (activePractice) {
        throw new Error("Finish your active practice session before revising.");
      }
      const plan = await database.revisionPlans.get(planId);
      if (!plan || plan.ownerUserId !== userId) {
        throw new Error("That revision plan is unavailable.");
      }
      const planned = getPlannedSession(plan, plannedSessionId);
      // Keep the validated ID in a local constant so TypeScript can narrow it
      // to string throughout both snapshot variants.
      const sessionId = planned.createdSessionId;
      if (!sessionId) throw new Error("That revision session has not been created yet.");
      const snapshot: ActiveRevisionSnapshot =
        planned.kind === "question_revision"
          ? {
              kind: "question_revision",
              ownerUserId: userId,
              planId,
              plannedSessionId,
              sessionId,
              phase: "solving",
              endedEarly: false,
              startedAt: now,
              endsAt: now + planned.plannedDurationMinutes * 60_000,
              questionIds: planned.questionIds,
              currentQuestionIndex: 0,
              timeByQuestionId: {},
              questionStartedAt: now,
              activitySegments: [],
              activeSegmentStartedAt: now,
              feedbackByQuestionId: {},
              forgottenFactIdsByQuestionId: {},
              newFactDraftsByQuestionId: {},
            }
          : {
              kind: "fact_revision",
              ownerUserId: userId,
              planId,
              plannedSessionId,
              sessionId,
              dateKey: plan.dateKey,
              startedAt: now,
              factIds: planned.factIds,
              currentFactIndex: 0,
              revealedFactIds: [],
              ratingsByFactId: {},
              activitySegments: [],
              activeSegmentStartedAt: now,
            };
      await database.activeRevision.put(snapshot);
      return snapshot;
    },
  );
}

export async function loadActiveRevision(
  userId: string,
  now = new Date(),
): Promise<ActiveRevisionSnapshot | undefined> {
  const active = await database.activeRevision.get(userId);
  if (!active || active.ownerUserId !== userId) return undefined;
  if (active.kind === "fact_revision" && active.dateKey !== getLocalDateKey(now)) {
    await database.activeRevision.delete(userId);
    return undefined;
  }
  if (active.kind === "question_revision" && active.phase === "solving") {
    const timeByQuestionId = { ...active.timeByQuestionId };
    const currentQuestionId = active.questionIds[active.currentQuestionIndex];
    if (currentQuestionId && active.questionStartedAt !== null) {
      timeByQuestionId[currentQuestionId] =
        (timeByQuestionId[currentQuestionId] ?? 0) +
        Math.max(
          0,
          Math.min(now.getTime(), active.endsAt) - active.questionStartedAt,
        );
    }
    const feedback: ActiveQuestionRevision = {
      ...active,
      phase: "feedback",
      endedEarly: now.getTime() < active.endsAt,
      questionStartedAt: null,
      timeByQuestionId,
      activitySegments: [
        ...(active.activitySegments ?? []),
        ...((active.activeSegmentStartedAt ?? active.startedAt) == null
          ? []
          : [{ startedAt: active.activeSegmentStartedAt ?? active.startedAt, endedAt: Math.min(now.getTime(), active.endsAt) }]),
      ].filter((segment) => segment.endedAt > segment.startedAt),
      activeSegmentStartedAt: null,
    };
    await database.activeRevision.put(feedback);
    return feedback;
  }
  return active;
}

export async function updateActiveRevision(
  userId: string,
  update: (active: ActiveRevisionSnapshot) => ActiveRevisionSnapshot,
): Promise<ActiveRevisionSnapshot> {
  return database.transaction("rw", database.activeRevision, async () => {
    const active = await database.activeRevision.get(userId);
    if (!active || active.ownerUserId !== userId) {
      throw new Error("The active revision session is unavailable.");
    }
    const updated = update(active);
    await database.activeRevision.put(updated);
    return updated;
  });
}

export async function pauseFactRevision(
  userId: string,
  now = Date.now(),
): Promise<ActiveFactRevision> {
  const updated = await updateActiveRevision(userId, (active) => {
    if (active.kind !== "fact_revision") {
      throw new Error("Only a fact revision session can be paused.");
    }
    return {
      ...active,
      activeSegmentStartedAt: null,
      activitySegments:
        active.activeSegmentStartedAt === null
          ? active.activitySegments
          : [
              ...active.activitySegments,
              { startedAt: active.activeSegmentStartedAt, endedAt: now },
            ],
    };
  });
  if (updated.kind !== "fact_revision") throw new Error("Invalid revision state.");
  return updated;
}

export async function resumeFactRevision(
  userId: string,
  now = Date.now(),
): Promise<ActiveFactRevision> {
  const updated = await updateActiveRevision(userId, (active) => {
    if (active.kind !== "fact_revision") {
      throw new Error("Only a fact revision session can be resumed.");
    }
    return active.activeSegmentStartedAt === null
      ? { ...active, activeSegmentStartedAt: now }
      : active;
  });
  if (updated.kind !== "fact_revision") throw new Error("Invalid revision state.");
  return updated;
}

export async function submitQuestionRevisionFeedback(
  userId: string,
  options: {
    endedEarly: boolean;
    feedbackByQuestionId: Record<string, QuestionRevisionResult>;
    forgottenFactIdsByQuestionId: Record<string, string[]>;
    causeByQuestionId?: Record<string, import("../../lib/causes").Cause>;
    newFactDraftsByQuestionId: ActiveQuestionRevision["newFactDraftsByQuestionId"];
    now?: Date;
  },
): Promise<SessionRecord> {
  requireUserId(userId);
  const now = options.now ?? new Date();
  return database.transaction(
    "rw",
    [
      database.activeRevision,
      database.revisionPlans,
      database.sessions,
      database.questionReviews,
      database.questions,
      database.factCards,
      database.factReviews,
      database.questionFactLinks,
    ],
    async () => {
      const active = await database.activeRevision.get(userId);
      if (!active || active.kind !== "question_revision") {
        throw new Error("The active question revision session is unavailable.");
      }
      const plan = await database.revisionPlans.get(active.planId);
      if (!plan || plan.ownerUserId !== userId) {
        throw new Error("The active revision plan is unavailable.");
      }
      const planned = getPlannedSession(plan, active.plannedSessionId);
      const questions = await database.questions.bulkGet(active.questionIds);
      const facts = await database.factCards.toArray();
      const links = await database.questionFactLinks.toArray();
      const timeByQuestionId = { ...active.timeByQuestionId };
      if (active.questionStartedAt !== null) {
        const currentId = active.questionIds[active.currentQuestionIndex];
        if (currentId) {
          timeByQuestionId[currentId] =
            (timeByQuestionId[currentId] ?? 0) +
            Math.max(
              0,
              Math.min(now.getTime(), active.endsAt) -
                active.questionStartedAt,
            );
        }
      }
      const timedQuestionIds = active.questionIds.filter(
        (id) => (timeByQuestionId[id] ?? 0) > 0,
      );
      for (const id of timedQuestionIds) {
        if (!options.feedbackByQuestionId[id]) {
          throw new Error("Add an outcome for every question you attempted.");
        }
      }
      const questionRecords: QuestionReviewRecord[] = [];
      const factRecords: FactReviewRecord[] = [];
      const updatedQuestions = new Map<string, QuestionCard>();
      const updatedFacts = new Map<string, FactCard>();
      const newFacts: FactCard[] = [];
      const newLinks: Array<{
        questionId: string;
        factId: string;
        ownerUserId: string;
        syncStatus: "pending";
        createdAt: string;
        updatedAt: string;
      }> = [];
      for (const questionId of timedQuestionIds) {
        const question = questions[active.questionIds.indexOf(questionId)];
        if (!question || question.ownerUserId !== userId || question.deletedAt) {
          throw new Error("A question in this revision session is unavailable.");
        }
        const result = options.feedbackByQuestionId[questionId];
        const cause = result === "wrong" || result === "couldnt_solve"
          ? options.causeByQuestionId?.[questionId]
          : undefined;
        if ((result === "wrong" || result === "couldnt_solve") && !cause) {
          throw new Error("Choose why this question went wrong before saving feedback.");
        }
        const forgottenIds =
          cause === "missing_fact"
            ? [...new Set(options.forgottenFactIdsByQuestionId[questionId] ?? [])]
            : [];
        const newFactDrafts =
          cause === "missing_fact"
            ? options.newFactDraftsByQuestionId[questionId] ?? []
            : [];
        if (cause === "missing_fact" && forgottenIds.length === 0 && newFactDrafts.length === 0) {
          throw new Error("Select a forgotten fact card or create one before continuing.");
        }
        const linkedFactIds = new Set(
          links
            .filter(
              (link) =>
                link.questionId === questionId &&
                !link.deletedAt &&
                link.ownerUserId === userId,
            )
            .map((link) => link.factId),
        );
        if (forgottenIds.some((id) => !linkedFactIds.has(id))) {
          throw new Error("Only explicitly linked facts can be marked forgotten.");
        }
        const reviewId = crypto.randomUUID();
        const reviewedAt = now.toISOString();
        questionRecords.push({
          id: reviewId,
          ownerUserId: userId,
          syncStatus: "pending",
          questionId,
          sessionId: active.sessionId,
          reviewedAt,
          result,
          cause,
          timeMs: timeByQuestionId[questionId],
          forgottenFactIds: forgottenIds,
          updatedAt: reviewedAt,
        });
        const intervalDays = getQuestionRevisionIntervalAfter(
          question.revisionIntervalDays,
          result,
        );
        updatedQuestions.set(questionId, {
          ...question,
          revisionIntervalDays: intervalDays,
          revisionLastReviewedAt: reviewedAt,
          updatedAt: reviewedAt,
          syncStatus: "pending",
        });
        for (const factId of forgottenIds) {
          const fact = facts.find(
            (candidate) =>
              candidate.id === factId &&
              candidate.ownerUserId === userId &&
              !candidate.deletedAt,
          );
          if (!fact) throw new Error("A selected linked fact is unavailable.");
          const intervalDaysBefore =
            fact.revisionIntervalDays ?? undefined;
          const updatedFact: FactCard = {
            ...fact,
            stage: 0,
            revisionIntervalDays: 2,
            lastReviewedAt: reviewedAt,
            dueAt: new Date(now.getTime() + 2 * 86_400_000).toISOString(),
            lapses: fact.lapses + 1,
            reps: fact.reps + 1,
            updatedAt: reviewedAt,
            syncStatus: "pending",
          };
          updatedFacts.set(factId, updatedFact);
          factRecords.push({
            id: crypto.randomUUID(),
            ownerUserId: userId,
            syncStatus: "pending",
            factId,
            reviewedAt,
            outcome: "forgot",
            rating: "again",
            intervalDaysBefore: intervalDaysBefore ?? null,
            intervalDaysAfter: 2,
            stageBefore: fact.stage,
            stageAfter: 0,
            source: "question_revision",
            sessionId: active.sessionId,
            questionReviewId: reviewId,
            updatedAt: reviewedAt,
          });
        }
        for (const draft of newFactDrafts) {
          const createdFact = buildFactCardRecord(
            {
              subjectId: question.subjectId,
              chapterId: question.chapterId,
              topicIds: question.topicIds,
              kind: "fact",
              promptText: draft.promptText,
              contentText: draft.contentText,
            },
            { userId },
          );
          const fact: FactCard = {
            ...createdFact,
            revisionIntervalDays: 2,
            lastReviewedAt: reviewedAt,
            dueAt: new Date(now.getTime() + 2 * 86_400_000).toISOString(),
            reps: 1,
            lapses: 1,
            updatedAt: reviewedAt,
            syncStatus: "pending",
          };
          newFacts.push(fact);
          newLinks.push({
            questionId,
            factId: fact.id,
            ownerUserId: userId,
            syncStatus: "pending",
            createdAt: reviewedAt,
            updatedAt: reviewedAt,
          });
          factRecords.push({
            id: crypto.randomUUID(),
            ownerUserId: userId,
            syncStatus: "pending",
            factId: fact.id,
            reviewedAt,
            outcome: "forgot",
            rating: "again",
            intervalDaysBefore: null,
            intervalDaysAfter: 2,
            stageBefore: 0,
            stageAfter: 0,
            source: "question_revision",
            sessionId: active.sessionId,
            questionReviewId: reviewId,
            updatedAt: reviewedAt,
          });
        }
        if (newFactDrafts.length > 0) {
          questionRecords[questionRecords.length - 1].forgottenFactIds.push(
            ...newFacts.slice(-newFactDrafts.length).map((fact) => fact.id),
          );
        }
      }
      const rightCount = questionRecords.filter(
        (record) => record.result === "right" || record.result === "right_slow",
      ).length;
      const wrongCount = questionRecords.filter(
        (record) => record.result === "wrong",
      ).length;
      const couldntSolveCount = questionRecords.filter(
        (record) => record.result === "couldnt_solve",
      ).length;
      const startedAt = new Date(active.startedAt).toISOString();
      const endedAt = now.toISOString();
      const totalTimeMs = timedQuestionIds.reduce(
        (total, id) => total + timeByQuestionId[id],
        0,
      );
      const questionActivitySegments = [
        ...(active.activitySegments ?? []),
        ...(active.activeSegmentStartedAt == null || active.activeSegmentStartedAt === undefined
          ? []
          : [{ startedAt: active.activeSegmentStartedAt, endedAt: Math.min(now.getTime(), active.endsAt) }]),
      ].filter((segment) => segment.endedAt > segment.startedAt);
      if (questionActivitySegments.length === 0 && totalTimeMs > 0) {
        questionActivitySegments.push({
          startedAt: active.startedAt,
          endedAt: Math.min(active.startedAt + totalTimeMs, active.endsAt),
        });
      }
      const record: SessionRecord = {
        ...makeSessionRecord({
          ...active,
          activitySegments: questionActivitySegments,
          activeSegmentStartedAt: null,
        }, planned, startedAt, endedAt),
        feedbackSubmittedAt: endedAt,
        status: options.endedEarly ? "ended_early" : "completed",
        rightCount,
        wrongCount,
        couldntSolveCount,
        timedQuestionCount: timedQuestionIds.length,
        activeTimeMs: totalTimeMs,
        avgTimePerQuestionMs:
          timedQuestionIds.length > 0
            ? Math.round(totalTimeMs / timedQuestionIds.length)
            : null,
      };
      await database.questionReviews.bulkAdd(questionRecords);
      if (factRecords.length) await database.factReviews.bulkAdd(factRecords);
      for (const question of updatedQuestions.values()) {
        await database.questions.put(question);
      }
      for (const fact of updatedFacts.values()) {
        await database.factCards.put(fact);
      }
      if (newFacts.length) await database.factCards.bulkAdd(newFacts);
      if (newLinks.length) await database.questionFactLinks.bulkAdd(newLinks);
      await database.sessions.add(record);
      await database.revisionPlans.update(plan.id, {
        sessions: plan.sessions.map((session) =>
          session.id === planned.id
            ? { ...session, status: "completed", completedSessionId: record.id }
            : session,
        ),
      });
      await database.activeRevision.delete(userId);
      return record;
    },
  );
}

export async function submitFactRevision(
  userId: string,
  options: {
    ratingsByFactId: Record<string, FactRevisionRating>;
    now?: Date;
  },
): Promise<SessionRecord> {
  requireUserId(userId);
  const now = options.now ?? new Date();
  return database.transaction(
    "rw",
    [
      database.activeRevision,
      database.revisionPlans,
      database.sessions,
      database.factReviews,
      database.factCards,
    ],
    async () => {
      const active = await database.activeRevision.get(userId);
      if (!active || active.kind !== "fact_revision") {
        throw new Error("The active fact revision session is unavailable.");
      }
      const plan = await database.revisionPlans.get(active.planId);
      if (!plan || plan.ownerUserId !== userId) {
        throw new Error("The active revision plan is unavailable.");
      }
      const planned = getPlannedSession(plan, active.plannedSessionId);
      const ratings = { ...active.ratingsByFactId, ...options.ratingsByFactId };
      const facts = await database.factCards.bulkGet(active.factIds);
      const reviewedAt = now.toISOString();
      const records: FactReviewRecord[] = [];
      const updates: FactCard[] = [];
      for (let index = 0; index < active.factIds.length; index += 1) {
        const factId = active.factIds[index];
        const rating = ratings[factId];
        if (!rating) throw new Error("Rate every fact before completing the session.");
        const fact = facts[index];
        if (!fact || fact.ownerUserId !== userId || fact.deletedAt) {
          throw new Error("A fact card in this revision session is unavailable.");
        }
        const previousReviews = await database.factReviews
          .where("factId")
          .equals(factId)
          .toArray();
        const previousReview = previousReviews
          .filter((review) => review.ownerUserId === userId)
          .sort((left, right) => left.reviewedAt.localeCompare(right.reviewedAt))
          .at(-1);
        const intervalDaysBefore =
          fact.revisionIntervalDays ??
          previousReview?.intervalDaysAfter ??
          2;
        const intervalDaysAfter = getFactRevisionIntervalAfter(
          intervalDaysBefore,
          rating,
        );
        const stageAfter =
          rating === "again"
            ? 0
            : rating === "hard"
              ? fact.stage
              : fact.stage + 1;
        const recordId = crypto.randomUUID();
        records.push({
          id: recordId,
          ownerUserId: userId,
          syncStatus: "pending",
          factId,
          reviewedAt,
          outcome: rating === "again" ? "forgot" : "recalled",
          rating,
          intervalDaysBefore,
          intervalDaysAfter,
          stageBefore: fact.stage,
          stageAfter,
          source: "fact_revision",
          sessionId: active.sessionId,
          updatedAt: reviewedAt,
        });
        updates.push({
          ...fact,
          stage: stageAfter,
          revisionIntervalDays: intervalDaysAfter,
          dueAt: new Date(
            now.getTime() + intervalDaysAfter * 86_400_000,
          ).toISOString(),
          reps: fact.reps + 1,
          lapses: fact.lapses + (rating === "again" ? 1 : 0),
          lastReviewedAt: reviewedAt,
          updatedAt: reviewedAt,
          syncStatus: "pending",
        });
      }
      const startedAt = new Date(active.startedAt).toISOString();
      const endedAt = now.toISOString();
      const activitySegments = [
        ...active.activitySegments,
        ...(active.activeSegmentStartedAt === null
          ? []
          : [{ startedAt: active.activeSegmentStartedAt, endedAt: now.getTime() }]),
      ].filter((segment) => segment.endedAt > segment.startedAt);
      const activeTimeMs = activitySegments.reduce(
        (total, segment) => total + segment.endedAt - segment.startedAt,
        0,
      );
      const record: SessionRecord = {
        ...makeSessionRecord(active, planned, startedAt, endedAt),
        feedbackSubmittedAt: endedAt,
        activitySegments: activitySegments.map((segment) => ({
          startedAt: new Date(segment.startedAt).toISOString(),
          endedAt: new Date(segment.endedAt).toISOString(),
        })),
        activeTimeMs,
      };
      await database.factReviews.bulkAdd(records);
      await database.factCards.bulkPut(updates);
      await database.sessions.add(record);
      await database.revisionPlans.update(plan.id, {
        sessions: plan.sessions.map((session) =>
          session.id === planned.id
            ? { ...session, status: "completed", completedSessionId: record.id }
            : session,
        ),
      });
      await database.activeRevision.delete(userId);
      return record;
    },
  );
}

export async function discardActiveRevision(userId: string): Promise<void> {
  await database.activeRevision.delete(userId);
}
