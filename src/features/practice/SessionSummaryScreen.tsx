import { useEffect, useState } from "react";
import { formatStopwatch } from "./TimerDisplay";
import { database, type SessionRecord, type ChapterThresholdRecord } from "../../database";

const DEFAULT_CHAPTER_THRESHOLD = 90;
import {
  getQuestionContext,
  getTimedQuestionKeys,
  type ActiveSession,
} from "./types";
import { getCauseLabel, type Cause } from "../../lib/causes";
import { SMARTER_APPROACH_THRESHOLD_MS } from "./feedbackFlow";
import type { QuestionCard, QuestionFactLink } from "../cards/types";
import { getChapter, getSubject } from "../../syllabus";
import type { SessionChapterSelection } from "./types";

function getRecordChapters(record: SessionRecord): SessionChapterSelection[] {
  if (record.selectedChapters?.length) return record.selectedChapters;
  if (!record.subjectId || !record.chapterId) return [];
  const subject = getSubject(record.subjectId);
  const chapter = getChapter(record.subjectId, record.chapterId);
  return subject && chapter
    ? [{ subjectId: subject.id, chapterId: chapter.id }]
    : [];
}

type Props = {
  record: SessionRecord;
  feedback: ActiveSession["feedback"];
  questionTimesMs: ActiveSession["questionTimesMs"];
  questionOrder: ActiveSession["questionOrder"];
  questionCards: QuestionCard[];
  questionFactLinks: QuestionFactLink[];
  syncStatus: "idle" | "syncing" | "synced" | "offline" | "error";
  syncError: string | null;
  onRetrySync: () => void;
  onNewSession: () => void;
};

