import type { AttemptRecord, SessionRecord } from "../database";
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

export interface PracticeActivityDay {
  dateKey: string;
  questionCount: number;
}

export interface PracticeActivityResult {
  days: PracticeActivityDay[];
  totalQuestions: number;
  activeDays: number;
  currentStreak: number;
  longestStreak: number;
}

type CoverageChapter = Pick<SyllabusChapter, "id"> & { subjectId?: string };

function chapterKey(subjectId: string | undefined, chapterId: string): string {
  return subjectId ? `${subjectId}:${chapterId}` : chapterId;
}

function findChapterKey(
  chapters: CoverageChapter[],
  chapterId: string,
  subjectId?: string,
): string | undefined {
  if (subjectId) {
    const exact = chapters.find(
      (chapter) => chapter.id === chapterId && chapter.subjectId === subjectId,
    );
    if (exact) return chapterKey(exact.subjectId, exact.id);
  }
  const matches = chapters.filter((chapter) => chapter.id === chapterId);
  return matches.length === 1
    ? chapterKey(matches[0].subjectId, matches[0].id)
    : undefined;
}

export function getLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Daily valid-question activity over the current and previous four local months.
 * Question revisions count; fact revisions and invalid-question reports do not.
 */
export function getPracticeActivity(
  sessions: SessionRecord[],
  attempts: AttemptRecord[],
  now: number,
): PracticeActivityResult {
  const todayKey = getLocalDateKey(new Date(now));
  const firstDay = new Date(now);
  firstDay.setDate(1);
  firstDay.setMonth(firstDay.getMonth() - 4);
  const firstDayKey = getLocalDateKey(firstDay);
  const attemptsBySession = new Map<string, AttemptRecord[]>();

  for (const attempt of attempts) {
    const records = attemptsBySession.get(attempt.sessionId) ?? [];
    records.push(attempt);
    attemptsBySession.set(attempt.sessionId, records);
  }

  const countsByDay = new Map<string, number>();
  for (const session of sessions) {
    if (session.sessionKind === "fact_revision") continue;
    const endedAt = Date.parse(session.endedAt);
    if (!Number.isFinite(endedAt) || endedAt > now) continue;

    const dateKey = getLocalDateKey(new Date(endedAt));
    if (dateKey > todayKey) continue;

    const sessionAttempts = attemptsBySession.get(session.id);
    const questionCount = sessionAttempts
      ? sessionAttempts.filter((attempt) => attempt.result !== "wrong_question").length
      : Math.max(0, session.timedQuestionCount ?? 0);
    if (questionCount === 0) continue;
    countsByDay.set(dateKey, (countsByDay.get(dateKey) ?? 0) + questionCount);
  }

  const days: PracticeActivityDay[] = [];
  for (let dateKey = firstDayKey; dateKey <= todayKey; dateKey = shiftDateKey(dateKey, 1)) {
    days.push({ dateKey, questionCount: countsByDay.get(dateKey) ?? 0 });
  }
  const totalQuestions = days.reduce((total, day) => total + day.questionCount, 0);
  const activeDays = days.filter((day) => day.questionCount > 0).length;

  let longestStreak = 0;
  let runLength = 0;
  let previousActiveDate: string | undefined;
  const allActiveDates = [...countsByDay.keys()].sort();
  for (const dateKey of allActiveDates) {
    runLength = previousActiveDate && shiftDateKey(previousActiveDate, 1) === dateKey
      ? runLength + 1
      : 1;
    longestStreak = Math.max(longestStreak, runLength);
    previousActiveDate = dateKey;
  }

  let currentStreak = 0;
  let currentDate = countsByDay.has(todayKey) ? todayKey : shiftDateKey(todayKey, -1);
  while (countsByDay.has(currentDate)) {
    currentStreak += 1;
    currentDate = shiftDateKey(currentDate, -1);
  }

  return { days, totalQuestions, activeDays, currentStreak, longestStreak };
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

function contributesQuestionMetrics(session: SessionRecord): boolean {
  return isPracticeSession(session) || session.sessionKind === "question_revision";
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
    if (!contributesQuestionMetrics(session) || !isInRecentWindow(session, now)) continue;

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
    if (!contributesQuestionMetrics(session) || !isInRecentWindow(session, now)) continue;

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
  chapters: CoverageChapter[],
  thresholds: Record<string, number>,
  attempts: AttemptRecord[] = [],
): SyllabusCoverageResult {
  const chapterAttempts = new Map<string, number>();
  for (const chapter of chapters) {
    chapterAttempts.set(chapterKey(chapter.subjectId, chapter.id), 0);
  }
  const attemptsBySession = new Map<string, AttemptRecord[]>();
  for (const attempt of attempts) {
    const records = attemptsBySession.get(attempt.sessionId) ?? [];
    records.push(attempt);
    attemptsBySession.set(attempt.sessionId, records);
  }

  for (const session of sessions) {
    const sessionAttempts = attemptsBySession.get(session.id) ?? [];
    if (sessionAttempts.length > 0) {
      for (const attempt of sessionAttempts) {
        if (attempt.result !== "right" && attempt.result !== "wrong") continue;
        const key = attempt.chapterId
          ? findChapterKey(chapters, attempt.chapterId, attempt.subjectId ?? session.subjectId)
          : undefined;
        if (key) chapterAttempts.set(key, (chapterAttempts.get(key) ?? 0) + 1);
      }
      continue;
    }

    const legacyChapter =
      session.selectedChapters?.length === 1
        ? session.selectedChapters[0]
        : session.chapterId
          ? { subjectId: session.subjectId, chapterId: session.chapterId }
          : undefined;
    if (!legacyChapter) continue;
    const key = findChapterKey(
      chapters,
      legacyChapter.chapterId,
      legacyChapter.subjectId,
    );
    if (!key) continue;
    const count = Math.max(0, session.rightCount) + Math.max(0, session.wrongCount);
    chapterAttempts.set(key, (chapterAttempts.get(key) ?? 0) + count);
  }

  let touched = 0;
  for (const chapter of chapters) {
    const configuredThreshold = thresholds[chapter.id] ?? 90;
    const threshold = Number.isFinite(configuredThreshold) && configuredThreshold > 0
      ? configuredThreshold
      : 90;
    const key = chapterKey(chapter.subjectId, chapter.id);
    if ((chapterAttempts.get(key) ?? 0) >= threshold) touched += 1;
  }

  const total = chapters.length;
  return {
    percentage: total > 0 ? (touched / total) * 100 : 0,
    touched,
    total,
  };
}

type SubjectDayCounts = Map<string, Map<string, number>>;

function collectSubjectDayCounts(
  sessions: SessionRecord[],
  attempts: AttemptRecord[],
): SubjectDayCounts {
  const counts: SubjectDayCounts = new Map();
  const attemptsBySession = new Map<string, AttemptRecord[]>();
  for (const attempt of attempts) {
    const records = attemptsBySession.get(attempt.sessionId) ?? [];
    records.push(attempt);
    attemptsBySession.set(attempt.sessionId, records);
  }
  for (const session of sessions) {
    if (!isPracticeSession(session)) continue;
    const endedAt = Date.parse(session.endedAt);
    if (!Number.isFinite(endedAt)) continue;
    const dateKey = getLocalDateKey(new Date(endedAt));
    const sessionAttempts = attemptsBySession.get(session.id) ?? [];
    if (sessionAttempts.length > 0) {
      for (const attempt of sessionAttempts) {
        if (attempt.result === "wrong_question") continue;
        const subjectId = attempt.subjectId ?? session.subjectId;
        if (!subjectId) continue;
        if (!counts.has(subjectId)) counts.set(subjectId, new Map());
        const days = counts.get(subjectId)!;
        days.set(dateKey, (days.get(dateKey) ?? 0) + 1);
      }
      continue;
    }

    const subjectIds = session.subjectIds ??
      (session.subjectId ? [session.subjectId] : []);
    if (subjectIds.length !== 1) continue;
    const count = Math.max(0, session.timedQuestionCount ?? 0);
    if (count === 0) continue;
    const subjectId = subjectIds[0];
    if (!counts.has(subjectId)) counts.set(subjectId, new Map());
    const days = counts.get(subjectId)!;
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
  attempts: AttemptRecord[] = [],
): SubjectTarget[] {
  const todayKey = getLocalDateKey(new Date(now));
  const previousDayKey = previousWorkingDay(todayKey, dayOffDates);
  const counts = collectSubjectDayCounts(
    sessions.filter((session) => {
      const endedAt = Date.parse(session.endedAt);
      return Number.isFinite(endedAt) && endedAt <= now;
    }),
    attempts,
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
  attempts: AttemptRecord[] = [],
): StreakResult {
  const todayKey = getLocalDateKey(new Date(now));
  const paused = dayOffDates.has(todayKey);
  const counts = collectSubjectDayCounts(
    sessions.filter((session) => {
      const endedAt = Date.parse(session.endedAt);
      return Number.isFinite(endedAt) && endedAt <= now;
    }),
    attempts,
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
