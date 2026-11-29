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

export function getLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dateFromKey(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function shiftDateKey(key: string, days: number): string {
  const date = dateFromKey(key);
  date.setDate(date.getDate() + days);
  return getLocalDateKey(date);
}

function previousWorkingDay(key: string, dayOffDates: Set<string>): string {
  let candidate = shiftDateKey(key, -1);
  while (dayOffDates.has(candidate)) {
    candidate = shiftDateKey(candidate, -1);
  }
  return candidate;
}

function decayFor(ageDays: number): number {
  return Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
}

function isPracticeSession(session: SessionRecord): boolean {
  // Older records without sessionKind predate revision sessions and are practice.
  return session.sessionKind === undefined || session.sessionKind === "practice";
}

function isInRecentWindow(session: SessionRecord, now: number): boolean {
  const endedAt = Date.parse(session.endedAt);
  return Number.isFinite(endedAt) &&
    endedAt >= now - 7 * MS_PER_DAY &&
    endedAt <= now;
}

/**
 * Recent accuracy over the last 7 days, decay-weighted.
 * Practice only; "couldn't solve" counts as an attempt but not a right answer.
 */
export function getRecentAccuracy(
  sessions: SessionRecord[],
  now: number,
): RecentAccuracyResult {
  let decayedRight = 0;
  let decayedAttempts = 0;
  let totalAttempts = 0;

  for (const session of sessions) {
    if (!isPracticeSession(session) || !isInRecentWindow(session, now)) continue;

    const right = Math.max(0, session.rightCount);
    const wrong = Math.max(0, session.wrongCount);
    const couldntSolve = Math.max(0, session.couldntSolveCount);
    const attemptCount = right + wrong + couldntSolve;
    if (attemptCount === 0) continue;

    const endedAt = Date.parse(session.endedAt);
    const ageDays = (now - endedAt) / MS_PER_DAY;
    const decay = decayFor(ageDays);

    decayedRight += decay * right;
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
 * Recent average time per timed question over the last 7 days.
 * Each session's average is capped at 600 seconds before weighting.
 */
export function getRecentAvgTimePerQuestion(
  sessions: SessionRecord[],
  now: number,
): RecentAvgTimeResult {
  let decayedTime = 0;
  let decayedQuestions = 0;
  let totalTimedQuestions = 0;

  for (const session of sessions) {
    if (!isPracticeSession(session) || !isInRecentWindow(session, now)) continue;

    const timedQuestionCount = Math.max(0, session.timedQuestionCount ?? 0);
    if (timedQuestionCount === 0) continue;

    const activeTimeMs = Math.max(0, session.activeTimeMs);
    const sessionAverageSeconds = Math.min(
      activeTimeMs / timedQuestionCount / 1000,
      MAX_QUESTION_SECONDS,
    );
    const endedAt = Date.parse(session.endedAt);
    const decay = decayFor((now - endedAt) / MS_PER_DAY);

    decayedTime += decay * sessionAverageSeconds * timedQuestionCount;
    decayedQuestions += decay * timedQuestionCount;
    totalTimedQuestions += timedQuestionCount;
  }

  if (decayedQuestions === 0) {
    return { value: null, lowData: false, totalTimedQuestions: 0 };
  }

  return {
    value: decayedTime / decayedQuestions,
    lowData: totalTimedQuestions < LOW_DATA_THRESHOLD,
    totalTimedQuestions,
  };
}

/**
 * All-time syllabus coverage. Only right + wrong attempts count toward a
 * chapter's threshold; "couldn't solve" is intentionally excluded.
 */
export function getSyllabusCoverage(
  sessions: SessionRecord[],
  chapters: SyllabusChapter[],
  thresholds: Record<string, number>,
): SyllabusCoverageResult {
  const chapterAttempts = new Map<string, number>();
  for (const chapter of chapters) chapterAttempts.set(chapter.id, 0);

  for (const session of sessions) {
    if (!session.chapterId) continue;
    const attempts = Math.max(0, session.rightCount) + Math.max(0, session.wrongCount);
    chapterAttempts.set(
      session.chapterId,
      (chapterAttempts.get(session.chapterId) ?? 0) + attempts,
    );
  }

  let touched = 0;
  for (const chapter of chapters) {
    const configuredThreshold = thresholds[chapter.id] ?? 90;
    const threshold = Number.isFinite(configuredThreshold) && configuredThreshold > 0
      ? configuredThreshold
      : 90;
    if ((chapterAttempts.get(chapter.id) ?? 0) >= threshold) touched += 1;
  }

  const total = chapters.length;
  return {
    percentage: total > 0 ? (touched / total) * 100 : 0,
    touched,
    total,
  };
}

type SubjectDayCounts = Map<string, Map<string, number>>;

function collectSubjectDayCounts(sessions: SessionRecord[]): SubjectDayCounts {
  const counts: SubjectDayCounts = new Map();
  for (const session of sessions) {
    if (!isPracticeSession(session) || !session.subjectId) continue;
    const endedAt = Date.parse(session.endedAt);
    if (!Number.isFinite(endedAt)) continue;
    const dateKey = getLocalDateKey(new Date(endedAt));
    const count = Math.max(0, session.timedQuestionCount ?? 0);
    if (count === 0) continue;
    if (!counts.has(session.subjectId)) counts.set(session.subjectId, new Map());
    const days = counts.get(session.subjectId)!;
    days.set(dateKey, (days.get(dateKey) ?? 0) + count);
  }
  return counts;
}

/**
 * Today's subject targets compare today's timed-question count with the
 * previous working day's count, skipping configured day-offs.
 */
export function getSubjectTargets(
  sessions: SessionRecord[],
  now: number,
  subjectIdToName: Record<string, string>,
  dayOffDates: Set<string> = new Set<string>(),
): SubjectTarget[] {
  const todayKey = getLocalDateKey(new Date(now));
  const previousDayKey = previousWorkingDay(todayKey, dayOffDates);
  const counts = collectSubjectDayCounts(
    sessions.filter((session) => {
      const endedAt = Date.parse(session.endedAt);
      return Number.isFinite(endedAt) && endedAt <= now;
    }),
  );

  const targets = Object.entries(subjectIdToName).map(([subjectId, subjectName]) => {
    const dayMap = counts.get(subjectId);
    const previousCount = dayMap?.get(previousDayKey) ?? 0;
    const todayCount = dayMap?.get(todayKey) ?? 0;
    const hasHistory = Boolean(dayMap && dayMap.size > 0);
    const target = previousCount;
    return {
      subjectId,
      subjectName,
      yesterdayCount: previousCount,
      todayCount,
      target,
      met: !hasHistory || (target > 0 ? todayCount >= target : todayCount >= 1),
      hasHistory,
    };
  });

  const order = ["maths", "physics", "chemistry"];
  targets.sort((a, b) => {
    const ai = order.indexOf(a.subjectId);
    const bi = order.indexOf(b.subjectId);
    return (ai < 0 ? Number.MAX_SAFE_INTEGER : ai) -
      (bi < 0 ? Number.MAX_SAFE_INTEGER : bi);
  });
  return targets;
}

function meetsDailyTargets(
  dateKey: string,
  previousKey: string,
  subjectNames: Record<string, string>,
  counts: SubjectDayCounts,
): boolean {
  let hasAnyHistory = false;

  for (const subjectId of Object.keys(subjectNames)) {
    const days = counts.get(subjectId);
    if (!days) continue;

    const hasHistoryByDate = [...days.keys()].some((key) => key <= dateKey);
    if (!hasHistoryByDate) continue;

    hasAnyHistory = true;
    const previousCount = days.get(previousKey) ?? 0;
    const currentCount = days.get(dateKey) ?? 0;
    if (previousCount > 0 ? currentCount < previousCount : currentCount < 1) {
      return false;
    }
  }

  return hasAnyHistory;
}

/**
 * Counts consecutive working days on which every subject with practice history
 * met its target. Day-offs are skipped and therefore pause, rather than break,
 * the streak. A subject with no history is excluded from the requirement.
 */
export function getStreak(
  sessions: SessionRecord[],
  subjectIdToName: Record<string, string>,
  dayOffDates: Set<string>,
  now: number,
): StreakResult {
  const todayKey = getLocalDateKey(new Date(now));
  const paused = dayOffDates.has(todayKey);
  const counts = collectSubjectDayCounts(
    sessions.filter((session) => {
      const endedAt = Date.parse(session.endedAt);
      return Number.isFinite(endedAt) && endedAt <= now;
    }),
  );

  const allDates = [...counts.values()].flatMap((days) => [...days.keys()]);
  if (allDates.length === 0) {
    return { count: 0, paused, metToday: false };
  }

  let evaluationKey = paused ? previousWorkingDay(todayKey, dayOffDates) : todayKey;
  let streakCount = 0;
  let metToday = false;
  const earliestKey = allDates.reduce((earliest, key) => key < earliest ? key : earliest);

  // Bound iteration by actual history; no need to scan dates before the first record.
  while (evaluationKey >= earliestKey) {
    const previousKey = previousWorkingDay(evaluationKey, dayOffDates);
    const met = meetsDailyTargets(evaluationKey, previousKey, subjectIdToName, counts);
    if (evaluationKey === todayKey) metToday = met;
    if (!met) break;
    streakCount += 1;
    evaluationKey = previousKey;
  }

  return {
    count: streakCount,
    paused,
    metToday: paused ? false : metToday,
  };
}
