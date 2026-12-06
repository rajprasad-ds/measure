import type {
  ActiveSession,
  ActiveSessionSnapshot,
  InactivityWarning,
} from "./types";
import { getActiveQuestionKey } from "./types";
import { recordQuestionTime } from "./questionTracks";

export type InactivityLimits = {
  runningQuestionMs: number;
  stoppedSessionMs: number;
};

export const INACTIVITY_LIMITS: InactivityLimits = {
  runningQuestionMs: 8 * 60_000,
  stoppedSessionMs: 10 * 60_000,
};

export type InactivityPrompt = {
  warning: InactivityWarning;
  questionElapsedMs?: number;
};

export function getInactivityPrompt(
  session: ActiveSession,
  now: number,
  lastInteractionAt: number,
  limits: InactivityLimits = INACTIVITY_LIMITS,
): InactivityPrompt | null {
  if (session.phase !== "active") return null;

  if (session.questionStartedAt !== null) {
    const questionKey = getActiveQuestionKey(session);
    if (!questionKey || session.longQuestionPromptedNumbers.includes(questionKey)) {
      return null;
    }

    const elapsedMs =
      session.questionElapsedMs + now - session.questionStartedAt;
    if (elapsedMs < limits.runningQuestionMs) return null;

    const startedAt =
      session.questionStartedAt +
      Math.max(0, limits.runningQuestionMs - session.questionElapsedMs);
    return {
      warning: { kind: "running_question", startedAt },
      questionElapsedMs: limits.runningQuestionMs,
    };
  }

  const idleSince = now - lastInteractionAt;
  if (idleSince < limits.stoppedSessionMs) return null;

  return {
    warning: {
      kind: "stopped_session",
      startedAt: lastInteractionAt + limits.stoppedSessionMs,
    },
  };
}

export function finishSessionAt(
  session: ActiveSession,
  endedAt: number,
): ActiveSession {
  let finishedSession = session;
  const questionKey = getActiveQuestionKey(session);
  if (session.questionStartedAt !== null && endedAt > session.questionStartedAt) {
    if (questionKey) {
      finishedSession = recordQuestionTime(
        session,
        questionKey,
        session.questionElapsedMs + endedAt - session.questionStartedAt,
      );
    }
  }

  return {
    ...finishedSession,
    phase: "feedback",
    endedAt,
    questionStartedAt: null,
    questionElapsedMs:
      (questionKey
        ? finishedSession.questionTimesMs[questionKey]
        : undefined) ?? session.questionElapsedMs,
  };
}

export function recoverSessionSnapshot(
  snapshot: ActiveSessionSnapshot,
  now: number,
): ActiveSessionSnapshot {
  const endedAt = snapshot.session.endsAt;
  if (
    snapshot.session.phase === "active" &&
    now >= endedAt
  ) {
    return {
      ...snapshot,
      session: finishSessionAt(snapshot.session, endedAt),
      pendingWarning: null,
      savedAt: now,
    };
  }

  return snapshot;
}

export function stopQuestionAtInactivityPrompt(
  session: ActiveSession,
  questionElapsedMs: number,
): ActiveSession {
  const questionKey = getActiveQuestionKey(session);
  if (!questionKey) return { ...session, questionStartedAt: null };
  const stoppedSession = recordQuestionTime(
    session,
    questionKey,
    questionElapsedMs,
  );

  return {
    ...stoppedSession,
    questionElapsedMs,
    questionStartedAt: null,
    longQuestionPromptedNumbers: session.longQuestionPromptedNumbers.includes(
      questionKey,
    )
      ? session.longQuestionPromptedNumbers
      : [...session.longQuestionPromptedNumbers, questionKey],
  };
}
