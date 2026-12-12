import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { database, type AttemptRecord, type SessionRecord } from "../../database";
import type {
  FactCard,
  FactReviewRecord,
  QuestionCard,
  QuestionFactLink,
} from "../cards/types";
import CardImage from "../images/CardImage";
import MainNavigation from "../navigation/MainNavigation";
import { getLocalDateKey } from "../study-interval/studyInterval";
import type { ResolvedStudyInterval } from "../study-interval/studyInterval";
import {
  getFactRevisionPriority,
  getQuestionRevisionPriority,
} from "./priority";
import {
  createRevisionPlan,
  discardActiveRevision,
  loadActiveRevision,
  pauseFactRevision,
  resumeFactRevision,
  startPlannedRevisionSession,
  submitFactRevision,
  submitQuestionRevisionFeedback,
  updateActiveRevision,
} from "./revisionRepository";
import type {
  ActiveRevisionSnapshot,
  FactRevisionRating,
  QuestionReviewRecord,
  QuestionRevisionResult,
  RevisionPlanRecord,
} from "./types";

type Props = {
  userId: string;
  questions: QuestionCard[];
  facts: FactCard[];
  links: QuestionFactLink[];
  attempts: AttemptRecord[];
  questionReviews: QuestionReviewRecord[];
  factReviews: FactReviewRecord[];
  sessions: SessionRecord[];
  intervals: ResolvedStudyInterval[];
  remainingStudyMinutes: number;
  onNavigate: (tab: "practice" | "revision" | "cards" | "history" | "sync") => void;
  onCommitted: () => Promise<void>;
};

const QUESTION_RESULTS: Array<{
  value: QuestionRevisionResult;
  label: string;
}> = [
  { value: "right", label: "Right" },
  { value: "right_slow", label: "Right · slow" },
  { value: "wrong", label: "Wrong" },
  { value: "couldnt_solve", label: "Couldn’t solve" },
];

const FACT_RATINGS: Array<{ value: FactRevisionRating; label: string }> = [
  { value: "again", label: "Again" },
  { value: "hard", label: "Hard" },
  { value: "good", label: "Good" },
  { value: "easy", label: "Easy" },
];

function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

function getCardText(card: QuestionCard | FactCard | undefined): string {
  return card?.promptText || "This card has no text prompt.";
}

