import type { SessionRecord } from "../database";
import type { SyllabusChapter } from "../syllabus";

export const HALF_LIFE_DAYS = 3;
export const LOW_DATA_THRESHOLD = 15;
export const MAX_QUESTION_SECONDS = 600;
export const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface RecentAccuracyResult {
  value: number | null;
  lowData: boolean;
  totalAttempts: number;
}

export interface RecentAvgTimeResult {
  value: number | null;
  lowData: boolean;
  totalTimedQuestions: number;
}

export interface SyllabusCoverageResult {
  percentage: number;
  touched: number;
  total: number;
}

export interface SubjectTarget {
  subjectId: string;
  subjectName: string;
  yesterdayCount: number;
  todayCount: number;
  target: number;
  met: boolean;
  hasHistory: boolean;
}

export interface StreakResult {
  count: number;
  paused: boolean;
  metToday: boolean;
}

function getLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getDateKey(timestamp: number): string {
  return getLocalDateKey(new Date(timestamp));
}

function decayFor(ageDays: number): number {
  return Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
}

/**
 * Recent accuracy over the last 7 days, decay-weighted.
 * Skips sessions with zero attempts.
 */
export function getRecentAccuracy(
  sessions: SessionRecord[],
  now: number,
): RecentAccuracyResult {
  const windowStart = now - 7 * MS_PER_DAY;
  const validSessions = sessions.filter((s) => {
    const endedAt = Date.parse(s.endedAt);
    return Number.isFinite(endedAt) && endedAt >= windowStart;
  });

  let decayedRight = 0;
  let decayedAttempts = 0;
  let totalAttempts = 0;

  for (const session of validSessions) {
    const attemptCount =
      session.rightCount + session.wrongCount + session.couldntSolveCount;
    if (attemptCount === 0) continue;

    const endedAt = Date.parse(session.endedAt);
    const ageDays = (now - endedAt) / MS_PER_DAY;
    const decay = decayFor(ageDays);

    decayedRight += decay * session.rightCount;
    decayedAttempts += decay * attemptCount;
    totalAttempts += attemptCount;
  }

  if (decayedAttempts === 0) {
    return { value: null, lowData: false, totalAttempts: 0 };
  }

  return {
    value: (decayedRight / decayedAttempts) * 100,
    lowData: totalAttempts < LOW_DATA_THRESHOLD,
    totalAttempts,
  };
}

/**
 * Recent average time per question over the last 7 days, decay-weighted.
 * Skips sessions with zero timed questions.
 */
export function getRecentAvgTimePerQuestion(
  sessions: SessionRecord[],
  now: number,
): RecentAvgTimeResult {
  const windowStart = now - 7 * MS_PER_DAY;
  const validSessions = sessions.filter((s) => {
    const endedAt = Date.parse(s.endedAt);
    return Number.isFinite(endedAt) && endedAt >= windowStart;
  });

  let decayedTime = 0;
  let decayedQuestions = 0;
  let totalTimedQuestions = 0;

  for (const session of validSessions) {
    const timedQuestionCount = session.timedQuestionCount ?? 0;
    if (timedQuestionCount === 0) continue;

    const endedAt = Date.parse(session.endedAt);
    const ageDays = (now - endedAt) / MS_PER_DAY;
    const decay = decayFor(ageDays);

    decayedTime += decay * session.activeTimeMs;
    decayedQuestions += decay * timedQuestionCount;
    totalTimedQuestions += timedQuestionCount;
  }

  if (decayedQuestions === 0) {
    return { value: null, lowData: false, totalTimedQuestions: 0 };
  }

  return {
    value: (decayedTime / decayedQuestions) / 1000,
    lowData: totalTimedQuestions < LOW_DATA_THRESHOLD,
    totalTimedQuestions,
  };
}

/**
 * Syllabus coverage across all time (no window).
 * A chapter is "touched" if right + wrong attempts across all sessions
 * >= the chapter's threshold (default 90).
 */
export function getSyllabusCoverage(
  sessions: SessionRecord[],
  chapters: SyllabusChapter[],
  thresholds: Record<string, number>,
): SyllabusCoverageResult {
  const chapterAttempts = new Map<string, number>();
  for (const chapter of chapters) {
    chapterAttempts.set(chapter.id, 0);
  }

  for (const session of sessions) {
    if (!session.chapterId) continue;
    const attempts = session.rightCount + session.wrongCount;
    chapterAttempts.set(
      session.chapterId,
      (chapterAttempts.get(session.chapterId) ?? 0) + attempts,
    );
  }

  let touched = 0;
  for (const chapter of chapters) {
    const attempts = chapterAttempts.get(chapter.id) ?? 0;
    const threshold = thresholds[chapter.id] ?? 90;
    if (attempts >= threshold) touched += 1;
  }

  const total = chapters.length;
  const percentage = total > 0 ? (touched / total) * 100 : 0;

  return { percentage, touched, total };
}

/**
 * Per-subject targets for the streak UI.
 * Target = last working day's timed-question count for that subject.
 * Today = current local calendar day.
 * Yesterday = previous local calendar day.
 */
export function getSubjectTargets(
  sessions: SessionRecord[],
  now: number,
  subjectIdToName: Record<string, string>,
): SubjectTarget[] {
  const todayKey = getDateKey(now);
  const yesterdayKey = getDateKey(now - MS_PER_DAY);

  const perSubjectPerDay = new Map<
    string,
    Map<string, number>
  >();

  for (const session of sessions) {
    if (session.sessionKind !== "practice") continue;
    if (!session.subjectId) continue;
    const endedAt = Date.parse(session.endedAt);
    if (!Number.isFinite(endedAt)) continue;
    const dateKey = getDateKey(endedAt);
    const count = session.timedQuestionCount ?? 0;

    if (!perSubjectPerDay.has(session.subjectId)) {
      perSubjectPerDay.set(session.subjectId, new Map());
    }
    const dayMap = perSubjectPerDay.get(session.subjectId)!;
    dayMap.set(dateKey, (dayMap.get(dateKey) ?? 0) + count);
  }

  const targets: SubjectTarget[] = [];
  for (const [subjectId, subjectName] of Object.entries(subjectIdToName)) {
    const dayMap = perSubjectPerDay.get(subjectId);
    const yesterdayCount = dayMap?.get(yesterdayKey) ?? 0;
    const todayCount = dayMap?.get(todayKey) ?? 0;
    const hasHistory = dayMap ? dayMap.size > 0 : false;

    targets.push({
      subjectId,
      subjectName,
      yesterdayCount,
      todayCount,
      target: yesterdayCount,
      met: yesterdayCount === 0 || todayCount >= yesterdayCount,
      hasHistory,
    });
  }

  const order = ["maths", "physics", "chemistry"];
  targets.sort((a, b) => order.indexOf(a.subjectId) - order.indexOf(b.subjectId));

  return targets;
}

/**
 * Streak calculation.
 * consecutive working days where every subject with a target was met.
 * Day-offs pause, don't break.
 */
export function getStreak(
  targets: SubjectTarget[],
  dayOffDates: Set<string>,
  now: number,
): StreakResult {
  const todayKey = getDateKey(now);
  const paused = dayOffDates.has(todayKey);

  const subjectsWithTargets = targets.filter((t) => t.hasHistory);
  const metToday = subjectsWithTargets.every((t) => t.met);

  if (paused) {
    return { count: 0, paused: true, metToday: false };
  }

  return { count: metToday ? 1 : 0, paused: false, metToday };
}