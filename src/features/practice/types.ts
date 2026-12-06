import type { SessionRecord } from "../../database";
import type { SyllabusSubjectId } from "../../syllabus";
import type { Cause, SlipSubtype } from "../../lib/causes";
import type { FactCardInput, QuestionCardInput } from "../cards/types";

export type SessionSetup = {
  selectedChapters: SessionChapterSelection[];
  duration: number;
  startingQuestion: number;
};

export type SessionChapterSelection = {
  subjectId: SyllabusSubjectId;
  chapterId: string;
};

export type QuestionKey = string;

export type QuestionContext = {
  subjectId: SyllabusSubjectId;
  questionNumber: number;
};

export function getQuestionKey(
  subjectId: SyllabusSubjectId,
  questionNumber: number,
): QuestionKey {
  return `${subjectId}:${questionNumber}`;
}

export function getQuestionContext(
  session: Pick<ActiveSession, "selectedChapters">,
  questionKey: QuestionKey,
): QuestionContext | undefined {
  const separator = questionKey.lastIndexOf(":");
  if (separator <= 0) return undefined;
  const subjectId = questionKey.slice(0, separator);
  const questionNumber = Number(questionKey.slice(separator + 1));
  if (!Number.isSafeInteger(questionNumber) || questionNumber < 1) return undefined;
  const selectedSubject = session.selectedChapters.find(
    (selection) => selection.subjectId === subjectId,
  );
  return selectedSubject
    ? { subjectId: selectedSubject.subjectId, questionNumber }
    : undefined;
}

export function getActiveQuestionKey(
  session: Pick<
    ActiveSession,
    "activeSubjectId" | "questionNumber" | "selectedChapters"
  >,
): QuestionKey | undefined {
  const subjectId =
    session.activeSubjectId ?? session.selectedChapters[0]?.subjectId;
  return subjectId
    ? getQuestionKey(subjectId, session.questionNumber)
    : undefined;
}

export function getTimedQuestionKeys(
  session: Pick<ActiveSession, "questionTimesMs" | "questionOrder">,
): QuestionKey[] {
  const keys = session.questionOrder ?? [];
  const ordered = keys.filter((key, index) =>
    Object.prototype.hasOwnProperty.call(session.questionTimesMs, key) &&
    keys.indexOf(key) === index,
  );
  const included = new Set(ordered);
  return [
    ...ordered,
    ...Object.keys(session.questionTimesMs).filter((key) => !included.has(key)),
  ];
}

export type QuestionResult = "right" | "wrong" | "couldnt_solve" | "wrong_question";

export type QuestionFeedback = {
  result: QuestionResult | null;
  subjectId?: SyllabusSubjectId;
  chapterId?: string;
  cause: Cause | null;
  slipSubtype: SlipSubtype | null;
  topics: Array<{ id: string; name: string }>;
  smarterApproach?: "found" | "not_found";
  smarterApproachSaved?: boolean;
  difficulty?: "easy" | "medium" | "hard";
  solutionSaved?: boolean;
  attemptId?: string;
  questionId?: string;
  /** Additional question-card fields captured during feedback and applied on session submission. */
  questionDraft?: Pick<QuestionCardInput, "promptText" | "promptImageId" | "solutionText" | "solutionImageId" | "solutionImageIds" | "difficulty">;
  smarterApproachDraft?: Pick<QuestionCardInput, "solutionText" | "solutionImageId" | "solutionImageIds">;
  /** Legacy snapshots may still contain a fact draft; new cards are persisted immediately. */
  factDraft?: Pick<FactCardInput, "kind" | "promptText" | "promptImageId" | "contentText" | "contentImageId" | "wrongBelief">;
  linkedFactIds?: string[];
  /** Existing links the user has removed during this unsubmitted feedback flow. */
  unlinkedFactIds?: string[];
};

export function getFeedbackChapter(
  session: Pick<ActiveSession, "selectedChapters">,
  feedback?: QuestionFeedback,
): SessionChapterSelection | undefined {
  if (feedback?.subjectId && feedback.chapterId) {
    const assigned = session.selectedChapters.find(
      (item) =>
        item.subjectId === feedback.subjectId &&
        item.chapterId === feedback.chapterId,
    );
    if (assigned) return assigned;
  }
  const subjectSelections = feedback?.subjectId
    ? session.selectedChapters.filter(
        (selection) => selection.subjectId === feedback.subjectId,
      )
    : session.selectedChapters;
  return subjectSelections.length === 1 ? subjectSelections[0] : undefined;
}

export type SessionPhase = "active" | "feedback" | "summary";

export type ActiveSession = SessionSetup & {
  ownerUserId: string;
  sessionKind: "practice" | "question_revision";
  phase: SessionPhase;
  startedAt: number;
  endsAt: number;
  endedAt: number | null;
  /** Absolute local timestamp after which unfinished feedback is discarded. */
  feedbackDeadlineAt?: number;
  activeSubjectId: SyllabusSubjectId;
  questionNumbersBySubject: Partial<Record<SyllabusSubjectId, number>>;
  questionNumberTextsBySubject: Partial<Record<SyllabusSubjectId, string>>;
  questionTrackMigrationError?: string;
  questionNumber: number;
  questionNumberText: string;
  questionElapsedMs: number;
  questionStartedAt: number | null;
  questionTimesMs: Record<QuestionKey, number>;
  questionOrder: QuestionKey[];
  longQuestionPromptedNumbers: QuestionKey[];
  feedback: Record<QuestionKey, QuestionFeedback>;
  /** Current question index in the resumable feedback flow. */
  feedbackCursor?: number;
  /** Current unsent form fields, keyed by form control name, for pause/resume. */
  feedbackFormDraft?: Record<string, string[]>;
  record: SessionRecord | null;
};

export type InactivityWarning = {
  kind: "running_question" | "stopped_session";
  startedAt: number;
};

export type ActiveSessionSnapshot = {
  id: string;
  ownerUserId?: string;
  session: ActiveSession;
  lastInteractionAt: number;
  pendingWarning: InactivityWarning | null;
  savedAt: number;
};
