import type { User } from "@supabase/supabase-js";
import {
  database,
  type AttemptRecord,
  type ChapterThresholdRecord,
  type LocalImageRecord,
  type SessionRecord,
} from "./database";
import type { SessionChapterSelection } from "./features/practice/types";
import type {
  FactCard,
  FactReviewRecord,
  QuestionCard,
  QuestionFactLink,
} from "./features/cards/types";
import type { QuestionReviewRecord } from "./features/revision/types";
import { supabase } from "./supabase";
import { syncStudySchedule } from "./features/study-interval/studyIntervalRepository";
import { getChapter, getSubject } from "./syllabus";

const CLOUD_SESSION_PAGE_SIZE = 500;

type CloudSession = {
  id: string;
  user_id: string;
  subject_id: string | null;
  subject_name: string;
  chapter_id: string | null;
  chapter_name: string;
  selected_chapters: Array<{ subject_id: string; chapter_id: string }> | null;
  syllabus_exam: string | null;
  started_at: string;
  ended_at: string;
  activity_segments: Array<{ started_at: string; ended_at: string }> | null;
  feedback_submitted_at: string | null;
  planned_duration_minutes: number;
  status: "completed" | "ended_early";
  session_kind: "practice" | "question_revision" | "fact_revision";
  right_count: number;
  wrong_count: number;
  couldnt_solve_count: number;
  timed_question_count: number;
  active_time_ms: number | string;
  avg_time_per_question_ms: number | string | null;
};

type CloudAttempt = {
  id: string;
  user_id: string;
  session_id: string;
  subject_id: string | null;
  chapter_id: string | null;
  question_id: string | null;
  time_ms: number | string;
  result: AttemptRecord["result"];
  cause: AttemptRecord["cause"] | null;
  slip_subtype: AttemptRecord["slipSubtype"] | null;
  topic_ids: string[];
  note: string | null;
  created_at: string;
  updated_at: string;
};

type CloudWeakTopic = {
  session_id: string;
  subject_id: string | null;
  chapter_id: string | null;
  topic_id: string;
  topic_name: string;
  question_count: number;
};