export default function RevisionScreen(props: Props) {
  const {
    userId,
    questions,
    facts,
    links,
    attempts,
    questionReviews,
    factReviews,
    sessions,
    intervals,
    remainingStudyMinutes,
    onNavigate,
    onCommitted,
  } = props;
  const [plans, setPlans] = useState<RevisionPlanRecord[]>([]);
  const [active, setActive] = useState<ActiveRevisionSnapshot | null>(null);
  const [requestedMinutes, setRequestedMinutes] = useState(30);
  const [newFactInputs, setNewFactInputs] = useState<
    Record<string, { promptText: string; contentText: string }>
  >({});
  const [now, setNow] = useState(Date.now());
  const [isLoading, setIsLoading] = useState(true);
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeRef = useRef<ActiveRevisionSnapshot | null>(null);
  activeRef.current = active;

  const refresh = useCallback(async () => {
    const [activeSnapshot, allPlans] = await Promise.all([
      loadActiveRevision(userId),
      databaseRevisionPlans(userId),
    ]);
    setActive(activeSnapshot ?? null);
    setPlans(allPlans);
  }, [userId]);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    void refresh()
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "Could not load revision data.");
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  useEffect(() => {
    const intervalId = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    const handleVisibilityChange = () => {
      const current = activeRef.current;
      if (
        document.visibilityState === "hidden" &&
        current?.kind === "fact_revision" &&
        current.activeSegmentStartedAt !== null
      ) {
        void pauseFactRevision(userId)
          .then(setActive)
          .catch((cause: unknown) => {
            console.error(
              "Could not pause the active fact revision session.",
              cause,
            );
          });
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      const current = activeRef.current;
      if (
        current?.kind === "fact_revision" &&
        current.activeSegmentStartedAt !== null
      ) {
        void pauseFactRevision(userId).catch((cause: unknown) => {
          console.error("Could not pause the active fact revision session.", cause);
        });
      }
    };
  }, [userId]);

  const questionById = useMemo(
    () => new Map(questions.map((card) => [card.id, card])),
    [questions],
  );
  const factById = useMemo(
    () => new Map(facts.map((card) => [card.id, card])),
    [facts],
  );
  const latestQuestions = useMemo(
    () =>
      questions
        .filter((card) => !card.deletedAt)
        .map((card) => ({
          card,
          priority: getQuestionRevisionPriority({
            question: card,
            attempts,
            questionReviews,
            links,
            facts,
            factReviews,
            now,
          }),
        }))
        .sort((left, right) => right.priority - left.priority),
    [questions, attempts, questionReviews, links, facts, factReviews, now],
  );
  const latestFacts = useMemo(
    () =>
      facts
        .filter((card) => !card.deletedAt)
        .map((card) => ({
          card,
          priority: getFactRevisionPriority(card, factReviews, now),
        }))
        .sort((left, right) => right.priority - left.priority),
    [facts, factReviews, now],
  );

  const todayKey = getLocalDateKey(new Date(now));
  const todayPlans = plans.filter((plan) => plan.dateKey === todayKey);
  const activePlan = active
    ? plans.find((plan) => plan.id === active.planId)
    : undefined;
  const activePlannedSession = activePlan?.sessions.find(
    (session) => session.id === active?.plannedSessionId,
  );
  const currentQuestionId =
    active?.kind === "question_revision"
      ? active.questionIds[active.currentQuestionIndex]
      : undefined;
  const currentQuestion = currentQuestionId
    ? questionById.get(currentQuestionId)
    : undefined;
  const currentFactId =
    active?.kind === "fact_revision"
      ? active.factIds[active.currentFactIndex]
      : undefined;
  const currentFact = currentFactId ? factById.get(currentFactId) : undefined;
  const timedQuestionIds =
    active?.kind === "question_revision"
      ? active.questionIds.filter((id) => {
          const currentElapsed =
            active.currentQuestionIndex >= 0 &&
            active.questionIds[active.currentQuestionIndex] === id &&
            active.questionStartedAt !== null
              ? now - active.questionStartedAt
              : 0;
          return (active.timeByQuestionId[id] ?? 0) + currentElapsed > 0;
        })
      : [];
  const remainingSeconds =
    active?.kind === "question_revision" && active.phase === "solving"
      ? Math.max(0, (active.endsAt - now) / 1000)
      : 0;

  useEffect(() => {
    if (
      active?.kind !== "question_revision" ||
      active.phase !== "solving" ||
      remainingSeconds > 0
    ) {
      return;
    }
    void finishQuestionSolving(false).catch(reportError);
  }, [active, remainingSeconds]);

  function reportError(cause: unknown) {
    setError(cause instanceof Error ? cause.message : "Revision action failed.");
    setIsWorking(false);
  }

  async function handleGeneratePlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsWorking(true);
    setError(null);
    try {
      const recentAverage = getRecentAverageQuestionTime(sessions, now);
      const created = await createRevisionPlan({
        userId,
        requestedMinutes,
        remainingStudyMinutes,
        recentAverageQuestionTimeMs: recentAverage,
        questions: latestQuestions.map(({ card, priority }) => ({
          card,
          priority,
          explanation: `Priority ${Math.round(priority)} · ${
            questionReviews.some((review) => review.questionId === card.id)
              ? "based on latest revision feedback"
              : "based on practice history or neutral first-review risk"
          }`,
        })),
        facts: latestFacts.map(({ card, priority }) => ({
          card,
          priority,
          explanation: `Priority ${Math.round(priority)} · interval ${Math.round(
            card.revisionIntervalDays ?? 2,
          )} days`,
        })),
        now: new Date(now),
      });
      setPlans((current) => [created, ...current]);
    } catch (cause) {
      reportError(cause);
    } finally {
      setIsWorking(false);
    }
  }

  async function beginSession(plan: RevisionPlanRecord, sessionId: string) {
    setIsWorking(true);
    setError(null);
    try {
      const snapshot = await startPlannedRevisionSession(
        userId,
        plan.id,
        sessionId,
        Date.now(),
      );
      setActive(snapshot);
      setPlans(await databaseRevisionPlans(userId));
    } catch (cause) {
      reportError(cause);
    } finally {
      setIsWorking(false);
    }
  }

  async function finishQuestionSolving(endedEarly: boolean) {
    if (!active || active.kind !== "question_revision") return;
    const updated = await updateActiveRevision(userId, (current) => {
      if (current.kind !== "question_revision") return current;
      const timeByQuestionId = { ...current.timeByQuestionId };
      const currentId = current.questionIds[current.currentQuestionIndex];
      if (currentId && current.questionStartedAt !== null) {
        timeByQuestionId[currentId] =
          (timeByQuestionId[currentId] ?? 0) +
          Math.max(
            0,
            Math.min(Date.now(), current.endsAt) - current.questionStartedAt,
          );
      }
      return {
        ...current,
        phase: "feedback",
        endedEarly,
        questionStartedAt: null,
        timeByQuestionId,
      };
    });
    setActive(updated);
  }

  async function navigateQuestion(delta: number) {
    if (!active || active.kind !== "question_revision") return;
    const nextIndex = Math.max(
      0,
      Math.min(active.questionIds.length - 1, active.currentQuestionIndex + delta),
    );
    if (nextIndex === active.currentQuestionIndex) return;
    const updated = await updateActiveRevision(userId, (current) => {
      if (current.kind !== "question_revision") return current;
      const timeByQuestionId = { ...current.timeByQuestionId };
      const currentId = current.questionIds[current.currentQuestionIndex];
      if (currentId && current.questionStartedAt !== null) {
        timeByQuestionId[currentId] =
          (timeByQuestionId[currentId] ?? 0) +
          Math.max(
            0,
            Math.min(Date.now(), current.endsAt) - current.questionStartedAt,
          );
      }
      return {
        ...current,
        currentQuestionIndex: nextIndex,
        questionStartedAt: Date.now(),
        timeByQuestionId,
      };
    });
    setActive(updated);
  }

  async function chooseQuestionResult(
    questionId: string,
    result: QuestionRevisionResult,
  ) {
    const updated = await updateActiveRevision(userId, (current) => {
      if (current.kind !== "question_revision") return current;
      const feedbackByQuestionId = {
        ...current.feedbackByQuestionId,
        [questionId]: result,
      };
      const forgottenFactIdsByQuestionId = {
        ...current.forgottenFactIdsByQuestionId,
      };
      if (result === "right" || result === "right_slow") {
        forgottenFactIdsByQuestionId[questionId] = [];
      }
      return { ...current, feedbackByQuestionId, forgottenFactIdsByQuestionId };
    });
    setActive(updated);
  }

  async function toggleForgottenFact(questionId: string, factId: string) {
    const updated = await updateActiveRevision(userId, (current) => {
      if (current.kind !== "question_revision") return current;
      const currentIds = current.forgottenFactIdsByQuestionId[questionId] ?? [];
      const forgottenFactIdsByQuestionId = {
        ...current.forgottenFactIdsByQuestionId,
        [questionId]: currentIds.includes(factId)
          ? currentIds.filter((id) => id !== factId)
          : [...currentIds, factId],
      };
      return { ...current, forgottenFactIdsByQuestionId };
    });
    setActive(updated);
  }

  async function addNewForgottenFact(
    event: FormEvent<HTMLFormElement>,
    questionId: string,
  ) {
    event.preventDefault();
    const input = newFactInputs[questionId] ?? { promptText: "", contentText: "" };
    const promptText = input.promptText.trim();
    const contentText = input.contentText.trim();
    if (!promptText || !contentText) {
      setError("Enter both a recall prompt and its answer.");
      return;
    }
    const updated = await updateActiveRevision(userId, (current) => {
      if (current.kind !== "question_revision") return current;
      const newFactDraftsByQuestionId = {
        ...current.newFactDraftsByQuestionId,
        [questionId]: [
          ...(current.newFactDraftsByQuestionId[questionId] ?? []),
          { promptText, contentText },
        ],
      };
      return { ...current, newFactDraftsByQuestionId };
    });
    setActive(updated);
    setNewFactInputs((current) => ({
      ...current,
      [questionId]: { promptText: "", contentText: "" },
    }));
    setError(null);
  }

  async function removeNewForgottenFact(questionId: string, index: number) {
    const updated = await updateActiveRevision(userId, (current) => {
      if (current.kind !== "question_revision") return current;
      const newFactDraftsByQuestionId = {
        ...current.newFactDraftsByQuestionId,
        [questionId]: (current.newFactDraftsByQuestionId[questionId] ?? [])
          .filter((_, draftIndex) => draftIndex !== index),
      };
      return { ...current, newFactDraftsByQuestionId };
    });
    setActive(updated);
  }

  async function finishQuestionFeedback() {
    if (!active || active.kind !== "question_revision") return;
    setIsWorking(true);
    setError(null);
    try {
      const record = await submitQuestionRevisionFeedback(userId, {
        endedEarly: active.endedEarly,
        feedbackByQuestionId: active.feedbackByQuestionId,
        forgottenFactIdsByQuestionId: active.forgottenFactIdsByQuestionId,
        newFactDraftsByQuestionId: active.newFactDraftsByQuestionId,
      });
      setActive(null);
      await onCommitted();
      await refresh();
      void record;
    } catch (cause) {
      reportError(cause);
    } finally {
      setIsWorking(false);
    }
  }

  async function revealFact() {
    if (!active || active.kind !== "fact_revision" || !currentFactId) return;
    const updated = await updateActiveRevision(userId, (current) =>
      current.kind === "fact_revision"
        ? {
            ...current,
            revealedFactIds: current.revealedFactIds.includes(currentFactId)
              ? current.revealedFactIds
              : [...current.revealedFactIds, currentFactId],
          }
        : current,
    );
    setActive(updated);
  }

  async function rateFact(rating: FactRevisionRating) {
    if (!active || active.kind !== "fact_revision" || !currentFactId) return;
    const nextIndex = active.currentFactIndex + 1;
    const ratingsByFactId = { ...active.ratingsByFactId, [currentFactId]: rating };
    if (nextIndex >= active.factIds.length) {
      setIsWorking(true);
      setError(null);
      try {
        await submitFactRevision(userId, { ratingsByFactId });
        setActive(null);
        await onCommitted();
        await refresh();
      } catch (cause) {
        reportError(cause);
      } finally {
        setIsWorking(false);
      }
      return;
    }
    const updated = await updateActiveRevision(userId, (current) =>
      current.kind === "fact_revision"
        ? {
            ...current,
            ratingsByFactId,
            currentFactIndex: nextIndex,
          }
        : current,
    );
    setActive(updated);
  }

  async function toggleFactPause() {
    setIsWorking(true);
    setError(null);
    try {
      const updated =
        active?.kind === "fact_revision" &&
        active.activeSegmentStartedAt !== null
          ? await pauseFactRevision(userId)
          : await resumeFactRevision(userId);
      setActive(updated);
    } catch (cause) {
      reportError(cause);
    } finally {
      setIsWorking(false);
    }
  }

  async function previousFact() {
    if (!active || active.kind !== "fact_revision" || active.currentFactIndex === 0) {
      return;
    }
    const updated = await updateActiveRevision(userId, (current) =>
      current.kind === "fact_revision"
        ? { ...current, currentFactIndex: Math.max(0, current.currentFactIndex - 1) }
        : current,
    );
    setActive(updated);
  }

  async function handleDiscardActive() {
    if (!window.confirm("Discard this unfinished revision session? No review progress will be saved.")) {
      return;
    }
    setIsWorking(true);
    setError(null);
    try {
      await discardActiveRevision(userId);
      setActive(null);
      await refresh();
    } catch (cause) {
      reportError(cause);
    } finally {
      setIsWorking(false);
    }
  }

  async function updateQuestionFeedback(
    questionId: string,
    result: QuestionRevisionResult,
  ) {
    await chooseQuestionResult(questionId, result);
  }

  const allAttemptedQuestionsRated =
    active?.kind === "question_revision" &&
    timedQuestionIds.every((id) => Boolean(active.feedbackByQuestionId[id]));
  const isFactRevealed =
    active?.kind === "fact_revision" &&
    Boolean(currentFactId && active.revealedFactIds.includes(currentFactId));

  return (
    <main className="cards-shell revision-shell">
      <header className="cards-header">
        <div>
          <p className="eyebrow">MEASURE · ADAPTIVE REVIEW</p>
          <h1>Revision</h1>
          <p>Let your review history decide what deserves attention next.</p>
        </div>
      </header>

      {error && <p className="database-error" role="alert">{error}</p>}

      {isLoading ? (
        <section className="revision-panel"><p>Loading your revision workspace…</p></section>
      ) : active?.kind === "question_revision" ? (
        <section className="revision-panel" aria-live="polite">
          <div className="revision-session-heading">
            <div>
              <p className="eyebrow">QUESTION REVISION</p>
              <h2>{active.phase === "solving" ? "Solve first. Review after." : "End feedback"}</h2>
              {activePlannedSession && (
                <p className="revision-note">{activePlannedSession.plannedDurationMinutes} minute session</p>
              )}
            </div>
            <div className={`revision-countdown ${remainingSeconds < 60 ? "is-low" : ""}`}>
              {active.phase === "solving" ? formatTime(remainingSeconds) : "Feedback"}
            </div>
          </div>
          {active.phase === "solving" ? (
            <>
              <p className="revision-progress">
                Question {active.currentQuestionIndex + 1} of {active.questionIds.length}
                {" · "}
                {formatTime(
                  (active.timeByQuestionId[currentQuestionId ?? ""] ?? 0) / 1000 +
                    (active.questionStartedAt === null
                      ? 0
                      : (now - active.questionStartedAt) / 1000),
                )}{" "}
                on this question
              </p>
              <article className="revision-card">
                <p>{getCardText(currentQuestion)}</p>
                <CardImage imageId={currentQuestion?.promptImageId} alt="Question prompt" />
              </article>
              <div className="revision-actions">
                <button
                  type="button"
                  className="account-secondary-button"
                  disabled={active.currentQuestionIndex === 0}
                  onClick={() => void navigateQuestion(-1).catch(reportError)}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="account-secondary-button"
                  disabled={active.currentQuestionIndex === active.questionIds.length - 1}
                  onClick={() => void navigateQuestion(1).catch(reportError)}
                >
                  Next question
                </button>
                <button
                  type="button"
                  className="start-button"
                  onClick={() => void finishQuestionSolving(true).catch(reportError)}
                >
                  End and give feedback
                </button>
              </div>
              <p className="revision-note">
                Solutions stay hidden until you end the session. Leaving the page does not pause this timer.
              </p>
            </>
          ) : (
            <>
              <p className="revision-note">
                {active.endedEarly
                  ? "You ended early. Questions with no recorded time remain unattempted."
                  : "The timer ended. Review every question you spent time on."}
              </p>
              {active.questionIds.map((questionId) => {
                const question = questionById.get(questionId);
                const timeMs = active.timeByQuestionId[questionId] ?? 0;
                if (timeMs <= 0) {
                  return (
                    <article className="revision-card is-unattempted" key={questionId}>
                      <strong>Unattempted</strong>
                      <p>{getCardText(question)}</p>
                      <CardImage imageId={question?.promptImageId} alt="Question prompt" />
                    </article>
                  );
                }
                const result = active.feedbackByQuestionId[questionId];
                const forgotten = active.forgottenFactIdsByQuestionId[questionId] ?? [];
                const questionLinks = links.filter(
                  (link) => link.questionId === questionId && !link.deletedAt,
                );
                const questionFacts = questionLinks
                  .map((link) => factById.get(link.factId))
                  .filter((fact): fact is FactCard => Boolean(fact && !fact.deletedAt));
                return (
                  <article className="revision-feedback-card" key={questionId}>
                    <div className="revision-card">
                      <p>{getCardText(question)}</p>
                      <CardImage imageId={question?.promptImageId} alt="Question prompt" />
                    </div>
                    <div className="revision-solution">
                      <h3>Solution</h3>
                      {question?.solutionText && <p>{question.solutionText}</p>}
                      {(question?.solutionImageIds ??
                        (question?.solutionImageId ? [question.solutionImageId] : [])
                      ).map((imageId) => (
                        <CardImage key={imageId} imageId={imageId} alt="Question solution" />
                      ))}
                      {question?.keyInsight && <p><strong>Key insight:</strong> {question.keyInsight}</p>}
                    </div>
                    <p className="revision-progress">
                      Time: {formatTime(timeMs / 1000)}
                    </p>
                    <div className="revision-rating-grid" aria-label="Question outcome">
                      {QUESTION_RESULTS.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          className={result === option.value ? "selected" : ""}
                          aria-pressed={result === option.value}
                          onClick={() => void updateQuestionFeedback(questionId, option.value).catch(reportError)}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                    {(result === "wrong" || result === "couldnt_solve") && (
                      <fieldset className="revision-forgotten-facts">
                        <legend>Which linked facts did you forget? (optional)</legend>
                        {questionFacts.length === 0 ? (
                          <p>No linked fact cards yet.</p>
                        ) : questionFacts.map((fact) => (
                          <label key={fact.id}>
                            <input
                              type="checkbox"
                              checked={forgotten.includes(fact.id)}
                              onChange={() => void toggleForgottenFact(questionId, fact.id).catch(reportError)}
                            />
                            <span>{fact.promptText || fact.contentText}</span>
                          </label>
                        ))}
                        {(active.newFactDraftsByQuestionId[questionId] ?? []).map(
                          (draft, index) => (
                            <div className="revision-new-fact" key={`${questionId}-${index}`}>
                              <span>New forgotten fact: {draft.promptText}</span>
                              <button
                                type="button"
                                className="account-text-button"
                                onClick={() => void removeNewForgottenFact(questionId, index).catch(reportError)}
                              >
                                Remove
                              </button>
                            </div>
                          ),
                        )}
                        <form
                          className="revision-new-fact-form"
                          onSubmit={(event) => void addNewForgottenFact(event, questionId).catch(reportError)}
                        >
                          <label>
                            New fact prompt
                            <input
                              value={newFactInputs[questionId]?.promptText ?? ""}
                              onChange={(event) => setNewFactInputs((current) => ({
                                ...current,
                                [questionId]: {
                                  ...current[questionId],
                                  promptText: event.target.value,
                                  contentText: current[questionId]?.contentText ?? "",
                                },
                              }))}
                            />
                          </label>
                          <label>
                            Answer
                            <textarea
                              value={newFactInputs[questionId]?.contentText ?? ""}
                              onChange={(event) => setNewFactInputs((current) => ({
                                ...current,
                                [questionId]: {
                                  ...current[questionId],
                                  promptText: current[questionId]?.promptText ?? "",
                                  contentText: event.target.value,
                                },
                              }))}
                            />
                          </label>
                          <button type="submit" className="account-secondary-button">
                            Add as forgotten
                          </button>
                        </form>
                      </fieldset>
                    )}
                  </article>
                );
              })}
              <button
                type="button"
                className="start-button"
                disabled={!allAttemptedQuestionsRated || isWorking}
                onClick={() => void finishQuestionFeedback()}
              >
                {isWorking ? "Saving reviews…" : "Save revision feedback"}
              </button>
            </>
          )}
        </section>
      ) : active?.kind === "fact_revision" ? (
        <section className="revision-panel" aria-live="polite">
          <div className="revision-session-heading">
            <div>
              <p className="eyebrow">FACT REVISION</p>
              <h2>Recall before revealing</h2>
            </div>
            <button
              type="button"
              className="account-secondary-button"
              disabled={isWorking}
              onClick={() => void toggleFactPause()}
            >
              {active.activeSegmentStartedAt === null ? "Resume" : "Pause"}
            </button>
          </div>
          <p className="revision-progress">
            Fact {active.currentFactIndex + 1} of {active.factIds.length}
          </p>
          {active.currentFactIndex > 0 && (
            <button
              type="button"
              className="account-secondary-button"
              disabled={isWorking}
              onClick={() => void previousFact().catch(reportError)}
            >
              Previous fact
            </button>
          )}
          {active.activeSegmentStartedAt === null && (
            <p className="revision-note">Paused. Your place and ratings are saved on this device.</p>
          )}
          <article className="revision-card">
            <p>{currentFact?.promptText || "Recall the fact shown on the card."}</p>
            <CardImage imageId={currentFact?.promptImageId} alt="Fact-card recall prompt" />
            {isFactRevealed && (
              <div className="revision-solution">
                {currentFact?.contentText && <p>{currentFact.contentText}</p>}
                <CardImage imageId={currentFact?.contentImageId} alt="Fact-card answer" />
                {currentFact?.wrongBelief && <p><strong>Common trap:</strong> {currentFact.wrongBelief}</p>}
              </div>
            )}
          </article>
          {!isFactRevealed ? (
            <button
              type="button"
              className="start-button"
              disabled={active.activeSegmentStartedAt === null}
              onClick={() => void revealFact().catch(reportError)}
            >
              Reveal answer
            </button>
          ) : (
            <>
              <p className="revision-note">How well did you recall it?</p>
              <div className="revision-rating-grid">
                {FACT_RATINGS.map((rating) => (
                  <button
                    key={rating.value}
                    type="button"
                    disabled={active.activeSegmentStartedAt === null || isWorking}
                    onClick={() => void rateFact(rating.value).catch(reportError)}
                  >
                    {rating.label}
                  </button>
                ))}
              </div>
            </>
          )}
          <button
            type="button"
            className="revision-discard-button"
            disabled={isWorking}
            onClick={() => void handleDiscardActive()}
          >
            Discard unfinished session
          </button>
        </section>
      ) : (
        <>
          <section className="revision-panel">
            <div className="revision-session-heading">
              <div>
                <p className="eyebrow">TODAY’S AVAILABLE STUDY TIME</p>
                <h2>{Math.floor(remainingStudyMinutes)} min remaining</h2>
              </div>
            </div>
            {intervals.length === 0 ? (
              <p className="revision-note">There are no remaining Study Intervals today. Set up your weekly schedule to prepare revision sessions.</p>
            ) : (
              <form className="revision-plan-form" onSubmit={(event) => void handleGeneratePlan(event)}>
                <label>
                  How many minutes should Measure plan?
                  <input
                    type="number"
                    min="1"
                    max={Math.floor(remainingStudyMinutes)}
                    value={requestedMinutes}
                    onChange={(event) => setRequestedMinutes(Number(event.target.value))}
                    required
                  />
                </label>
                <button
                  type="submit"
                  className="start-button"
                  disabled={isWorking || remainingStudyMinutes < 1}
                >
                  {isWorking ? "Preparing your plan…" : "Prepare revision plan"}
                </button>
                <p className="revision-note">
                  Plans are split 60% questions / 40% facts, packed into separate sessions of up to 30 minutes. Unused time moves to the other queue.
                </p>
              </form>
            )}
            {todayPlans.length === 0 && (
              <p className="revision-note">
                {latestQuestions.length + latestFacts.length === 0
                  ? "Save question and fact cards during practice to build your revision bank."
                  : `Ready to select from ${latestQuestions.length} questions and ${latestFacts.length} fact cards. Cards remain eligible; priority controls ordering.`}
              </p>
            )}
          </section>
          {todayPlans.map((plan) => (
            <section className="revision-panel" key={plan.id}>
              <h2>Your prepared sessions</h2>
              <div className="revision-plan-list">
                {plan.sessions.length === 0 ? (
                  <p>No eligible cards fit the requested revision time.</p>
                ) : plan.sessions.map((session, index) => (
                  <article className="revision-plan-item" key={session.id}>
                    <div>
                      <p className="eyebrow">{session.kind === "question_revision" ? "QUESTIONS" : "FACT CARDS"}</p>
                      <h3>{session.plannedDurationMinutes} min · {session.kind === "question_revision" ? session.questionIds.length : session.factIds.length} cards</h3>
                      <p>
                        {session.kind === "question_revision"
                          ? session.questionIds.slice(0, 3).map((id) => questionById.get(id)?.chapterId).filter(Boolean).join(" · ")
                          : session.factIds.slice(0, 3).map((id) => factById.get(id)?.chapterId).filter(Boolean).join(" · ")}
                      </p>
                      <details>
                        <summary>Why these cards?</summary>
                        <ul>
                          {Object.entries(session.explanationByCardId).slice(0, 5).map(([id, reason]) => (
                            <li key={id}>{reason}</li>
                          ))}
                        </ul>
                      </details>
                    </div>
                    {session.status === "completed" ? (
                      <span className="revision-completed-label">Completed</span>
                    ) : (
                      <button
                        type="button"
                        className="account-secondary-button"
                        disabled={isWorking || Boolean(active)}
                        onClick={() => void beginSession(plan, session.id)}
                      >
                        Start session {index + 1}
                      </button>
                    )}
                  </article>
                ))}
              </div>
            </section>
          ))}
          {latestQuestions.length + latestFacts.length > 0 && (
            <section className="revision-panel">
              <h2>Priority queue</h2>
              <ol className="revision-priority-list">
                {[
                  ...latestQuestions.slice(0, 3).map(({ card, priority }) => ({
                    id: card.id,
                    type: "Question",
                    label: card.promptText || card.chapterId,
                    priority,
                  })),
                  ...latestFacts.slice(0, 3).map(({ card, priority }) => ({
                    id: card.id,
                    type: "Fact",
                    label: card.promptText || card.chapterId,
                    priority,
                  })),
                ]
                  .sort((left, right) => right.priority - left.priority)
                  .slice(0, 5)
                  .map((item) => (
                    <li key={item.id}>
                      <span>{item.type} · {item.label}</span>
                      <strong>{Math.round(item.priority)}</strong>
                    </li>
                  ))}
              </ol>
            </section>
          )}
        </>
      )}
      <MainNavigation activeTab="revision" onNavigate={onNavigate} />
    </main>
  );
}

async function databaseRevisionPlans(userId: string): Promise<RevisionPlanRecord[]> {
  return database.revisionPlans
    .where("ownerUserId")
    .equals(userId)
    .reverse()
    .sortBy("generatedAt");
}

function getRecentAverageQuestionTime(
  sessions: SessionRecord[],
  now: number,
): number | null {
  const rows = sessions.filter((session) => {
    if (
      session.sessionKind !== "practice" &&
      session.sessionKind !== "question_revision"
    ) {
      return false;
    }
    const endedAt = Date.parse(session.endedAt);
    return (
      Number.isFinite(endedAt) &&
      endedAt >= now - 7 * 86_400_000 &&
      endedAt <= now &&
      session.timedQuestionCount > 0
    );
  });
  if (rows.length === 0) return null;
  let totalTime = 0;
  let totalQuestions = 0;
  for (const session of rows) {
    const questionCount = session.timedQuestionCount;
    const average = session.avgTimePerQuestionMs ??
      session.activeTimeMs / questionCount;
    totalTime += average * questionCount;
    totalQuestions += questionCount;
  }
  return totalQuestions > 0 ? totalTime / totalQuestions : null;
}