export default function SessionSummaryScreen({
  record,
  feedback,
  questionTimesMs,
  questionOrder,
  questionCards,
  questionFactLinks,
  syncStatus,
  syncError,
  onRetrySync,
  onNewSession,
}: Props) {
  const [pendingImageCount, setPendingImageCount] = useState(0);
  const [chapterThresholds, setChapterThresholds] = useState<Record<string, number>>({});
  const [thresholdLoading, setThresholdLoading] = useState(true);
  const [thresholdEditing, setThresholdEditing] = useState<string | null>(null);
  const [thresholdInputs, setThresholdInputs] = useState<Record<string, string>>({});
  const [thresholdError, setThresholdError] = useState<string | null>(null);
  const recordChapters = getRecordChapters(record);

  useEffect(() => {
    database.localImages
      .where("status")
      .anyOf(["pending", "uploading", "failed"])
      .count()
      .then(setPendingImageCount);
  }, [syncStatus]);

  useEffect(() => {
    if (recordChapters.length === 0 || !record.ownerUserId) {
      setThresholdLoading(false);
      return;
    }
    setThresholdLoading(true);
    setThresholdError(null);
    const ids = recordChapters.map(
      ({ chapterId }) => `${record.ownerUserId}:${chapterId}`,
    );
    database.chapterThresholds
      .bulkGet(ids)
      .then((rows) => {
        const values = Object.fromEntries(
          recordChapters.map((chapter, index) => [
            chapter.chapterId,
            rows[index]?.threshold ?? DEFAULT_CHAPTER_THRESHOLD,
          ]),
        );
        setChapterThresholds(values);
        setThresholdInputs(
          Object.fromEntries(
            Object.entries(values).map(([chapterId, value]) => [
              chapterId,
              String(value),
            ]),
          ),
        );
        setThresholdLoading(false);
      })
      .catch((error: unknown) => {
        setThresholdError(
          error instanceof Error
            ? `Could not load chapter thresholds: ${error.message}`
            : "Could not load chapter thresholds.",
        );
        setThresholdLoading(false);
      });
  }, [record.selectedChapters, record.chapterId, record.subjectId, record.ownerUserId]);

  async function saveChapterThreshold(chapterId: string) {
    if (!record.ownerUserId) return;
    const value = Number(thresholdInputs[chapterId]);
    if (!Number.isFinite(value) || value <= 0) return;
    const id = `${record.ownerUserId}:${chapterId}`;
    const now = new Date().toISOString();
    const row: ChapterThresholdRecord = {
      id,
      ownerUserId: record.ownerUserId,
      chapterId,
      threshold: value,
      updatedAt: now,
      syncStatus: "pending",
    };
    try {
      await database.chapterThresholds.put(row);
      setChapterThresholds((current) => ({ ...current, [chapterId]: value }));
      setThresholdEditing(null);
      setThresholdError(null);
    } catch (error) {
      setThresholdError(
        error instanceof Error
          ? `Could not save this chapter threshold: ${error.message}`
          : "Could not save this chapter threshold.",
      );
    }
  }

  const timedEntries = getTimedQuestionKeys({
    questionTimesMs,
    questionOrder,
  }).map((questionKey) => {
    const context = getQuestionContext(
      { selectedChapters: recordChapters },
      questionKey,
    );
    return {
      questionKey,
      questionNumber: context?.questionNumber,
      subjectId: context?.subjectId,
      timeMs: questionTimesMs[questionKey],
      attempt: feedback[questionKey],
    };
  });
  const hasMultipleSubjects =
    new Set(recordChapters.map(({ subjectId }) => subjectId)).size > 1;
  const totalQuestions = record.timedQuestionCount ?? timedEntries.length;
  const rightFastCount = timedEntries.filter(({ attempt, timeMs }) =>
    attempt?.result === "right" && timeMs <= SMARTER_APPROACH_THRESHOLD_MS,
  ).length;
  const rightSlowCount = timedEntries.filter(({ attempt, timeMs }) =>
    attempt?.result === "right" && timeMs > SMARTER_APPROACH_THRESHOLD_MS,
  ).length;
  const wrongQuestionCount = timedEntries.filter(({ attempt }) =>
    attempt?.result === "wrong_question",
  ).length;
  const questionIds = new Set(
    timedEntries
      .map(({ attempt }) => attempt?.questionId)
      .filter((id): id is string => Boolean(id)),
  );
  const cardsCreatedCount = questionIds.size;
  const linkedFactIds = new Set(
    questionFactLinks
      .filter((link) => questionIds.has(link.questionId) && !link.deletedAt)
      .map((link) => link.factId),
  );
  const questionById = new Map(questionCards.map((card) => [card.id, card]));
  const averageTime = totalQuestions > 0
    ? (record.avgTimePerQuestionMs ?? Math.round(record.activeTimeMs / totalQuestions))
    : 0;
  const accuracyDenominator = record.rightCount + record.wrongCount;
  const accuracy = accuracyDenominator > 0
    ? Math.round((record.rightCount / accuracyDenominator) * 100)
    : null;
  const causeCounts = Object.values(feedback).reduce(
    (counts, attempt) => {
      if (attempt.result !== "right" && attempt.result !== "wrong_question" && attempt.cause) {
        counts[attempt.cause] = (counts[attempt.cause] ?? 0) + 1;
      }
      return counts;
    },
    {} as Partial<Record<Cause, number>>,
  );

  return (
    <main className="setup-shell">
      <section className="setup-card" aria-labelledby="summary-title">
        <p className="eyebrow">SESSION SUMMARY</p>
        <h1 id="summary-title">{record.chapter}</h1>
        <p className="intro">
          {record.subject} · {record.status === "completed" ? "Duration completed" : "Ended early"}
        </p>
        <div className="summary-grid">
          <p><span>Questions timed</span><strong>{totalQuestions}</strong></p>
          <p><span>Right and fast</span><strong>{rightFastCount}</strong></p>
          <p><span>Right but slow</span><strong>{rightSlowCount}</strong></p>
          <p><span>Wrong</span><strong>{record.wrongCount}</strong></p>
          <p><span>Couldn’t solve</span><strong>{record.couldntSolveCount}</strong></p>
          <p><span>Wrong question</span><strong>{wrongQuestionCount}</strong></p>
          <p><span>Active time</span><strong>{formatStopwatch(record.activeTimeMs)}</strong></p>
          <p><span>Average / question</span><strong>{formatStopwatch(averageTime)}</strong></p>
          <p><span>Accuracy</span><strong>{accuracy === null ? "—" : `${accuracy}%`}</strong></p>
          <p><span>Question cards created</span><strong>{cardsCreatedCount}</strong></p>
          <p><span>Fact cards linked / created</span><strong>{linkedFactIds.size}</strong></p>
        </div>
        {thresholdError && <p className="database-error" role="alert">{thresholdError}</p>}
        {!thresholdLoading && recordChapters.length > 0 && record.ownerUserId && (
          <div className="summary-threshold">
            <h2>Chapter coverage thresholds</h2>
            {recordChapters.map((selection) => {
              const chapter = getChapter(selection.subjectId, selection.chapterId);
              const subject = getSubject(selection.subjectId);
              const threshold = chapterThresholds[selection.chapterId] ?? DEFAULT_CHAPTER_THRESHOLD;
              const input = thresholdInputs[selection.chapterId] ?? String(threshold);
              return (
                <div className="summary-threshold-item" key={`${selection.subjectId}:${selection.chapterId}`}>
                  <span>
                    {subject?.name ? `${subject.name} · ` : ""}
                    {chapter?.name ?? selection.chapterId}
                  </span>
                  {thresholdEditing === selection.chapterId ? (
                    <>
                      <input
                        type="number"
                        min="1"
                        value={input}
                        onChange={(event) => setThresholdInputs((current) => ({
                          ...current,
                          [selection.chapterId]: event.target.value,
                        }))}
                        autoFocus
                      />
                      <button
                        type="button"
                        className="account-secondary-button"
                        onClick={() => void saveChapterThreshold(selection.chapterId)}
                        disabled={!Number.isFinite(Number(input)) || Number(input) <= 0}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="account-secondary-button"
                        onClick={() => {
                          setThresholdInputs((current) => ({
                            ...current,
                            [selection.chapterId]: String(threshold),
                          }));
                          setThresholdEditing(null);
                        }}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <strong>{threshold}</strong>
                      <button
                        type="button"
                        className="account-secondary-button"
                        onClick={() => setThresholdEditing(selection.chapterId)}
                      >
                        Change
                      </button>
                    </>
                  )}
                  <p className="threshold-hint">
                    Covered after {threshold} right or wrong answers across sessions; “Couldn’t solve” doesn’t count.
                  </p>
                </div>
              );
            })}
          </div>
        )}
        <p className="storage-note">
          {record.ownerUserId
            ? syncStatus === "synced"
              ? "Saved on this device and synced to your account."
              : "Saved on this device. Cloud sync is pending."
            : "Saved on this device only. Sign in to sync it to your account."}
        </p>
        {(pendingImageCount > 0 || syncStatus === "error" || syncStatus === "offline") && (
          <div className="summary-sync-pending">
            <p>
              {syncError || (pendingImageCount > 0
                ? `${pendingImageCount} photo${pendingImageCount === 1 ? "" : "s"} need Google Drive backup. Your session is already saved on this device.`
                : "Cloud sync needs attention. Your session is already saved on this device.")}
            </p>
            <button
              className="account-secondary-button"
              type="button"
              onClick={onRetrySync}
              disabled={syncStatus === "syncing"}
            >
              {syncStatus === "syncing"
                ? "Syncing…"
                : pendingImageCount > 0
                  ? "Connect Drive / retry backup"
                  : "Retry cloud sync"}
            </button>
          </div>
        )}
        {Object.keys(causeCounts).length > 0 && (
          <div className="summary-topics">
            <h2>Why questions were missed</h2>
            <ul>
              {(Object.entries(causeCounts) as [Cause, number][]).map(([cause, count]) => (
                <li key={cause}>{getCauseLabel(cause)}<span>{count}</span></li>
              ))}
            </ul>
          </div>
        )}
        {record.weakTopics.length > 0 && (
          <div className="summary-topics">
            <h2>Topics to revisit</h2>
            <ul>
            {record.weakTopics.map(({ topic, topicId, subjectId, chapterId, questionCount }) => {
              const subject = subjectId ? getSubject(subjectId) : undefined;
              const chapter = subjectId && chapterId
                ? getChapter(subjectId, chapterId)
                : undefined;
              const label = chapter
                ? `${subject?.name ? `${subject.name} · ` : ""}${chapter.name} · ${topic}`
                : topic;
              return (
                <li key={`${subjectId ?? ""}:${chapterId ?? ""}:${topicId ?? topic}`}>
                  {label}<span>{questionCount}</span>
                </li>
              );
            })}
            </ul>
          </div>
        )}
        <details className="summary-details">
          <summary>View question details</summary>
          <ol className="summary-question-list">
            {timedEntries.map(({ questionKey, questionNumber, subjectId, timeMs, attempt }) => {
              const questionCard = attempt?.questionId ? questionById.get(attempt.questionId) : undefined;
              const attemptChapter =
                attempt?.subjectId && attempt.chapterId
                  ? getChapter(attempt.subjectId, attempt.chapterId)
                  : recordChapters.length === 1
                    ? getChapter(
                        recordChapters[0].subjectId,
                        recordChapters[0].chapterId,
                      )
                    : undefined;
              const attemptSubjectId =
                attempt?.subjectId ??
                (recordChapters.length === 1
                  ? recordChapters[0].subjectId
                  : undefined);
              const attemptSubject = attemptSubjectId
                ? getSubject(attemptSubjectId)
                : undefined;
              const outcome = attempt?.result === "right"
                ? timeMs > SMARTER_APPROACH_THRESHOLD_MS ? "Right but slow" : "Right and fast"
                : attempt?.result === "wrong" ? "Wrong"
                : attempt?.result === "couldnt_solve" ? "Couldn’t solve"
                : attempt?.result === "wrong_question" ? "Wrong question"
                : "No result";
              const factCount = questionFactLinks.filter((link) =>
                link.questionId === attempt?.questionId && !link.deletedAt,
              ).length;
              return (
                <li key={questionKey}>
                  <div>
                    <strong>
                      {subjectId && hasMultipleSubjects
                        ? `${getSubject(subjectId)?.name ?? subjectId} · `
                        : ""}
                      {questionNumber === undefined ? "Question" : `Q${questionNumber}`}
                    </strong>
                    {" · "}{outcome} · {formatStopwatch(timeMs)}
                  </div>
                  {attempt?.result === "wrong_question" && !attempt.chapterId ? (
                    <p>Chapter: not assigned</p>
                  ) : attemptChapter ? (
                    <p>
                      Chapter: {attemptSubject?.name ? `${attemptSubject.name} · ` : ""}
                      {attemptChapter.name}
                    </p>
                  ) : null}
                  {questionCard?.promptText && <p>{questionCard.promptText}</p>}
                  {attempt?.cause && <p>Cause: {getCauseLabel(attempt.cause)}</p>}
                  {attempt?.topics.length ? <p>Topics: {attempt.topics.map((topic) => topic.name).join(", ")}</p> : null}
                  {questionCard?.difficulty && <p>Intrinsic difficulty: {questionCard.difficulty}</p>}
                  {factCount > 0 && <p>{factCount} linked fact card{factCount === 1 ? "" : "s"}</p>}
                </li>
              );
            })}
          </ol>
        </details>
        <button className="start-button" onClick={onNewSession}>New session</button>
      </section>
    </main>
  );
}