type CloudQuestion = {
  id: string;
  user_id: string;
  subject_id: string;
  chapter_id: string;
  topic_ids: string[];
  difficulty: "easy" | "medium" | "hard" | null;
  prompt_text: string | null;
  prompt_image_id: string | null;
  solution_text: string | null;
  solution_image_id: string | null;
  solution_image_ids: string[];
  smarter_approach_text: string | null;
  smarter_approach_image_id: string | null;
  key_insight: string | null;
  times_seen: number;
  last_seen_at: string | null;
  priority_boost: number;
  boost_updated_at: string | null;
  revision_interval_days: number | string | null;
  revision_last_reviewed_at: string | null;
  created_from_attempt_id: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

type CloudFactCard = {
  id: string;
  user_id: string;
  subject_id: string;
  chapter_id: string;
  topic_ids: string[];
  kind: FactCard["kind"];
  prompt_text: string | null;
  prompt_image_id: string | null;
  content_text: string | null;
  content_image_id: string | null;
  wrong_belief: string | null;
  stage: number;
  due_at: string;
  reps: number;
  lapses: number;
  last_reviewed_at: string | null;
  revision_interval_days: number | string | null;
  created_from_attempt_id: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

type CloudQuestionFactLink = {
  question_id: string;
  fact_id: string;
  user_id: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

type CloudFactReview = {
  id: string;
  user_id: string;
  fact_id: string;
  reviewed_at: string;
  outcome: FactReviewRecord["outcome"];
  stage_before: number;
  stage_after: number;
  source: FactReviewRecord["source"];
  attempt_id: string | null;
  rating: FactReviewRecord["rating"] | null;
  interval_days_before: number | string | null;
  interval_days_after: number | string | null;
  session_id: string | null;
  question_review_id: string | null;
  updated_at: string;
};

type CloudQuestionReview = {
  id: string;
  user_id: string;
  question_id: string;
  session_id: string;
  reviewed_at: string;
  result: QuestionReviewRecord["result"];
  cause: QuestionReviewRecord["cause"] | null;
  time_ms: number | string | null;
  forgotten_fact_ids: string[];
  updated_at: string;
};

type CloudImage = {
  id: string;
  user_id: string;
  provider: string;
  remote_id: string;
  mime: string;
  width: number;
  height: number;
  bytes: number;
  status: string;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

function toCloudImage(record: LocalImageRecord) {
  return {
    id: record.id,
    user_id: record.ownerUserId ?? null,
    provider: "drive",
    remote_id: record.remoteId!,
    mime: record.mime,
    width: record.width,
    height: record.height,
    bytes: record.bytes,
    status: record.status,
    last_error: record.lastError ?? null,
    created_at: record.createdAt,
    updated_at: record.createdAt,
  };
}

function fromCloudImage(row: CloudImage): LocalImageRecord {
  return {
    id: row.id,
    ownerUserId: row.user_id,
    syncStatus: "synced",
    status: row.status as LocalImageRecord["status"],
    remoteId: row.remote_id ?? undefined,
    mime: row.mime,
    width: row.width,
    height: row.height,
    bytes: row.bytes,
    attempts: 0,
    lastError: row.last_error ?? undefined,
    createdAt: row.created_at,
  };
}

type CloudChapterThreshold = {
  id: string;
  user_id: string;
  chapter_id: string;
  threshold: number;
  updated_at: string;
};

function toCloudChapterThreshold(
  record: ChapterThresholdRecord,
): CloudChapterThreshold {
  return {
    id: record.id,
    user_id: record.ownerUserId,
    chapter_id: record.chapterId,
    threshold: record.threshold,
    updated_at: record.updatedAt,
  };
}

function fromCloudChapterThreshold(
  row: CloudChapterThreshold,
): ChapterThresholdRecord {
  return {
    id: row.id,
    ownerUserId: row.user_id,
    chapterId: row.chapter_id,
    threshold: row.threshold,
    updatedAt: row.updated_at,
    syncStatus: "synced",
  };
}

type CloudCardTable =
  | "attempts"
  | "questions"
  | "fact_cards"
  | "question_fact_links"
  | "fact_reviews"
  | "question_reviews"
  | "images";

function requireSupabase() {
  if (!supabase) {
    throw new Error(
      "Supabase is not configured. Add the project URL and publishable key to .env.local, then restart the dev server.",
    );
  }
  return supabase;
}

async function pullCardRows<T>(
  table: CloudCardTable,
  userId: string,
): Promise<T[]> {
  const client = requireSupabase();
  const rows: T[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await client
      .from(table)
      .select("*")
      .eq("user_id", userId)
      .order("updated_at")
      .range(offset, offset + 499);
    if (error) {
      throw new Error(`Could not load ${table}: ${error.message}`);
    }
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < 500) return rows;
  }
}

function toCloudSession(
  record: SessionRecord,
  attempts: AttemptRecord[] = [],
) {
  // Keep invalid-question attempts in the attempt history, but never include
  // them in the valid timed-question count or average-time calculation.
  const validAttempts = attempts.filter(
    (attempt) => attempt.result !== "wrong_question",
  );
  const hasAttemptDetails = attempts.length > 0;
  const timedQuestionCount =
    record.rightCount + record.wrongCount + record.couldntSolveCount;
  const activeTimeMs = hasAttemptDetails
    ? validAttempts.reduce((total, attempt) => total + attempt.timeMs, 0)
    : record.activeTimeMs;
  const selectedChapters = record.selectedChapters ??
    (record.subjectId && record.chapterId
      ? [{ subjectId: record.subjectId, chapterId: record.chapterId }]
      : []);
  return {
    id: record.id,
    subject_id: record.subjectId ?? null,
    subject_name: record.subject,
    chapter_id: record.chapterId ?? null,
    chapter_name: record.chapter,
    selected_chapters: selectedChapters.map((selection) => ({
      subject_id: selection.subjectId,
      chapter_id: selection.chapterId,
    })),
    syllabus_exam: record.syllabusExam ?? null,
    started_at: record.startedAt,
    ended_at: record.endedAt,
    activity_segments: (record.activitySegments ?? []).map((segment) => ({
      started_at: segment.startedAt,
      ended_at: segment.endedAt,
    })),
    feedback_submitted_at: record.feedbackSubmittedAt ?? null,
    // Supabase stores planned_duration_minutes as an integer. Older local
    // sessions may still contain fractional estimates, so normalize them at
    // the sync boundary without changing the locally stored session.
    planned_duration_minutes: Number.isFinite(record.plannedDurationMinutes)
      ? Math.max(0, Math.ceil(record.plannedDurationMinutes))
      : 0,
    status: record.status,
    session_kind: record.sessionKind ?? "practice",
    right_count: record.rightCount,
    wrong_count: record.wrongCount,
    couldnt_solve_count: record.couldntSolveCount,
    timed_question_count: timedQuestionCount,
    active_time_ms: activeTimeMs,
    avg_time_per_question_ms:
      timedQuestionCount > 0
        ? Math.round(activeTimeMs / timedQuestionCount)
        : null,
  };
}

function fromCloudSession(
  row: CloudSession,
  topics: CloudWeakTopic[],
): SessionRecord {
  const selectedChapters: SessionChapterSelection[] = (
    row.selected_chapters?.length
      ? row.selected_chapters
      : row.subject_id && row.chapter_id
        ? [{ subject_id: row.subject_id, chapter_id: row.chapter_id }]
        : []
  ).flatMap((selection) => {
    const subject = getSubject(selection.subject_id);
    const chapter = getChapter(selection.subject_id, selection.chapter_id);
    return subject && chapter
      ? [{ subjectId: subject.id, chapterId: chapter.id }]
      : [];
  });
  const subjectIds = selectedChapters.length > 0
    ? Array.from(new Set(selectedChapters.map((selection) => selection.subjectId)))
    : row.subject_id
      ? [row.subject_id]
      : [];
  return {
    id: row.id,
    ownerUserId: row.user_id,
    syncStatus: "synced",
    subject: row.subject_name,
    subjectId: row.subject_id ?? undefined,
    subjectIds,
    chapter: row.chapter_name,
    chapterId: row.chapter_id ?? undefined,
    selectedChapters,
    syllabusExam: row.syllabus_exam ?? undefined,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    ...(row.activity_segments?.length
      ? {
          activitySegments: row.activity_segments.map((segment) => ({
            startedAt: segment.started_at,
            endedAt: segment.ended_at,
          })),
        }
      : {}),
    ...(row.feedback_submitted_at ? { feedbackSubmittedAt: row.feedback_submitted_at } : {}),
    plannedDurationMinutes: row.planned_duration_minutes,
    status: row.status,
    sessionKind: row.session_kind ?? "practice",
    rightCount: row.right_count,
    wrongCount: row.wrong_count,
    couldntSolveCount: row.couldnt_solve_count,
    timedQuestionCount: row.timed_question_count,
    activeTimeMs: Number(row.active_time_ms),
    avgTimePerQuestionMs:
      row.avg_time_per_question_ms === null
        ? null
        : Number(row.avg_time_per_question_ms),
    weakTopics: topics
      .filter((topic) => topic.session_id === row.id)
      .map((topic) => ({
        topicId: topic.topic_id,
        topic: topic.topic_name,
        subjectId: topic.subject_id ?? undefined,
        chapterId: topic.chapter_id ?? undefined,
        questionCount: topic.question_count,
      })),
  };
}

function toCloudAttempt(attempt: AttemptRecord) {
  return {
    id: attempt.id,
    session_id: attempt.sessionId,
    subject_id: attempt.subjectId ?? null,
    chapter_id: attempt.chapterId ?? null,
    question_id: attempt.questionId ?? null,
    time_ms: attempt.timeMs,
    result: attempt.result,
    cause: attempt.cause ?? null,
    slip_subtype: attempt.slipSubtype ?? null,
    topic_ids: attempt.topicIds,
    note: attempt.note ?? null,
    created_at: attempt.createdAt,
    updated_at: attempt.updatedAt,
  };
}

function fromCloudAttempt(row: CloudAttempt): AttemptRecord {
  return {
    id: row.id,
    ownerUserId: row.user_id,
    sessionId: row.session_id,
    subjectId: row.subject_id ?? undefined,
    chapterId: row.chapter_id ?? undefined,
    questionId: row.question_id ?? undefined,
    timeMs: Number(row.time_ms),
    result: row.result,
    cause: row.cause ?? undefined,
    slipSubtype: row.slip_subtype ?? undefined,
    topicIds: row.topic_ids,
    note: row.note ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    syncStatus: "synced",
  };
}

function toCloudQuestion(card: QuestionCard) {
  return {
    id: card.id,
    subject_id: card.subjectId,
    chapter_id: card.chapterId,
    topic_ids: card.topicIds,
    difficulty: card.difficulty ?? null,
    prompt_text: card.promptText,
    prompt_image_id: card.promptImageId ?? null,
    solution_text: card.solutionText ?? null,
    solution_image_id: card.solutionImageId ?? null,
    solution_image_ids: card.solutionImageIds ?? (card.solutionImageId ? [card.solutionImageId] : []),
    smarter_approach_text: card.smarterApproachText ?? null,
    smarter_approach_image_id: card.smarterApproachImageId ?? null,
    key_insight: card.keyInsight ?? null,
    times_seen: card.timesSeen,
    last_seen_at: card.lastSeenAt ?? null,
    priority_boost: card.priorityBoost,
    boost_updated_at: card.boostUpdatedAt ?? null,
    revision_interval_days: card.revisionIntervalDays ?? null,
    revision_last_reviewed_at: card.revisionLastReviewedAt ?? null,
    created_from_attempt_id: card.createdFromAttemptId ?? null,
    created_at: card.createdAt,
    updated_at: card.updatedAt,
    deleted_at: card.deletedAt ?? null,
  };
}

function fromCloudQuestion(row: CloudQuestion): QuestionCard {
  return {
    id: row.id,
    ownerUserId: row.user_id,
    syncStatus: "synced",
    subjectId: row.subject_id,
    chapterId: row.chapter_id,
    topicIds: row.topic_ids,
    ...(row.difficulty ? { difficulty: row.difficulty } : {}),
    promptText: row.prompt_text ?? "",
    ...(row.prompt_image_id ? { promptImageId: row.prompt_image_id } : {}),
    ...(row.solution_text ? { solutionText: row.solution_text } : {}),
    ...(row.solution_image_id ? { solutionImageId: row.solution_image_id } : {}),
    solutionImageIds: row.solution_image_ids ?? (row.solution_image_id ? [row.solution_image_id] : []),
    ...(row.smarter_approach_text
      ? { smarterApproachText: row.smarter_approach_text }
      : {}),
    ...(row.smarter_approach_image_id
      ? { smarterApproachImageId: row.smarter_approach_image_id }
      : {}),
    ...(row.key_insight ? { keyInsight: row.key_insight } : {}),
    timesSeen: row.times_seen,
    ...(row.last_seen_at ? { lastSeenAt: row.last_seen_at } : {}),
    priorityBoost: row.priority_boost,
    ...(row.boost_updated_at ? { boostUpdatedAt: row.boost_updated_at } : {}),
    ...(row.revision_interval_days !== null
      ? { revisionIntervalDays: Number(row.revision_interval_days) }
      : {}),
    ...(row.revision_last_reviewed_at
      ? { revisionLastReviewedAt: row.revision_last_reviewed_at }
      : {}),
    ...(row.created_from_attempt_id
      ? { createdFromAttemptId: row.created_from_attempt_id }
      : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.deleted_at ? { deletedAt: row.deleted_at } : {}),
  };
}

function toCloudFactCard(card: FactCard) {
  return {
    id: card.id,
    subject_id: card.subjectId,
    chapter_id: card.chapterId,
    topic_ids: card.topicIds,
    kind: card.kind,
    prompt_text: card.promptText,
    prompt_image_id: card.promptImageId ?? null,
    content_text: card.contentText,
    content_image_id: card.contentImageId ?? null,
    wrong_belief: card.wrongBelief ?? null,
    stage: card.stage,
    due_at: card.dueAt,
    reps: card.reps,
    lapses: card.lapses,
    last_reviewed_at: card.lastReviewedAt ?? null,
    revision_interval_days: card.revisionIntervalDays ?? null,
    created_from_attempt_id: card.createdFromAttemptId ?? null,
    created_at: card.createdAt,
    updated_at: card.updatedAt,
    deleted_at: card.deletedAt ?? null,
  };
}

function fromCloudFactCard(row: CloudFactCard): FactCard {
  return {
    id: row.id,
    ownerUserId: row.user_id,
    syncStatus: "synced",
    subjectId: row.subject_id,
    chapterId: row.chapter_id,
    topicIds: row.topic_ids,
    kind: row.kind,
    promptText: row.prompt_text ?? "",
    ...(row.prompt_image_id ? { promptImageId: row.prompt_image_id } : {}),
    contentText: row.content_text ?? "",
    ...(row.content_image_id ? { contentImageId: row.content_image_id } : {}),
    ...(row.wrong_belief ? { wrongBelief: row.wrong_belief } : {}),
    stage: row.stage,
    dueAt: row.due_at,
    reps: row.reps,
    lapses: row.lapses,
    ...(row.last_reviewed_at ? { lastReviewedAt: row.last_reviewed_at } : {}),
    ...(row.revision_interval_days !== null
      ? { revisionIntervalDays: Number(row.revision_interval_days) }
      : {}),
    ...(row.created_from_attempt_id
      ? { createdFromAttemptId: row.created_from_attempt_id }
      : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.deleted_at ? { deletedAt: row.deleted_at } : {}),
  };
}

function toCloudQuestionFactLink(link: QuestionFactLink) {
  return {
    question_id: link.questionId,
    fact_id: link.factId,
    created_at: link.createdAt,
    updated_at: link.updatedAt,
    deleted_at: link.deletedAt ?? null,
  };
}

function fromCloudQuestionFactLink(
  row: CloudQuestionFactLink,
): QuestionFactLink {
  return {
    questionId: row.question_id,
    factId: row.fact_id,
    ownerUserId: row.user_id,
    syncStatus: "synced",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.deleted_at ? { deletedAt: row.deleted_at } : {}),
  };
}

function toCloudFactReview(review: FactReviewRecord) {
  return {
    id: review.id,
    fact_id: review.factId,
    reviewed_at: review.reviewedAt,
    outcome: review.outcome,
    stage_before: review.stageBefore,
    stage_after: review.stageAfter,
    source: review.source,
    attempt_id: review.attemptId ?? null,
    rating: review.rating ?? null,
    interval_days_before: review.intervalDaysBefore ?? null,
    interval_days_after: review.intervalDaysAfter ?? null,
    session_id: review.sessionId ?? null,
    question_review_id: review.questionReviewId ?? null,
    updated_at: review.updatedAt,
  };
}

function fromCloudFactReview(row: CloudFactReview): FactReviewRecord {
  return {
    id: row.id,
    ownerUserId: row.user_id,
    syncStatus: "synced",
    factId: row.fact_id,
    reviewedAt: row.reviewed_at,
    outcome: row.outcome,
    stageBefore: row.stage_before,
    stageAfter: row.stage_after,
    source: row.source,
    ...(row.attempt_id ? { attemptId: row.attempt_id } : {}),
    ...(row.rating ? { rating: row.rating } : {}),
    intervalDaysBefore:
      row.interval_days_before === null
        ? null
        : Number(row.interval_days_before),
    ...(row.interval_days_after !== null
      ? { intervalDaysAfter: Number(row.interval_days_after) }
      : {}),
    ...(row.session_id ? { sessionId: row.session_id } : {}),
    ...(row.question_review_id
      ? { questionReviewId: row.question_review_id }
      : {}),
    updatedAt: row.updated_at,
  };
}

function toCloudQuestionReview(review: QuestionReviewRecord) {
  return {
    id: review.id,
    question_id: review.questionId,
    session_id: review.sessionId,
    reviewed_at: review.reviewedAt,
    result: review.result,
    cause: review.cause ?? null,
    time_ms: review.timeMs,
    forgotten_fact_ids: review.forgottenFactIds,
    updated_at: review.updatedAt,
  };
}

function fromCloudQuestionReview(row: CloudQuestionReview): QuestionReviewRecord {
  return {
    id: row.id,
    ownerUserId: row.user_id,
    syncStatus: "synced",
    questionId: row.question_id,
    sessionId: row.session_id,
    reviewedAt: row.reviewed_at,
    result: row.result,
    cause: row.cause ?? undefined,
    timeMs: row.time_ms === null ? null : Number(row.time_ms),
    forgottenFactIds: row.forgotten_fact_ids ?? [],
    updatedAt: row.updated_at,
  };
}

function questionCardImageIds(card: QuestionCard): string[] {
  return [
    card.promptImageId,
    card.solutionImageId,
    ...(card.solutionImageIds ?? []),
    card.smarterApproachImageId,
  ].filter((id): id is string => Boolean(id));
}

function factCardImageIds(card: FactCard): string[] {
  return [card.promptImageId, card.contentImageId].filter(
    (id): id is string => Boolean(id),
  );
}

async function syncPendingCards(
  userId: string,
  unresolvedImageIds: Set<string>,
  onFactCardProgress?: (card: FactCard, status: "syncing" | "synced") => void,
) {
  const [questions, facts, links] = await Promise.all([
    database.questions.where("ownerUserId").equals(userId).toArray(),
    database.factCards.where("ownerUserId").equals(userId).toArray(),
    database.questionFactLinks.where("ownerUserId").equals(userId).toArray(),
  ]);
  const client = requireSupabase();
  // A card may sync only after every image row it references exists in cloud.
  // Other cards remain independent and can proceed in the same pass.
  const pendingQuestions = questions.filter(
    (row) =>
      row.syncStatus !== "synced" &&
      !questionCardImageIds(row).some((id) => unresolvedImageIds.has(id)),
  );
  // Fact-card content and photo backup are independent. If an unresolved
  // image has accompanying text, sync that text/card now and defer the image
  // reference. An image-only side must wait until its image exists in cloud.
  const pendingFacts = facts.filter((row) => {
    if (row.syncStatus === "synced") return false;
    const promptWaiting = Boolean(row.promptImageId && unresolvedImageIds.has(row.promptImageId));
    const contentWaiting = Boolean(row.contentImageId && unresolvedImageIds.has(row.contentImageId));
    return (!promptWaiting || Boolean(row.promptText.trim())) &&
      (!contentWaiting || Boolean(row.contentText.trim()));
  });

  for (const batchStart of Array.from(
    { length: Math.ceil(pendingQuestions.length / 100) },
    (_, index) => index * 100,
  )) {
    const pending = pendingQuestions.slice(batchStart, batchStart + 100);
    const { error } = await client.from("questions").upsert(
      pending.map((row) => ({ ...toCloudQuestion(row), user_id: userId })),
      { onConflict: "id" },
    );
    if (error) throw new Error(`Could not sync question cards: ${error.message}`);
    await Promise.all(
      pending.map((row) =>
        database.questions.where("id").equals(row.id).modify((current) => {
          if (current.updatedAt === row.updatedAt) current.syncStatus = "synced";
        }),
      ),
    );
  }
  for (const batchStart of Array.from(
    { length: Math.ceil(pendingFacts.length / 100) },
    (_, index) => index * 100,
  )) {
    const pending = pendingFacts.slice(batchStart, batchStart + 100);
    pending.filter((row) => !row.createdFromAttemptId).forEach((row) => onFactCardProgress?.(row, "syncing"));
    const deferredImageRefs = new Map<string, boolean>();
    const payload = pending.map((row) => {
      const cloudRow = { ...toCloudFactCard(row), user_id: userId };
      const deferPrompt = Boolean(row.promptImageId && unresolvedImageIds.has(row.promptImageId) && row.promptText.trim());
      const deferContent = Boolean(row.contentImageId && unresolvedImageIds.has(row.contentImageId) && row.contentText.trim());
      if (deferPrompt) cloudRow.prompt_image_id = null;
      if (deferContent) cloudRow.content_image_id = null;
      deferredImageRefs.set(row.id, deferPrompt || deferContent);
      return cloudRow;
    });
    const { error } = await client.from("fact_cards").upsert(
      payload,
      { onConflict: "id" },
    );
    if (error) throw new Error(`Could not sync fact cards: ${error.message}`);
    await Promise.all(
      pending.map((row) =>
        database.factCards.where("id").equals(row.id).modify((current) => {
          if (current.updatedAt === row.updatedAt) {
            current.syncStatus = "synced";
            current.imageSyncPending = deferredImageRefs.get(row.id) ?? false;
          }
        }),
      ),
    );
    const confirmed = await Promise.all(
      pending.map((row) => database.factCards.get(row.id)),
    );
    confirmed.forEach((card) => {
      if (card?.syncStatus === "synced" && !card.createdFromAttemptId) {
        onFactCardProgress?.(card, "synced");
      }
    });
  }
  const [syncedQuestions, syncedFacts] = await Promise.all([
    database.questions.where("ownerUserId").equals(userId)
      .filter((row) => row.syncStatus === "synced").toArray(),
    database.factCards.where("ownerUserId").equals(userId)
      .filter((row) => row.syncStatus === "synced").toArray(),
  ]);
  const syncedQuestionIds = new Set(syncedQuestions.map((row) => row.id));
  const syncedFactIds = new Set(syncedFacts.map((row) => row.id));
  const pendingLinks = links.filter(
    (row) =>
      row.syncStatus !== "synced" &&
      syncedQuestionIds.has(row.questionId) &&
      syncedFactIds.has(row.factId),
  );

  for (const batchStart of Array.from(
    { length: Math.ceil(pendingLinks.length / 100) },
    (_, index) => index * 100,
  )) {
    const pending = pendingLinks.slice(batchStart, batchStart + 100);
    const { error } = await client.from("question_fact_links").upsert(
      pending.map((row) => ({
        ...toCloudQuestionFactLink(row),
        user_id: userId,
      })),
      { onConflict: "question_id,fact_id" },
    );
    if (error) throw new Error(`Could not sync question/fact links: ${error.message}`);
    await Promise.all(
      pending.map((row) =>
        database.questionFactLinks
          .where("[questionId+factId]")
          .equals([row.questionId, row.factId])
          .modify((current) => {
            if (current.updatedAt === row.updatedAt) {
              current.syncStatus = "synced";
            }
          }),
      ),
    );
  }
}

async function syncPendingImages(userId: string): Promise<Set<string>> {
  const [questions, facts] = await Promise.all([
    database.questions.where("ownerUserId").equals(userId).toArray(),
    database.factCards.where("ownerUserId").equals(userId).toArray(),
  ]);
  const referencedImageIds = new Set<string>();
  questions.forEach((card) => {
    if (card.promptImageId) referencedImageIds.add(card.promptImageId);
    if (card.solutionImageId) referencedImageIds.add(card.solutionImageId);
    card.solutionImageIds?.forEach((id) => referencedImageIds.add(id));
    if (card.smarterApproachImageId) referencedImageIds.add(card.smarterApproachImageId);
  });
  facts.forEach((card) => {
    if (card.promptImageId) referencedImageIds.add(card.promptImageId);
    if (card.contentImageId) referencedImageIds.add(card.contentImageId);
  });
  // Never infer ownership for ownerless image rows from card references.
  // In a shared browser database, a reference alone cannot establish which
  // Measure account originally created the photo.
  const pending = await database.localImages
    .where("ownerUserId")
    .equals(userId)
    .filter((row) => row.syncStatus !== "synced" && typeof row.remoteId === "string" && row.remoteId.trim().length > 0)
    .toArray();
  const client = requireSupabase();
  for (let offset = 0; offset < pending.length; offset += 100) {
    const batch = pending
      .slice(offset, offset + 100)
      .filter((row) => typeof row.remoteId === "string" && row.remoteId.trim().length > 0);
    if (batch.length === 0) continue;
    const { error } = await client
      .from("images")
      .upsert(batch.map((row) => ({ ...toCloudImage(row), user_id: userId })), {
        onConflict: "id",
      });
    // A metadata-write failure keeps these images unresolved, but must not
    // prevent independent sessions or cards from syncing in this pass.
    if (error) continue;
    await Promise.all(
      batch.map((row) =>
        database.localImages.where("id").equals(row.id).modify((current) => {
          if (current.createdAt === row.createdAt) current.syncStatus = "synced";
        }),
      ),
    );
  }
  // Report unresolved images to the card-sync stage instead of failing the
  // entire account sync. Sessions and unrelated cards do not depend on Drive.
  const referencedIds = Array.from(referencedImageIds);
  const finalRows = await database.localImages.bulkGet(referencedIds);
  const unresolvedImageIds = new Set<string>();
  finalRows.forEach((row, index) => {
    if (!row || row.syncStatus !== "synced" || !row.remoteId) {
      unresolvedImageIds.add(referencedIds[index]);
    }
  });
  const ownedFacts = await database.factCards.where("ownerUserId").equals(userId).toArray();
  await Promise.all(ownedFacts.filter((card) =>
    card.imageSyncPending &&
    !factCardImageIds(card).some((id) => unresolvedImageIds.has(id)),
  ).map((card) => database.factCards.update(card.id, {
    syncStatus: "pending",
    imageSyncPending: false,
  })));
  return unresolvedImageIds;
}

export async function syncAccountSessions(
  user: User,
  onSessionProgress?: (record: SessionRecord, status: "syncing" | "synced") => void,
  onFactCardProgress?: (card: FactCard, status: "syncing" | "synced") => void,
): Promise<SessionRecord[]> {
  const client = requireSupabase();
  // The schedule is reconciled separately; offline failures leave its local copy intact.
  await syncStudySchedule(user.id);
  const unresolvedImageIds = await syncPendingImages(user.id);

  // Chapter thresholds are independent of sessions and cards. Push local
  // pending thresholds first, then pull the cloud version down so the
  // home screen can compute syllabus coverage from the latest values.
  const pendingThresholds = await database.chapterThresholds
    .where("ownerUserId")
    .equals(user.id)
    .filter((row: ChapterThresholdRecord) => row.syncStatus !== "synced")
    .toArray();
  for (const threshold of pendingThresholds) {
    const { error } = await client
      .from("chapter_thresholds")
      .upsert(
        { ...toCloudChapterThreshold(threshold), user_id: user.id },
        { onConflict: "id" },
      );
    if (error) throw new Error(`Could not sync a chapter threshold: ${error.message}`);
    await database.chapterThresholds.update(threshold.id, {
      syncStatus: "synced",
    });
  }
  const cloudThresholds = await client
    .from("chapter_thresholds")
    .select("id,user_id,chapter_id,threshold,updated_at")
    .eq("user_id", user.id);
  if (cloudThresholds.error) {
    throw new Error(`Could not load chapter thresholds: ${cloudThresholds.error.message}`);
  }
  const pulledThresholds = (cloudThresholds.data ?? []).map(fromCloudChapterThreshold);
  if (pulledThresholds.length > 0) {
    await database.transaction("rw", database.chapterThresholds, async () => {
      const localRows = await database.chapterThresholds.bulkGet(
        pulledThresholds.map((row) => row.id),
      );
      await database.chapterThresholds.bulkPut(
        pulledThresholds.filter(
          (_, index) =>
            !localRows[index] || localRows[index].syncStatus === "synced",
        ),
      );
    });
  }

  await syncPendingCards(user.id, unresolvedImageIds, onFactCardProgress);
  const localRecords = await database.sessions.toArray();
  const pendingRecords = localRecords.filter(
    (record) =>
      record.ownerUserId === user.id && record.syncStatus !== "synced",
  );

  for (const record of pendingRecords) {
    onSessionProgress?.(record, "syncing");
    const weakTopics = record.weakTopics.map((topic) => ({
      subject_id: topic.subjectId ?? record.subjectId ?? null,
      chapter_id: topic.chapterId ?? record.chapterId ?? null,
      topic_id: topic.topicId,
      topic_name: topic.topic,
      question_count: topic.questionCount,
    }));
    // Session summaries are independent of question cards and photo uploads.
    // Attempts sync separately below, after their referenced question exists.
    const { error } = await client.rpc("upsert_session_with_attempts", {
      p_session: toCloudSession(record),
      p_attempts: [],
      p_weak_topics: weakTopics,
    });
    if (error) {
      throw new Error(`Could not sync a session: ${error.message}`);
    }
    if (record.activitySegments?.length) {
      const { error: segmentsError } = await client
        .from("sessions")
        .update({
          activity_segments: record.activitySegments.map((segment) => ({
            started_at: segment.startedAt,
            ended_at: segment.endedAt,
          })),
        })
        .eq("id", record.id)
        .eq("user_id", user.id);
      if (segmentsError) {
        throw new Error(`Could not sync revision activity intervals: ${segmentsError.message}`);
      }
    }
    if (record.feedbackSubmittedAt) {
      const { error: timestampError } = await client.from("sessions")
        .update({ feedback_submitted_at: record.feedbackSubmittedAt })
        .eq("id", record.id)
        .eq("user_id", user.id);
      if (timestampError) throw new Error(`Could not sync the feedback submission timestamp: ${timestampError.message}`);
    }
    await database.sessions.update(record.id, { syncStatus: "synced" });
    onSessionProgress?.({ ...record, syncStatus: "synced" }, "synced");
  }

  const [ownedQuestions, ownedFacts, ownedSessions, ownedQuestionReviews] =
    await Promise.all([
      database.questions.where("ownerUserId").equals(user.id).toArray(),
      database.factCards.where("ownerUserId").equals(user.id).toArray(),
      database.sessions.where("ownerUserId").equals(user.id).toArray(),
      database.questionReviews.where("ownerUserId").equals(user.id).toArray(),
    ]);
  const ownedQuestionFactLinks = await database.questionFactLinks
    .where("ownerUserId")
    .equals(user.id)
    .toArray();
  const syncedQuestionIds = new Set(
    ownedQuestions.filter((row) => row.syncStatus === "synced").map((row) => row.id),
  );
  const syncedFactIds = new Set(
    ownedFacts.filter((row) => row.syncStatus === "synced").map((row) => row.id),
  );
  const syncedSessionIds = new Set(
    ownedSessions.filter((row) => row.syncStatus === "synced").map((row) => row.id),
  );
  const syncedQuestionReviewIds = new Set(
    ownedQuestionReviews
      .filter((row) => row.syncStatus === "synced")
      .map((row) => row.id),
  );
  const pendingQuestionReviews = ownedQuestionReviews.filter((row) => {
    if (
      row.syncStatus === "synced" ||
      !syncedQuestionIds.has(row.questionId) ||
      !syncedSessionIds.has(row.sessionId)
    ) {
      return false;
    }

    // RLS requires every forgotten fact to exist in the cloud and remain
    // actively linked to this question. Keep the review pending until those
    // dependencies have synced; never bypass the database policy.
    return (row.forgottenFactIds ?? []).every((factId) =>
      syncedFactIds.has(factId) &&
      ownedQuestionFactLinks.some(
        (link) =>
          link.questionId === row.questionId &&
          link.factId === factId &&
          link.syncStatus === "synced" &&
          !link.deletedAt,
      ),
    );
  });
  for (let offset = 0; offset < pendingQuestionReviews.length; offset += 100) {
    const batch = pendingQuestionReviews.slice(offset, offset + 100);
    const { error } = await client.from("question_reviews").upsert(
      batch.map((row) => ({ ...toCloudQuestionReview(row), user_id: user.id })),
      { onConflict: "id" },
    );
    if (error) {
      throw new Error(`Could not sync question revision reviews: ${error.message}`);
    }
    await Promise.all(
      batch.map((row) =>
        database.questionReviews.where("id").equals(row.id).modify((current) => {
          if (current.updatedAt === row.updatedAt) current.syncStatus = "synced";
        }),
      ),
    );
    batch.forEach((row) => syncedQuestionReviewIds.add(row.id));
  }

  const ownedFactReviews = await database.factReviews
    .where("ownerUserId")
    .equals(user.id)
    .toArray();
  const pendingFactReviews = ownedFactReviews.filter(
    (row) =>
      row.syncStatus !== "synced" &&
      syncedFactIds.has(row.factId) &&
      (!row.sessionId || syncedSessionIds.has(row.sessionId)) &&
      (!row.questionReviewId || syncedQuestionReviewIds.has(row.questionReviewId)),
  );
  for (let offset = 0; offset < pendingFactReviews.length; offset += 100) {
    const batch = pendingFactReviews.slice(offset, offset + 100);
    const { error } = await client.from("fact_reviews").upsert(
      batch.map((row) => ({ ...toCloudFactReview(row), user_id: user.id })),
      { onConflict: "id" },
    );
    if (error) throw new Error(`Could not sync fact reviews: ${error.message}`);
    await Promise.all(
      batch.map((row) =>
        database.factReviews.where("id").equals(row.id).modify((current) => {
          if (current.updatedAt === row.updatedAt) current.syncStatus = "synced";
        }),
      ),
    );
  }

  const allPendingAttempts = await database.attempts
    .where("ownerUserId")
    .equals(user.id)
    .filter((attempt) => attempt.syncStatus !== "synced")
    .toArray();
  // attempts.question_id has a foreign key to questions. Keep only attempts
  // whose linked question card is already present in cloud.
  const pendingAttempts = (await Promise.all(
    allPendingAttempts.map(async (attempt) => {
      if (!attempt.questionId) return attempt;
      const question = await database.questions.get(attempt.questionId);
      return question?.syncStatus === "synced" ? attempt : null;
    }),
  )).filter((attempt): attempt is AttemptRecord => Boolean(attempt));
  for (let offset = 0; offset < pendingAttempts.length; offset += 100) {
    const batch = pendingAttempts.slice(offset, offset + 100);
    const { error } = await client.from("attempts").upsert(
      batch.map((attempt) => ({
        ...toCloudAttempt(attempt),
        user_id: user.id,
      })),
      { onConflict: "id" },
    );
    if (error) throw new Error(`Could not sync attempts: ${error.message}`);
    await Promise.all(
      batch.map((attempt) =>
        database.attempts.where("id").equals(attempt.id).modify((current) => {
          if (current.updatedAt === attempt.updatedAt) {
            current.syncStatus = "synced";
          }
        }),
      ),
    );
  }

  const cloudSessions: CloudSession[] = [];
  for (let offset = 0; ; offset += CLOUD_SESSION_PAGE_SIZE) {
    const { data, error } = await client
      .from("sessions")
      .select(
        "id,user_id,subject_id,subject_name,chapter_id,chapter_name,selected_chapters,syllabus_exam,started_at,ended_at,activity_segments,feedback_submitted_at,planned_duration_minutes,status,session_kind,right_count,wrong_count,couldnt_solve_count,timed_question_count,active_time_ms,avg_time_per_question_ms",
      )
      .eq("user_id", user.id)
      .order("started_at", { ascending: false })
      .order("id", { ascending: true })
      .range(offset, offset + CLOUD_SESSION_PAGE_SIZE - 1);
    if (error) {
      const message = error.message.includes(
        "column sessions.activity_segments does not exist",
      )
        ? "The Supabase project is missing migration 20261201090000_revision_module_v1.sql. Apply it, then retry sync."
        : error.message;
      throw new Error(`Could not load cloud sessions: ${message}`);
    }
    const page = (data ?? []) as CloudSession[];
    cloudSessions.push(...page);
    if (page.length < CLOUD_SESSION_PAGE_SIZE) break;
  }

  const cloudTopics: CloudWeakTopic[] = [];
  for (let offset = 0; offset < cloudSessions.length; offset += 100) {
    const sessionIds = cloudSessions
      .slice(offset, offset + 100)
      .map((record) => record.id);
    const { data, error } = await client
      .from("session_weak_topics")
      .select("session_id,subject_id,chapter_id,topic_id,topic_name,question_count")
      .in("session_id", sessionIds);
    if (error) {
      throw new Error(`Could not load cloud weak topics: ${error.message}`);
    }
    cloudTopics.push(...((data ?? []) as CloudWeakTopic[]));
  }

  const records = cloudSessions.map((row) => fromCloudSession(row, cloudTopics));
  if (records.length > 0) {
    await database.sessions.bulkPut(records);
  }

  const cloudAttempts = await pullCardRows<CloudAttempt>("attempts", user.id);
  if (cloudAttempts.length > 0) {
    const pulledAttempts = cloudAttempts.map(fromCloudAttempt);
    await database.transaction("rw", database.attempts, async () => {
      const localAttempts = await database.attempts.bulkGet(
        pulledAttempts.map((attempt) => attempt.id),
      );
      await database.attempts.bulkPut(
        pulledAttempts.filter(
          (_, index) =>
            !localAttempts[index] ||
            localAttempts[index].syncStatus === "synced",
        ),
      );
    });
  }

  const [questionRows, factRows, linkRows, reviewRows, questionReviewRows] =
    await Promise.all([
    pullCardRows<CloudQuestion>("questions", user.id),
    pullCardRows<CloudFactCard>("fact_cards", user.id),
    pullCardRows<CloudQuestionFactLink>("question_fact_links", user.id),
    pullCardRows<CloudFactReview>("fact_reviews", user.id),
    pullCardRows<CloudQuestionReview>("question_reviews", user.id),
  ]);

  const pulledQuestions = questionRows.map(fromCloudQuestion);
  const pulledFacts = factRows.map(fromCloudFactCard);
  const pulledLinks = linkRows.map(fromCloudQuestionFactLink);
  const pulledReviews = reviewRows.map(fromCloudFactReview);
  const pulledQuestionReviews = questionReviewRows.map(fromCloudQuestionReview);
  await Promise.all([
    database.transaction("rw", database.questions, async () => {
      const localRows = await database.questions.bulkGet(
        pulledQuestions.map((row) => row.id),
      );
      await database.questions.bulkPut(
        pulledQuestions.filter(
          (_, index) =>
            !localRows[index] || localRows[index].syncStatus === "synced",
        ),
      );
    }),
    database.transaction("rw", database.factCards, async () => {
      const localRows = await database.factCards.bulkGet(
        pulledFacts.map((row) => row.id),
      );
      const mergedFacts = pulledFacts.map((cloudCard, index) => {
        const localCard = localRows[index];
        if (!localCard || !localCard.imageSyncPending) return cloudCard;

        // A null image reference in the cloud can be an intentional temporary
        // omission: text was synced while its photo was still uploading. Do
        // not let that partial cloud row erase the only local reference.
        const promptImageId =
          cloudCard.promptImageId ?? localCard.promptImageId;
        const contentImageId =
          cloudCard.contentImageId ?? localCard.contentImageId;
        const keptDeferredImage =
          (!cloudCard.promptImageId && Boolean(localCard.promptImageId)) ||
          (!cloudCard.contentImageId && Boolean(localCard.contentImageId));

        return {
          ...cloudCard,
          ...(promptImageId ? { promptImageId } : {}),
          ...(contentImageId ? { contentImageId } : {}),
          syncStatus: keptDeferredImage ? "pending" as const : cloudCard.syncStatus,
          imageSyncPending: keptDeferredImage,
        };
      });
      await database.factCards.bulkPut(
        mergedFacts.filter(
          (_, index) =>
            !localRows[index] ||
            localRows[index].syncStatus === "synced" ||
            localRows[index].imageSyncPending,
        ),
      );
    }),
    database.transaction("rw", database.questionFactLinks, async () => {
      const localRows = await database.questionFactLinks.bulkGet(
        pulledLinks.map((row) => [row.questionId, row.factId]),
      );
      await database.questionFactLinks.bulkPut(
        pulledLinks.filter(
          (_, index) =>
            !localRows[index] || localRows[index].syncStatus === "synced",
        ),
      );
    }),
    database.transaction("rw", database.factReviews, async () => {
      const localRows = await database.factReviews.bulkGet(
        pulledReviews.map((row) => row.id),
      );
      await database.factReviews.bulkPut(
        pulledReviews.filter(
          (_, index) =>
            !localRows[index] || localRows[index].syncStatus === "synced",
        ),
      );
    }),
    database.transaction("rw", database.questionReviews, async () => {
      const localRows = await database.questionReviews.bulkGet(
        pulledQuestionReviews.map((row) => row.id),
      );
      await database.questionReviews.bulkPut(
        pulledQuestionReviews.filter(
          (_, index) =>
            !localRows[index] || localRows[index].syncStatus === "synced",
        ),
      );
    }),
  ]);

  const cloudImages = await pullCardRows<CloudImage>("images", user.id);
  if (cloudImages.length > 0) {
    const pulledImages = cloudImages.map(fromCloudImage);
    await database.transaction("rw", database.localImages, async () => {
      const localRows = await database.localImages.bulkGet(
        pulledImages.map((row) => row.id),
      );
      await database.localImages.bulkPut(
        pulledImages.filter(
          (_, index) =>
            !localRows[index] || localRows[index].syncStatus === "synced",
        ),
      );
    });
  }

  const retainedIds = new Set(records.map((record) => record.id));
  const expiredSessions = await database.sessions
    .where("ownerUserId")
    .equals(user.id)
    .filter(
      (record) =>
        record.syncStatus === "synced" && !retainedIds.has(record.id),
    )
    .toArray();
  if (expiredSessions.length > 0) {
    const expiredIds = expiredSessions.map((record) => record.id);
    await database.transaction("rw", database.sessions, database.attempts, async () => {
      await database.sessions.bulkDelete(expiredIds);
      await database.attempts.where("sessionId").anyOf(expiredIds).delete();
    });
  }
  return records;
}

export async function assignLocalSessionsToUser(userId: string) {
  await database.transaction(
    "rw",
    [
      database.sessions,
      database.attempts,
      database.questions,
      database.factCards,
      database.questionFactLinks,
      database.factReviews,
      database.questionReviews,
      database.localImages,
    ],
    async () => {
      await database.sessions.toCollection().modify((record) => {
        if (!record.ownerUserId) {
          record.ownerUserId = userId;
          record.syncStatus = "pending";
        }
      });
      await database.attempts.toCollection().modify((attempt) => {
        if (!attempt.ownerUserId) {
          attempt.ownerUserId = userId;
          attempt.syncStatus = "pending";
        }
      });
      await database.questions.toCollection().modify((card) => {
        if (!card.ownerUserId) {
          card.ownerUserId = userId;
          card.syncStatus = "pending";
        }
      });
      await database.factCards.toCollection().modify((card) => {
        if (!card.ownerUserId) {
          card.ownerUserId = userId;
          card.syncStatus = "pending";
        }
      });
      await database.questionFactLinks.toCollection().modify((link) => {
        if (!link.ownerUserId) {
          link.ownerUserId = userId;
          link.syncStatus = "pending";
        }
      });
      await database.factReviews.toCollection().modify((review) => {
        if (!review.ownerUserId) {
          review.ownerUserId = userId;
          review.syncStatus = "pending";
        }
      });
      await database.questionReviews.toCollection().modify((review) => {
        if (!review.ownerUserId) {
          review.ownerUserId = userId;
          review.syncStatus = "pending";
        }
      });
      // Image ownership is intentionally not inferred during bulk import.
      // Ownerless legacy images are ambiguous in a shared browser database;
      // keep them local until their ownership can be established safely.
    },
  );
}
