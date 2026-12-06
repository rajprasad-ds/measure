import type { SyllabusSubjectId } from "../../syllabus";
import {
  getActiveQuestionKey,
  getQuestionKey,
  type ActiveSession,
  type QuestionKey,
} from "./types";

function appendQuestionOrder(
  questionOrder: ActiveSession["questionOrder"],
  questionKey: QuestionKey,
): ActiveSession["questionOrder"] {
  return questionOrder.includes(questionKey)
    ? questionOrder
    : [...questionOrder, questionKey];
}

export function switchQuestionSubject(
  session: ActiveSession,
  subjectId: SyllabusSubjectId,
  switchedAt: number,
): ActiveSession {
  if (
    session.activeSubjectId === subjectId ||
    !session.selectedChapters.some(
      (selection) => selection.subjectId === subjectId,
    )
  ) {
    return session;
  }

  let questionTimesMs = session.questionTimesMs;
  let questionOrder = session.questionOrder;
  if (session.questionStartedAt !== null) {
    const questionKey = getActiveQuestionKey(session);
    if (questionKey) {
      const elapsedMs =
        session.questionElapsedMs + Math.max(0, switchedAt - session.questionStartedAt);
      questionTimesMs = { ...questionTimesMs, [questionKey]: elapsedMs };
      questionOrder = appendQuestionOrder(questionOrder, questionKey);
    }
  }

  const questionNumber =
    session.questionNumbersBySubject[subjectId] ?? session.startingQuestion;
  const nextQuestionKey = getQuestionKey(subjectId, questionNumber);
  return {
    ...session,
    activeSubjectId: subjectId,
    questionNumber,
    questionNumberText:
      session.questionNumberTextsBySubject[subjectId] ?? String(questionNumber),
    questionElapsedMs: questionTimesMs[nextQuestionKey] ?? 0,
    questionStartedAt: null,
    questionTimesMs,
    questionOrder,
  };
}

export function recordQuestionTime(
  session: ActiveSession,
  questionKey: QuestionKey,
  elapsedMs: number,
): ActiveSession {
  return {
    ...session,
    questionTimesMs: {
      ...session.questionTimesMs,
      [questionKey]: Math.max(0, elapsedMs),
    },
    questionOrder: appendQuestionOrder(session.questionOrder, questionKey),
  };
}

export function normalizeQuestionTracks(
  session: ActiveSession,
): ActiveSession {
  const legacyTimes = session.questionTimesMs ?? {};
  const legacyFeedback = session.feedback ?? {};
  const legacyPrompted = session.longQuestionPromptedNumbers ?? [];
  const hasTrackState =
    Boolean(session.activeSubjectId) &&
    Boolean(session.questionNumbersBySubject) &&
    Boolean(session.questionNumberTextsBySubject) &&
    Array.isArray(session.questionOrder) &&
    Object.keys(legacyTimes).every((key) => key.includes(":"));
  if (hasTrackState) return session;

  const subjectIds = Array.from(
    new Set(session.selectedChapters.map((selection) => selection.subjectId)),
  );
  if (subjectIds.length !== 1) {
    const hasLegacyQuestionData =
      Object.keys(legacyTimes).length > 0 ||
      Object.keys(legacyFeedback).length > 0 ||
      legacyPrompted.length > 0 ||
      session.questionStartedAt !== null ||
      session.questionElapsedMs > 0;
    if (!hasLegacyQuestionData && subjectIds[0]) {
      return {
        ...session,
        activeSubjectId: subjectIds[0],
        questionNumbersBySubject: Object.fromEntries(
          subjectIds.map((subjectId) => [subjectId, session.questionNumber]),
        ),
        questionNumberTextsBySubject: Object.fromEntries(
          subjectIds.map((subjectId) => [
            subjectId,
            String(session.questionNumber),
          ]),
        ),
        questionOrder: [],
        longQuestionPromptedNumbers: [],
        feedback: {},
      };
    }
    return {
      ...session,
      activeSubjectId: subjectIds[0] ?? session.activeSubjectId,
      questionNumbersBySubject: session.questionNumbersBySubject ?? {},
      questionNumberTextsBySubject: session.questionNumberTextsBySubject ?? {},
      questionOrder: session.questionOrder ?? [],
      questionTrackMigrationError:
        "This saved multi-subject session predates separate subject timers. Its question times cannot be separated safely. Discard it and start a new session to avoid assigning time or feedback to the wrong subject.",
    };
  }

  const [subjectId] = subjectIds;
  const rekey = <T,>(entries: Record<string, T> | undefined) =>
    Object.fromEntries(
      Object.entries(entries ?? {}).map(([key, value]) => {
        const questionNumber = Number(key);
        const normalizedKey =
          Number.isSafeInteger(questionNumber) && questionNumber > 0
            ? getQuestionKey(subjectId, questionNumber)
            : key;
        return [normalizedKey, value];
      }),
    );
  const questionTimesMs = rekey(legacyTimes);
  const feedback = rekey(legacyFeedback);
  const questionOrder = Object.keys(questionTimesMs).sort((left, right) => {
    const leftNumber = Number(left.slice(left.lastIndexOf(":") + 1));
    const rightNumber = Number(right.slice(right.lastIndexOf(":") + 1));
    return leftNumber - rightNumber;
  });
  const questionKey = getQuestionKey(subjectId, session.questionNumber);

  return {
    ...session,
    activeSubjectId: subjectId,
    questionNumbersBySubject: {
      ...session.questionNumbersBySubject,
      [subjectId]: session.questionNumber,
    },
    questionNumberTextsBySubject: {
      ...session.questionNumberTextsBySubject,
      [subjectId]: session.questionNumberText,
    },
    questionTimesMs,
    questionOrder,
    longQuestionPromptedNumbers: legacyPrompted.map(
      (value) =>
        typeof value === "number"
          ? getQuestionKey(subjectId, value)
          : value.includes(":")
            ? value
            : getQuestionKey(subjectId, Number(value)),
    ),
    feedback: Object.fromEntries(
      Object.entries(feedback).map(([key, item]) => [
        key,
        { ...item, subjectId: item.subjectId ?? subjectId },
      ]),
    ),
    questionElapsedMs: questionTimesMs[questionKey] ?? session.questionElapsedMs,
  };
}
