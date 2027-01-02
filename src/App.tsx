import { useEffect, useMemo, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import {
  database,
  type AttemptRecord,
  type ChapterThresholdRecord,
  type SessionRecord,
  type StudyDaySnapshotRecord,
  type PendingFeedbackRecord,
} from "./database";
import type { QuestionReviewRecord } from "./features/revision/types";
import type {
  FactCard,
  FactCardInput,
  FactReviewRecord,
  QuestionCard,
  QuestionCardInput,
  QuestionDifficulty,
  QuestionFactLink,
} from "./features/cards/types";
import {
  buildFactCardRecord,
  buildQuestionCardRecord,
  createFactCard,
  createFactCardAndLink,
  linkQuestionAndFact,
  softDeleteFactCard,
  softDeleteQuestionCard,
  unlinkQuestionAndFact,
  updateFactCard,
  updateQuestionCard,
} from "./features/cards/cardRepository";
import {
  assignLocalSessionsToUser,
  syncAccountSessions,
} from "./cloudSync";
import SearchSelect from "./SearchSelect";
import { supabase, supabaseConfigured } from "./supabase";
import {
  getChapter,
  getSubject,
  jeeSyllabus,
} from "./syllabus";
import {
  finishSessionAt,
  getInactivityPrompt,
  recoverSessionSnapshot,
  stopQuestionAtInactivityPrompt,
} from "./features/practice/sessionLifecycle";
import type {
  ActiveSession,
  ActiveSessionSnapshot,
  InactivityWarning,
  QuestionKey,
  QuestionResult,
  SessionSetup,
} from "./features/practice/types";
import {
  getActiveQuestionKey,
  getFeedbackChapter,
  getQuestionContext,
  getQuestionKey,
  getTimedQuestionKeys,
} from "./features/practice/types";
import {
  recordQuestionTime,
  normalizeQuestionTracks,
  switchQuestionSubject,
} from "./features/practice/questionTracks";
import { SMARTER_APPROACH_THRESHOLD_MS } from "./features/practice/feedbackFlow";
import {
  formatStopwatch,
} from "./features/practice/TimerDisplay";
import { clearDriveAuthorization, driveImageStore, getDriveConnectionStatus, hasDriveConnection, prepareDriveConnection, processUploadQueue, retryFailedUploads } from "./features/images/driveImageStore";
import { queueImagesForUpload } from "./features/images/imageRepository";
import { validateAttempt } from "./lib/causes";
import type { Cause, SlipSubtype } from "./lib/causes";
import SessionRecoveryScreen from "./features/practice/SessionRecoveryScreen";
import PracticeSessionScreen from "./features/practice/PracticeSessionScreen";
import SessionFeedbackScreen from "./features/practice/SessionFeedbackScreen";
import PendingFeedbackScreen from "./features/practice/PendingFeedbackScreen";
import SessionSummaryScreen from "./features/practice/SessionSummaryScreen";
import AccountPanel from "./features/account/AccountPanel";
import CardsScreen from "./features/cards/CardsScreen";
import MainNavigation from "./features/navigation/MainNavigation";
import SyncScreen from "./features/sync/SyncScreen";
import StudyIntervalPanel from "./features/study-interval/StudyIntervalPanel";
import StatSection from "./features/home/StatSection";
import StreakScreen from "./features/home/StreakScreen";
import RevisionScreen from "./features/revision/RevisionScreen";
import { loadActiveRevision } from "./features/revision/revisionRepository";
import { getLocalDateKey } from "./lib/homeStats";
import { getActiveStudyInterval, getPracticeSessionEndAt, getRemainingScheduledMinutes, resolveDayIntervals } from "./features/study-interval/studyInterval";
import { getOrCreateStudyDaySnapshot, syncStudySchedule } from "./features/study-interval/studyIntervalRepository";
import { getFeedbackDeadlineAt, isFeedbackExpired } from "./features/study-interval/feedbackDeadline";
import TabScreenTransition from "./design-system/TabScreenTransition";

const DURATIONS = [30, 45, 60, 90, 120, 180];
const ACTIVE_SESSION_SAVE_DEBOUNCE_MS = 300;
const ACTIVE_SESSION_ID_PREFIX = "current:";

function activeSessionId(ownerUserId: string): string {
  return `${ACTIVE_SESSION_ID_PREFIX}${ownerUserId}`;
}

function App() {
  const [activeTab, setActiveTab] = useState<"practice" | "revision" | "cards" | "history" | "streak" | "sync" | "pending-feedback">(
    "practice",
  );
  const [setup, setSetup] = useState<SessionSetup>({
    selectedChapters: [],
    duration: 60,
    startingQuestion: 1,
  });
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [pendingFeedback, setPendingFeedback] = useState<PendingFeedbackRecord[]>([]);
  const [editingPendingFeedbackId, setEditingPendingFeedbackId] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [recoveryCandidate, setRecoveryCandidate] =
    useState<ActiveSessionSnapshot | null>(null);
  const [isLoadingActiveSession, setIsLoadingActiveSession] = useState(true);
  const [pendingWarning, setPendingWarning] =
    useState<InactivityWarning | null>(null);
  const [persistenceError, setPersistenceError] = useState<string | null>(null);
  const [savedSessions, setSavedSessions] = useState<SessionRecord[]>([]);
  const [studyDaySnapshots, setStudyDaySnapshots] = useState<StudyDaySnapshotRecord[]>([]);
  const [chapterThresholds, setChapterThresholds] = useState<Record<string, number>>({});
  const [questionCards, setQuestionCards] = useState<QuestionCard[]>([]);
  const [factCards, setFactCards] = useState<FactCard[]>([]);
  const [questionFactLinks, setQuestionFactLinks] = useState<QuestionFactLink[]>([]);
  const [factReviews, setFactReviews] = useState<FactReviewRecord[]>([]);
  const [questionReviews, setQuestionReviews] = useState<QuestionReviewRecord[]>([]);
  const [attemptRecords, setAttemptRecords] = useState<AttemptRecord[]>([]);
  const [isLoadingSessions, setIsLoadingSessions] = useState(true);
  const [isSavingSession, setIsSavingSession] = useState(false);
  const [databaseError, setDatabaseError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [studyIntervalError, setStudyIntervalError] = useState<string | null>(null);
  const [isStartingSession, setIsStartingSession] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const sessionAccountId = useRef<string | null>(null);
  const visiblePendingFeedback = useMemo(
    () =>
      authUser
        ? pendingFeedback.filter((item) => item.ownerUserId === authUser.id)
        : [],
    [authUser?.id, pendingFeedback],
  );
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isSubmittingAuth, setIsSubmittingAuth] = useState(false);
  const [syncStatus, setSyncStatus] = useState<
    "idle" | "syncing" | "synced" | "offline" | "error"
  >("idle");
  const [syncError, setSyncError] = useState<string | null>(null);
  const [driveConnectionStatus, setDriveConnectionStatus] = useState<"loading" | "idle" | "connecting" | "connected" | "error">("loading");
  const [driveConnectionError, setDriveConnectionError] = useState<string | null>(null);
  const [unassignedSessionCount, setUnassignedSessionCount] = useState(0);
  const [unassignedCardCount, setUnassignedCardCount] = useState(0);
  const [pendingPhotoCount, setPendingPhotoCount] = useState(0);
  const [syncPhase, setSyncPhase] = useState<"sessions" | "photos" | "finalizing" | null>(null);
  const [syncingSessionId, setSyncingSessionId] = useState<string | null>(null);
  const [syncingFactCardId, setSyncingFactCardId] = useState<string | null>(null);
  const [photoUploadProgress, setPhotoUploadProgress] = useState({ completed: 0, total: 0, failed: 0, currentImageId: null as string | null });
  const [syncDriveProgress, setSyncDriveProgress] = useState<Record<string, { completed: number; total: number; failed: number }>>({});
  const syncInProgress = useRef(false);
  const syncRequestedAgain = useRef(false);
  const sessionRef = useRef<ActiveSession | null>(null);
  const recoveryCandidateRef = useRef<ActiveSessionSnapshot | null>(null);
  const lastInteractionAtRef = useRef(Date.now());
  const pendingWarningRef = useRef<InactivityWarning | null>(null);
  const activeSessionWriteTimeout = useRef<number | null>(null);
  const activeSessionWriteQueue = useRef<Promise<void>>(Promise.resolve());
  const previousAuthUserId = useRef<string | null>(null);
  const driveOAuthReturnPending = useRef(new URLSearchParams(window.location.search).has("drive_connection"));
  const accountDataLoadVersion = useRef(0);
  const expiredSessionCleanupInProgress = useRef(false);

  useEffect(() => {
    const nextUserId = authUser?.id ?? null;
    if (previousAuthUserId.current && previousAuthUserId.current !== nextUserId) {
      clearDriveAuthorization();
      setDriveConnectionStatus("idle");
      setDriveConnectionError(null);
    }
    previousAuthUserId.current = nextUserId;
  }, [authUser?.id]);

  useEffect(() => {
    let cancelled = false;
    if (!authUser) {
      setStudyDaySnapshots([]);
      setChapterThresholds({});
      return () => { cancelled = true; };
    }

    void (async () => {
      try {
        // Load the recurring schedule before creating today's immutable snapshot.
        const scheduleSync = await syncStudySchedule(authUser.id);
        if (scheduleSync.error) {
          setStudyIntervalError(
            `Could not sync your Study Interval schedule. The local schedule remains available. ${scheduleSync.error}`,
          );
        }
        await getOrCreateStudyDaySnapshot(authUser.id, new Date());
        const [snapshots, thresholdRecords] = await Promise.all([
          database.studyDaySnapshots.where("ownerUserId").equals(authUser.id).toArray(),
          database.chapterThresholds.where("ownerUserId").equals(authUser.id).toArray(),
        ]);
        if (cancelled) return;
        setStudyDaySnapshots(snapshots);
        setChapterThresholds(Object.fromEntries(
          thresholdRecords.map((record: ChapterThresholdRecord) => [record.chapterId, record.threshold]),
        ));
      } catch (error) {
        if (!cancelled) {
          setDatabaseError(
            error instanceof Error
              ? `Could not load home statistics settings: ${error.message}`
              : "Could not load home statistics settings.",
          );
        }
      }
    })();

    return () => { cancelled = true; };
  }, [authUser?.id]);

  async function refreshCardData(expectedVersion?: number) {
    const [questions, facts, links, attempts, reviews, revisionReviews] = await Promise.all([
      database.questions.toArray(),
      database.factCards.toArray(),
      database.questionFactLinks.toArray(),
      database.attempts.toArray(),
      database.factReviews.toArray(),
      database.questionReviews.toArray(),
    ]);
    if (
      expectedVersion !== undefined &&
      expectedVersion !== accountDataLoadVersion.current
    ) {
      return;
    }
    // Signed-in accounts must never see unassigned records or records owned
    // by another account. Anonymous mode is limited to unassigned local data.
    const belongsToCurrentAccount = (ownerUserId?: string) =>
      authUser ? ownerUserId === authUser.id : !ownerUserId;
    setQuestionCards(questions.filter((card) => belongsToCurrentAccount(card.ownerUserId)));
    setFactCards(facts.filter((card) => belongsToCurrentAccount(card.ownerUserId)));
    setQuestionFactLinks(links.filter((link) => belongsToCurrentAccount(link.ownerUserId)));
    setAttemptRecords(attempts.filter((attempt) => belongsToCurrentAccount(attempt.ownerUserId)));
    setFactReviews(reviews.filter((review) => belongsToCurrentAccount(review.ownerUserId)));
    setQuestionReviews(
      revisionReviews.filter((review) => belongsToCurrentAccount(review.ownerUserId)),
    );
    setUnassignedCardCount(
      questions.filter((card) => !card.ownerUserId).length +
        facts.filter((card) => !card.ownerUserId).length +
        links.filter((link) => !link.ownerUserId).length,
    );
  }

  function navigate(tab: "practice" | "revision" | "cards" | "history" | "streak" | "sync" | "pending-feedback") {
    setActiveTab(tab);
  }

  sessionRef.current = session;
  recoveryCandidateRef.current = recoveryCandidate;
  pendingWarningRef.current = pendingWarning;

  function persistActiveSessionSnapshot() {
    const currentSession = sessionRef.current;
    if (
      !authUser ||
      !currentSession ||
      currentSession.ownerUserId !== authUser.id ||
      currentSession.phase === "summary"
    ) {
      return Promise.resolve();
    }

    const snapshot: ActiveSessionSnapshot = {
      id: activeSessionId(authUser.id),
      ownerUserId: authUser.id,
      session: currentSession,
      lastInteractionAt: lastInteractionAtRef.current,
      pendingWarning: pendingWarningRef.current,
      savedAt: Date.now(),
    };
    const write = activeSessionWriteQueue.current
      .catch(() => undefined)
      .then(() => database.activeSession.put(snapshot))
      .then(() => {
        setPersistenceError(null);
      })
      .catch((error: unknown) => {
        setPersistenceError(
          error instanceof Error
            ? `Could not preserve the active session: ${error.message}`
            : "Could not preserve the active session.",
        );
      });
    activeSessionWriteQueue.current = write;
    return write;
  }

  function scheduleActiveSessionSave() {
    if (activeSessionWriteTimeout.current !== null) {
      window.clearTimeout(activeSessionWriteTimeout.current);
    }
    activeSessionWriteTimeout.current = window.setTimeout(() => {
      activeSessionWriteTimeout.current = null;
      void persistActiveSessionSnapshot();
    }, ACTIVE_SESSION_SAVE_DEBOUNCE_MS);
  }

  async function clearActiveSessionSnapshot() {
    if (!authUser) throw new Error("Sign in to clear this account’s active session.");
    if (activeSessionWriteTimeout.current !== null) {
      window.clearTimeout(activeSessionWriteTimeout.current);
      activeSessionWriteTimeout.current = null;
    }
    await activeSessionWriteQueue.current;
    await database.activeSession.delete(activeSessionId(authUser.id));
    setPersistenceError(null);
  }
  async function discardExpiredPendingSession(pendingSession: ActiveSession) {
    if (!authUser || pendingSession.ownerUserId !== authUser.id) {
      throw new Error("This pending session belongs to a different account.");
    }
    // Remove the pending session snapshot, then clean only its unreferenced,
    // account-owned local image drafts. Never cascade into independently saved cards.
    const activeSnapshot = authUser
      ? await database.activeSession.get(activeSessionId(authUser.id))
      : undefined;
    if (activeSnapshot?.session.startedAt === pendingSession.startedAt) {
      await clearActiveSessionSnapshot();
    }
    const candidateImageIds = new Set<string>();
    Object.values(pendingSession.feedback).forEach((feedback) => {
      const questionDraft = feedback.questionDraft;
      const smarterDraft = feedback.smarterApproachDraft;
      const factDraft = feedback.factDraft;
      [
        questionDraft?.promptImageId,
        questionDraft?.solutionImageId,
        ...(questionDraft?.solutionImageIds ?? []),
        smarterDraft?.solutionImageId,
        ...(smarterDraft?.solutionImageIds ?? []),
        factDraft?.promptImageId,
        factDraft?.contentImageId,
      ].forEach((id) => { if (id) candidateImageIds.add(id); });
    });
    if (!authUser) return;
    const ownerUserId = authUser.id;
    const [questions, facts] = await Promise.all([
      database.questions.toArray(),
      database.factCards.toArray(),
    ]);
    // A fact card is independent of the practice session that prompted it.
    // Detach its optional attempt provenance when that attempt is discarded.
    const discardedAttemptIds = new Set(
      Object.values(pendingSession.feedback)
        .map((feedback) => feedback.attemptId)
        .filter((id): id is string => Boolean(id)),
    );
    const factsToDetach = facts.filter((card) =>
      card.ownerUserId === authUser.id &&
      Boolean(card.createdFromAttemptId && discardedAttemptIds.has(card.createdFromAttemptId)),
    );
    if (factsToDetach.length > 0) {
      const detachedAt = new Date().toISOString();
      await database.transaction("rw", database.factCards, async () => {
        for (const card of factsToDetach) {
          const detached: FactCard = {
            ...card,
            syncStatus: "pending",
            updatedAt: detachedAt,
          };
          delete detached.createdFromAttemptId;
          await database.factCards.put(detached);
        }
      });
      await refreshCardData();
    }
    if (candidateImageIds.size === 0) return;
    const referencedImageIds = new Set<string>();
    questions.forEach((card) => [
      card.promptImageId, card.solutionImageId, card.smarterApproachImageId,
      ...(card.solutionImageIds ?? []),
    ].forEach((id) => { if (id) referencedImageIds.add(id); }));
    facts.forEach((card) => [card.promptImageId, card.contentImageId]
      .forEach((id) => { if (id) referencedImageIds.add(id); }));
    const candidateIds = Array.from(candidateImageIds).filter((id) => !referencedImageIds.has(id));
    if (candidateIds.length === 0) return;
    const rows = await database.localImages.bulkGet(candidateIds);
    const deletableIds = candidateIds.filter((_, index) =>
      rows[index]?.ownerUserId === ownerUserId &&
      ["local", "pending", "failed"].includes(rows[index]!.status),
    );
    if (deletableIds.length === 0) return;
    await database.transaction("rw", database.localImages, database.localImageBlobs, async () => {
      await database.localImages.bulkDelete(deletableIds);
      await database.localImageBlobs.bulkDelete(deletableIds);
    });
  }

  useEffect(() => {
    setPendingFeedback([]);
    if (isAuthLoading || !authUser) return;
    let cancelled = false;
    database.pendingFeedback.where("ownerUserId").equals(authUser.id).toArray()
      .then((items) => {
        if (!cancelled) {
          setPendingFeedback(
            items.map((item) => ({
              ...item,
              session: normalizeQuestionTracks(item.session),
            })),
          );
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setPersistenceError(
            error instanceof Error
              ? `Could not load pending feedback: ${error.message}`
              : "Could not load pending feedback.",
          );
        }
      });
    return () => { cancelled = true; };
  }, [authUser?.id, isAuthLoading]);

  useEffect(() => {
    if (visiblePendingFeedback.length === 0) return;
    const timer = window.setInterval(() => {
      const expired = visiblePendingFeedback.filter((item) => item.deadlineAt !== null && isFeedbackExpired(item.deadlineAt, Date.now()));
      expired.forEach((item) => void discardPendingFeedback(item));
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [visiblePendingFeedback]);

  useEffect(() => {
    let cancelled = false;
    if (isAuthLoading) return () => { cancelled = true; };
    if (!authUser) {
      setRecoveryCandidate(null);
      setIsLoadingActiveSession(false);
      return () => { cancelled = true; };
    }
    setIsLoadingActiveSession(true);
    database.activeSession
      .get(activeSessionId(authUser.id))
      .then(async (currentSnapshot) => {
        let snapshot = currentSnapshot;
        if (!snapshot) {
          const legacy = await database.activeSession.get("current");
          const legacyOwnerUserId =
            legacy?.ownerUserId ?? legacy?.session.ownerUserId;
          if (legacy && legacyOwnerUserId === authUser.id) {
            const migrated = {
              ...legacy,
              id: activeSessionId(authUser.id),
              ownerUserId: authUser.id,
            };
            await database.transaction("rw", database.activeSession, async () => {
              await database.activeSession.put(migrated);
              await database.activeSession.delete("current");
            });
            snapshot = migrated;
          } else if (legacy && !legacyOwnerUserId) {
            setPersistenceError(
              "An older active session could not be matched safely to this account, so it was not reopened. Its local snapshot was left untouched.",
            );
          }
        }
        if (
          cancelled ||
          !snapshot ||
          snapshot.ownerUserId !== authUser.id
        ) return;
        const trackSession = normalizeQuestionTracks(snapshot.session);
        const normalized: ActiveSessionSnapshot = {
          ...snapshot,
          session: {
            ...trackSession,
            ownerUserId: authUser.id,
            feedback: Object.fromEntries(
              Object.entries(trackSession.feedback ?? {}).map(
                ([questionKey, feedback]) => [
                  questionKey,
                  {
                    ...feedback,
                    cause: feedback.cause ?? null,
                    slipSubtype: feedback.slipSubtype ?? null,
                  },
                ],
              ),
            ),
            longQuestionPromptedNumbers:
              trackSession.longQuestionPromptedNumbers ?? [],
          },
        };
        if (normalized.session.questionTrackMigrationError) {
          setPersistenceError(normalized.session.questionTrackMigrationError);
        }
        lastInteractionAtRef.current = normalized.lastInteractionAt;
        setRecoveryCandidate(normalized);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setPersistenceError(
            error instanceof Error
              ? `Could not recover the active session: ${error.message}`
              : "Could not recover the active session.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingActiveSession(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authUser?.id, isAuthLoading]);

  useEffect(() => {
    if (isAuthLoading) return;
    if (sessionAccountId.current === authUser?.id) return;
    sessionAccountId.current = authUser?.id ?? null;
    setSession(null);
    setRecoveryCandidate(null);
    setPendingWarning(null);
    pendingWarningRef.current = null;
    setEditingPendingFeedbackId(null);
  }, [authUser?.id, isAuthLoading]);

  useEffect(() => {
    if (!session || session.phase === "summary") return;
    scheduleActiveSessionSave();
  }, [session, pendingWarning]);

  useEffect(() => {
    const flushSession = () => {
      if (activeSessionWriteTimeout.current !== null) {
        window.clearTimeout(activeSessionWriteTimeout.current);
        activeSessionWriteTimeout.current = null;
      }
      void persistActiveSessionSnapshot();
    };
    const flushWhenHidden = () => {
      if (document.visibilityState === "hidden") flushSession();
    };

    window.addEventListener("pagehide", flushSession);
    document.addEventListener("visibilitychange", flushWhenHidden);
    return () => {
      window.removeEventListener("pagehide", flushSession);
      document.removeEventListener("visibilitychange", flushWhenHidden);
    };
  }, []);

  useEffect(() => {
    if (!session || session.phase !== "active") return;

    const markInteraction = () => {
      if (pendingWarningRef.current) return;
      lastInteractionAtRef.current = Date.now();
      scheduleActiveSessionSave();
    };
    document.addEventListener("pointerdown", markInteraction);
    document.addEventListener("keydown", markInteraction);
    return () => {
      document.removeEventListener("pointerdown", markInteraction);
      document.removeEventListener("keydown", markInteraction);
    };
  }, [session?.phase]);

  useEffect(() => {
    if (!recoveryCandidate || !authUser || recoveryCandidate.session.feedbackDeadlineAt !== undefined) return;
    let cancelled = false;
    void (async () => {
      try {
        const daySnapshot = await getOrCreateStudyDaySnapshot(authUser.id, new Date(recoveryCandidate.session.startedAt));
        const deadlineAt = daySnapshot
          ? getFeedbackDeadlineAt(new Date(recoveryCandidate.session.startedAt), daySnapshot.schedule, daySnapshot.feedbackGraceHours ?? 6)
          : null;
        if (cancelled) return;
        if (isFeedbackExpired(deadlineAt, Date.now())) {
          await discardExpiredPendingSession(recoveryCandidate.session);
          if (!cancelled) {
            setRecoveryCandidate(null);
            setStudyIntervalError("The feedback deadline has passed. The unfinished practice session was discarded. Independently saved fact cards were kept.");
          }
          return;
        }
        setRecoveryCandidate((current) => current ? {
          ...current,
          session: { ...current.session, feedbackDeadlineAt: deadlineAt ?? undefined },
        } : current);
      } catch (error) {
        if (!cancelled) setPersistenceError(error instanceof Error ? error.message : "Could not check the feedback deadline.");
      }
    })();
    return () => { cancelled = true; };
  }, [recoveryCandidate, authUser]);

  useEffect(() => {
    let cancelled = false;
    if (!authUser) {
      setDriveConnectionStatus("idle");
      setDriveConnectionError(null);
      return () => { cancelled = true; };
    }
    void prepareDriveConnection(authUser.id)
      .then(async (status) => {
        if (cancelled || !status) return;
        setDriveConnectionStatus(status.connected ? "connected" : status.status === "reauthorization_required" ? "error" : "idle");
        setDriveConnectionError(status.status === "reauthorization_required"
          ? "Google Drive authorization needs to be renewed. Reconnect Drive to continue."
          : null);
        const params = new URLSearchParams(window.location.search);
        const callbackStatus = params.get("drive_connection");
        if (callbackStatus) {
          params.delete("drive_connection");
          const query = params.toString();
          window.history.replaceState({}, "", window.location.pathname + (query ? `?${query}` : "") + window.location.hash);
          if (callbackStatus === "error") {
            setDriveConnectionStatus("error");
            setDriveConnectionError("Google Drive authorization was not completed. Please try again.");
          }
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setDriveConnectionStatus("error");
          setDriveConnectionError(error instanceof Error ? error.message : "Could not load Google Drive connection.");
        }
      });
    return () => { cancelled = true; };
  }, [authUser?.id]);

  useEffect(() => {
    if (!supabase) return;
    let cancelled = false;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, authSession) => {
      // A Supabase sign-in starts a new app account session. Never carry a
      // Google Drive access token across that boundary, even in the same tab.
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") {
        // Clear account-scoped UI immediately so the previous account's local
        // records are never visible while the next account's records load.
        setSavedSessions([]);
        setQuestionCards([]);
        setFactCards([]);
        setQuestionFactLinks([]);
        setAttemptRecords([]);
        setFactReviews([]);
        setQuestionReviews([]);
      }
      // Drive authorization belongs to the current app account, not to an
      // individual Supabase auth event. SIGNED_IN can fire again for the same
      // user (including during Drive OAuth); clearing here would erase the
      // freshly returned Google token. The authUser identity-change effect
      // above handles actual account switches and sign-outs.
      if (event === "SIGNED_OUT") {
        clearDriveAuthorization();
        setDriveConnectionStatus("idle");
        setDriveConnectionError(null);
      }
      setAuthUser(authSession?.user ?? null);
      setIsAuthLoading(false);
      setAuthError(null);
      setAuthMessage(null);
    });

    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          setAuthError(`Could not restore sign-in: ${error.message}`);
          return;
        }
        setAuthUser(data.session?.user ?? null);
        setIsAuthLoading(false);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setAuthError(
            error instanceof Error
              ? `Could not restore sign-in: ${error.message}`
              : "Could not restore sign-in.",
          );
        }
      });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    // Do not treat records as anonymous while Supabase is still restoring the
    // signed-in account. That can briefly expose another account's local view.
    setSavedSessions([]);
    setIsLoadingSessions(true);
    if (isAuthLoading) {
      return () => {
        cancelled = true;
      };
    }

    const requestedUserId = authUser?.id ?? null;
    database.sessions
      .toArray()
      .then((records) => {
        if (cancelled) return;
        const unassigned = records.filter((record) => !record.ownerUserId);
        setUnassignedSessionCount(unassigned.length);
        setSavedSessions(
          requestedUserId
            ? records.filter((record) => record.ownerUserId === requestedUserId)
            : unassigned,
        );
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setDatabaseError(
            error instanceof Error
              ? `Could not load saved sessions: ${error.message}`
              : "Could not load saved sessions.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingSessions(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authUser, isAuthLoading]);

  useEffect(() => {
    const requestVersion = ++accountDataLoadVersion.current;
    setQuestionCards([]);
    setFactCards([]);
    setQuestionFactLinks([]);
    setAttemptRecords([]);
    setFactReviews([]);
    setQuestionReviews([]);
    if (isAuthLoading) return;
    void refreshCardData(requestVersion).catch((error: unknown) => {
      setDatabaseError(
        error instanceof Error
          ? `Could not load cards: ${error.message}`
          : "Could not load cards.",
      );
    });
  }, [authUser, isAuthLoading]);

  useEffect(() => {
    if (!authUser) return;
    let cancelled = false;
    void loadActiveRevision(authUser.id)
      .then((activeRevision) => {
        if (!cancelled && activeRevision) setActiveTab("revision");
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setPersistenceError(
            error instanceof Error
              ? `Could not recover your revision session: ${error.message}`
              : "Could not recover your revision session.",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [authUser?.id]);

  async function refreshSyncDriveProgress() {
    const ownerFilter = (ownerUserId?: string) => authUser
      ? ownerUserId === authUser.id
      : !ownerUserId;
    const [attempts, questions, facts, images] = await Promise.all([
      database.attempts.filter((row) => ownerFilter(row.ownerUserId)).toArray(),
      database.questions.filter((row) => ownerFilter(row.ownerUserId)).toArray(),
      database.factCards.filter((row) => ownerFilter(row.ownerUserId)).toArray(),
      database.localImages.filter((row) => ownerFilter(row.ownerUserId)).toArray(),
    ]);
    const sessionByAttempt = new Map(attempts.map((attempt) => [attempt.id, attempt.sessionId]));
    const imageById = new Map(images.map((image) => [image.id, image]));
    const sessionImageIds = new Map<string, Set<string>>();
    const next: Record<string, { completed: number; total: number; failed: number }> = {};
    const addSessionImages = (attemptId: string | undefined, ids: Array<string | undefined>) => {
      if (!attemptId) return;
      const sessionId = sessionByAttempt.get(attemptId);
      if (!sessionId) return;
      const set = sessionImageIds.get(sessionId) ?? new Set<string>();
      ids.forEach((id) => { if (id) set.add(id); });
      sessionImageIds.set(sessionId, set);
    };
    questions.forEach((card) => addSessionImages(card.createdFromAttemptId, [
      card.promptImageId, card.solutionImageId, ...(card.solutionImageIds ?? []), card.smarterApproachImageId,
    ]));
    facts.forEach((card) => addSessionImages(card.createdFromAttemptId, [card.promptImageId, card.contentImageId]));
    const summarize = (ids: Set<string>) => {
      const rows = Array.from(ids).map((id) => imageById.get(id));
      return {
        total: ids.size,
        completed: rows.filter((image) => image?.status === "uploaded" && Boolean(image.remoteId)).length,
        failed: rows.filter((image) => image?.status === "failed").length,
      };
    };
    savedSessions.forEach((record) => {
      next[record.id] = summarize(sessionImageIds.get(record.id) ?? new Set<string>());
    });
    facts.filter((card) => !card.createdFromAttemptId).forEach((card) => {
      next[card.id] = summarize(new Set([card.promptImageId, card.contentImageId].filter((id): id is string => Boolean(id))));
    });
    setSyncDriveProgress(next);
  }

  function handleSessionSyncProgress(record: SessionRecord, status: "syncing" | "synced") {
    if (status === "syncing") {
      setSyncingSessionId(record.id);
      return;
    }
    setSyncingSessionId(null);
    setSavedSessions((current) => {
      const next = [...current.filter((item) => item.id !== record.id), record];
      return next.sort((left, right) => right.endedAt.localeCompare(left.endedAt));
    });
  }

  function handleFactCardSyncProgress(card: FactCard, status: "syncing" | "synced") {
    if (status === "syncing") {
      setSyncingFactCardId(card.id);
      return;
    }
    setSyncingFactCardId(null);
    setFactCards((current) => current.map((item) => item.id === card.id ? card : item));
  }

  async function performSync(user: User, afterSessionSubmission = false, skipDrivePhotos = false) {
    if (session?.phase === "feedback" && !afterSessionSubmission) return;
    if (syncInProgress.current) {
      syncRequestedAgain.current = true;
      return;
    }
    if (!navigator.onLine) {
      setSyncStatus("offline");
      setSyncError(null);
      return;
    }

    syncInProgress.current = true;
    setSyncStatus("syncing");
    setSyncError(null);
    try {
      // Practice metadata is independent of Google Drive. Sync it first so a
      // missing/expired Drive token can never block session backup.
      setSyncPhase("sessions");
      await syncAccountSessions(user, handleSessionSyncProgress, handleFactCardSyncProgress);
      // Resolve persistent backend authorization here rather than relying on
      // a browser-memory token or a race with the connection-status effect.
      const driveStatus = await getDriveConnectionStatus(user.id);
      setDriveConnectionStatus(driveStatus.connected ? "connected" : driveStatus.status === "reauthorization_required" ? "error" : "idle");
      if (driveStatus.connected) setDriveConnectionError(null);

      // Older fact cards may already contain image IDs whose image records were
      // left in the initial "local" state. Enqueue those existing attachments
      // as part of sync too, so this fix also recovers cards created previously.
      const ownedFacts = await database.factCards.where("ownerUserId").equals(user.id).toArray();
      const attachedFactImageIds = Array.from(new Set(ownedFacts.flatMap((card) =>
        [card.promptImageId, card.contentImageId].filter((id): id is string => Boolean(id)),
      )));
      const attachedFactImages = await database.localImages.bulkGet(attachedFactImageIds);
      const locallySavedFactImageIds = attachedFactImages.flatMap((image) =>
        image?.ownerUserId === user.id && image.status === "local" ? [image.id] : [],
      );
      await queueImagesForUpload(user.id, locallySavedFactImageIds);

      // Upload photos only when the backend confirms a persistent Drive
      // connection. A Drive failure is isolated from metadata sync.
      if (driveStatus.connected && !skipDrivePhotos) {
        setSyncPhase("photos");
        setPhotoUploadProgress({ completed: 0, total: 0, failed: 0, currentImageId: null });
        setDriveConnectionError(null);
        try {
          await processUploadQueue(user.id, driveImageStore, (progress) => {
            setPhotoUploadProgress(progress);
            if (progress.failed > 0) {
              setDriveConnectionError("Some photos could not be uploaded yet. They remain on this device and can be retried.");
            }
          });
          if (hasDriveConnection(user.id)) {
            setDriveConnectionStatus("connected");
          } else {
            setDriveConnectionStatus("error");
            setDriveConnectionError("Google Drive authorization expired. Reconnect Drive to continue photo backup. Your practice data is safe.");
          }
        } catch (photoError) {
          setDriveConnectionStatus("error");
          setDriveConnectionError(
            photoError instanceof Error ? photoError.message : "Photo backup could not run.",
          );
        }
        // New Drive IDs are now available when uploads succeeded. This second
        // metadata pass is deliberately outside the Drive error handler so a
        // Supabase failure is reported as a cloud-sync failure, not a Drive one.
        setSyncPhase("finalizing");
        await syncAccountSessions(user, handleSessionSyncProgress, handleFactCardSyncProgress);
      } else if (!driveStatus.connected) {
        setDriveConnectionStatus(driveStatus.status === "reauthorization_required" ? "error" : "idle");
        setDriveConnectionError(driveStatus.status === "reauthorization_required"
          ? "Google Drive authorization needs to be renewed. Reconnect Drive to continue photo backup."
          : null);
      }

      const localRecords = await database.sessions.toArray();
      setSavedSessions(
        localRecords
          .filter((record) => record.ownerUserId === user.id)
          .sort((left, right) => right.endedAt.localeCompare(left.endedAt)),
      );
      setUnassignedSessionCount(
        localRecords.filter((record) => !record.ownerUserId).length,
      );
      await refreshCardData();
      const remainingPhotos = await database.localImages
        .where("ownerUserId")
        .equals(user.id)
        .filter((image) => ["pending", "uploading", "failed"].includes(image.status))
        .count();
      setPendingPhotoCount(remainingPhotos);
      const [
        pendingQuestions,
        pendingFacts,
        pendingLinks,
        pendingReviews,
        pendingAttempts,
      ] = await Promise.all([
        database.questions.where("ownerUserId").equals(user.id)
          .filter((row) => row.syncStatus !== "synced").count(),
        database.factCards.where("ownerUserId").equals(user.id)
          .filter((row) => row.syncStatus !== "synced").count(),
        database.questionFactLinks.where("ownerUserId").equals(user.id)
          .filter((row) => row.syncStatus !== "synced").count(),
        database.factReviews.where("ownerUserId").equals(user.id)
          .filter((row) => row.syncStatus !== "synced").count(),
        database.attempts.where("ownerUserId").equals(user.id)
          .filter((row) => row.syncStatus !== "synced").count(),
      ]);
      if (pendingQuestions + pendingFacts + pendingLinks + pendingReviews + pendingAttempts > 0) {
        setSyncStatus("error");
        setSyncError(
          "Your practice sessions are backed up. Some cards are still waiting for their photos or linked records. They will sync when those are available.",
        );
      } else {
        setSyncStatus("synced");
      }
    } catch (error) {
      setSyncStatus("error");
      setSyncError(
        error instanceof Error
          ? error.message
          : "Could not sync sessions. Please try again.",
      );
    } finally {
      setSyncPhase(null);
      setSyncingSessionId(null);
      setSyncingFactCardId(null);
      syncInProgress.current = false;
      if (syncRequestedAgain.current) {
        syncRequestedAgain.current = false;
        void performSync(user, afterSessionSubmission, skipDrivePhotos);
      }
    }
  }

  useEffect(() => {
    void refreshSyncDriveProgress();
  }, [savedSessions, questionCards, factCards, photoUploadProgress, authUser]);

  useEffect(() => {
    let cancelled = false;
    const pendingQuery = authUser
      ? database.localImages.where("ownerUserId").equals(authUser.id)
          .filter((image) => ["pending", "uploading", "failed"].includes(image.status))
      : database.localImages.filter((image) =>
          !image.ownerUserId && ["pending", "uploading", "failed"].includes(image.status));
    void pendingQuery.count()
      .then((count) => { if (!cancelled) setPendingPhotoCount(count); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [syncStatus, driveConnectionStatus, authUser]);

  useEffect(() => {
    if (!authUser) {
      setSyncStatus("idle");
      return;
    }

    const justReturnedFromDriveOAuth = driveOAuthReturnPending.current;
    driveOAuthReturnPending.current = false;
    // Establishing OAuth is not itself a request to upload every pending photo.
    // The next explicit Sync now (or ordinary future startup sync) handles that.
    void performSync(authUser, false, justReturnedFromDriveOAuth);
    const retryWhenOnline = () => void performSync(authUser);
    window.addEventListener("online", retryWhenOnline);
    return () => window.removeEventListener("online", retryWhenOnline);
  }, [authUser]);

  useEffect(() => {
    if (!session || session.sessionKind !== "practice" || session.phase !== "feedback") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [session?.phase]);

  useEffect(() => {
    if (!session || session.sessionKind !== "practice" || session.phase !== "feedback" || !isFeedbackExpired(session.feedbackDeadlineAt, now)) return;
    if (expiredSessionCleanupInProgress.current) return;
    expiredSessionCleanupInProgress.current = true;
    void discardExpiredPendingSession(session).then(() => {
      setSession(null);
      setStudyIntervalError("The feedback deadline has passed. This unfinished practice session was discarded; independently saved fact cards were kept.");
    }).catch((error: unknown) => {
      expiredSessionCleanupInProgress.current = false;
      setPersistenceError(error instanceof Error ? error.message : "Could not discard expired feedback.");
    });
  }, [session, now]);

  useEffect(() => {
    if (!session || session.phase !== "active") return;

    const timer = window.setInterval(() => setNow(Date.now()), 30);
    return () => window.clearInterval(timer);
  }, [session]);

  useEffect(() => {
    if (!session || session.phase !== "active" || pendingWarning) return;

    const prompt = getInactivityPrompt(
      session,
      now,
      lastInteractionAtRef.current,
    );
    if (!prompt) return;

    if (
      prompt.warning.kind === "running_question" &&
      prompt.questionElapsedMs !== undefined
    ) {
      const questionElapsedMs = prompt.questionElapsedMs;
      setSession((current) =>
        current?.phase === "active" &&
        current.questionStartedAt !== null &&
        getActiveQuestionKey(current) === getActiveQuestionKey(session)
          ? stopQuestionAtInactivityPrompt(
              current,
              questionElapsedMs,
            )
          : current,
      );
    }
    setPendingWarning(prompt.warning);
  }, [session, now, pendingWarning]);

  useEffect(() => {
    if (!session || session.phase !== "active" || now < session.endsAt) return;
    endSession(session.endsAt);
  }, [session, now]);

  const remaining = session
    ? Math.max(0, Math.ceil((session.endsAt - now) / 1000))
    : 0;
  const stopwatchElapsed = session
    ? session.questionElapsedMs +
      (session.questionStartedAt === null ? 0 : now - session.questionStartedAt)
    : 0;
  const availableChapterOptions = jeeSyllabus.subjects.flatMap((subject) =>
    subject.chapters.map((chapter) => ({
      subjectId: subject.id,
      chapterId: chapter.id,
      key: `${subject.id}:${chapter.id}`,
      name: chapter.name,
      detail: `${subject.name} · Unit ${chapter.unit}`,
    })),
  );
  const savedQuestionCount = savedSessions.reduce(
    (total, record) =>
      total +
      (record.timedQuestionCount ??
        record.rightCount + record.wrongCount + record.couldntSolveCount),
    0,
  );
  const savedActiveTimeMs = savedSessions.reduce(
    (total, record) => total + record.activeTimeMs,
    0,
  );
  const activeSessionQuestionTimes = Object.values(
    session?.phase === "active" ? session.questionTimesMs : {},
  );
  const thresholdQuestionCount =
    savedQuestionCount + activeSessionQuestionTimes.length;
  const thresholdActiveTimeMs =
    savedActiveTimeMs +
    activeSessionQuestionTimes.reduce((total, duration) => total + duration, 0);
  const averageQuestionTimeMs =
    thresholdQuestionCount > 0
      ? thresholdActiveTimeMs / thresholdQuestionCount
      : null;
  const isOverAverage =
    averageQuestionTimeMs !== null && stopwatchElapsed > averageQuestionTimeMs;

  function updateSetup<K extends keyof SessionSetup>(
    key: K,
    value: SessionSetup[K],
  ) {
    setSetup((current) => ({ ...current, [key]: value }));
  }

  async function signInWithGoogle() {
    if (!supabase) {
      setAuthError("Sign-in is not configured for this app.");
      return;
    }

    setIsSubmittingAuth(true);
    setAuthError(null);
    setAuthMessage(null);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: window.location.origin,
          queryParams: { prompt: "select_account" },
        },
      });
      if (error) throw error;
    } catch (error) {
      setAuthError(
        error instanceof Error ? error.message : "Google sign-in failed.",
      );
      setIsSubmittingAuth(false);
    }
  }

  async function connectGoogleDrive(): Promise<boolean> {
    if (!authUser || driveConnectionStatus === "connecting") return false;
    setDriveConnectionStatus("connecting");
    setDriveConnectionError(null);
    try {
      // OAuth is a top-level redirect. The Worker stores the refresh token;
      // after Google redirects back, the status effect restores the connection.
      await driveImageStore.reconnect(authUser.id);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not connect Google Drive.";
      setDriveConnectionStatus("error");
      setDriveConnectionError(message);
      return false;
    }
  }

  async function signOut() {
    if (!supabase) return;
    if (syncInProgress.current || driveConnectionStatus === "connecting") {
      setAuthError("Wait for the current backup or Google Drive connection to finish before signing out.");
      return;
    }
    setAuthError(null);
    const { error } = await supabase.auth.signOut();
    if (error) {
      setAuthError(`Could not sign out: ${error.message}`);
      return;
    }
    clearDriveAuthorization();
    setDriveConnectionStatus("idle");
    setDriveConnectionError(null);
    setAuthUser(null);
    setSavedSessions(
      (await database.sessions.toArray()).filter(
        (record) => !record.ownerUserId,
      ),
    );
  }

  async function importLocalSessions() {
    if (!authUser) return;
    try {
      await assignLocalSessionsToUser(authUser.id);
      const localRecords = await database.sessions.toArray();
      setUnassignedSessionCount(
        localRecords.filter((record) => !record.ownerUserId).length,
      );
      await performSync(authUser);
    } catch (error) {
      setSyncStatus("error");
      setSyncError(
        error instanceof Error
          ? error.message
          : "Could not import local sessions.",
      );
    }
  }

  async function startSession(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!authUser || isStartingSession) return;
    if (
      setup.selectedChapters.length === 0 ||
      setup.selectedChapters.some(
        ({ subjectId, chapterId }) => !getChapter(subjectId, chapterId),
      )
    ) {
      setStudyIntervalError("Select at least one valid chapter for this session.");
      return;
    }
    setIsStartingSession(true);
    setStudyIntervalError(null);
    const startedAt = Date.now();
    expiredSessionCleanupInProgress.current = false;
    try {
      const activeRevision = await loadActiveRevision(authUser.id, new Date(startedAt));
      if (activeRevision) {
        setStudyIntervalError(
          "Finish or discard your active revision session before starting practice.",
        );
        setActiveTab("revision");
        return;
      }
      const daySnapshot = await getOrCreateStudyDaySnapshot(authUser.id, new Date(startedAt));
      if (!daySnapshot) {
        setStudyIntervalError("Set your weekly Study Intervals before starting a practice session.");
        return;
      }
      const resolved = resolveDayIntervals(new Date(startedAt), daySnapshot.schedule, startedAt);
      const activeInterval = getActiveStudyInterval(resolved, startedAt);
      if (!activeInterval) {
        setStudyIntervalError(daySnapshot.schedule.off
          ? "Today is marked as a day off. You can start practice during your next scheduled interval."
          : "You are outside today's scheduled study intervals. You can start practice when the next interval begins.");
        return;
      }
      lastInteractionAtRef.current = startedAt;
      pendingWarningRef.current = null;
      setPendingWarning(null);
      setNow(startedAt);
      const subjectIds = Array.from(
        new Set(setup.selectedChapters.map(({ subjectId }) => subjectId)),
      );
      const questionNumbersBySubject = Object.fromEntries(
        subjectIds.map((subjectId) => [subjectId, setup.startingQuestion]),
      );
      const questionNumberTextsBySubject = Object.fromEntries(
        subjectIds.map((subjectId) => [subjectId, String(setup.startingQuestion)]),
      );
      const newSession: ActiveSession = {
        ...setup,
        ownerUserId: authUser.id,
        sessionKind: "practice",
        phase: "active",
        startedAt,
        // The scheduled boundary takes precedence over the chosen session duration.
        endsAt: getPracticeSessionEndAt(startedAt, startedAt + setup.duration * 60_000, activeInterval.endAt),
        endedAt: null,
        feedbackDeadlineAt: getFeedbackDeadlineAt(new Date(startedAt), daySnapshot.schedule, daySnapshot.feedbackGraceHours ?? 6) ?? undefined,
        activeSubjectId: subjectIds[0],
        questionNumbersBySubject,
        questionNumberTextsBySubject,
        questionNumber: setup.startingQuestion,
        questionNumberText: String(setup.startingQuestion),
        questionElapsedMs: 0,
        questionStartedAt: null,
        questionTimesMs: {},
        questionOrder: [],
        longQuestionPromptedNumbers: [],
        feedback: {},
        record: null,
      };
      const snapshot: ActiveSessionSnapshot = {
        id: activeSessionId(authUser.id),
        ownerUserId: authUser.id,
        session: newSession,
        lastInteractionAt: startedAt,
        pendingWarning: null,
        savedAt: Date.now(),
      };
      await database.transaction(
        "rw",
        [database.activeSession, database.activeRevision],
        async () => {
          if (await database.activeRevision.get(authUser.id)) {
            throw new Error(
              "Finish or discard your active revision session before starting practice.",
            );
          }
          if (await database.activeSession.get(activeSessionId(authUser.id))) {
            throw new Error(
              "Finish or discard your active practice session before starting another.",
            );
          }
          await database.activeSession.put(snapshot);
        },
      );
      setSession(newSession);
    } catch (error) {
      setStudyIntervalError(error instanceof Error ? error.message : "Could not check today's Study Interval.");
    } finally {
      setIsStartingSession(false);
    }
  }

  function toggleStopwatch() {
    if (!session) return;

    const timestamp = Date.now();
    setNow(timestamp);
    if (session.questionStartedAt === null) {
      setSession({
        ...session,
        questionStartedAt: timestamp,
        questionNumbersBySubject: {
          ...session.questionNumbersBySubject,
          [session.activeSubjectId]: session.questionNumber,
        },
        questionNumberTextsBySubject: {
          ...session.questionNumberTextsBySubject,
          [session.activeSubjectId]: session.questionNumberText,
        },
      });
      return;
    }

    const elapsedMs =
      session.questionElapsedMs + timestamp - session.questionStartedAt;
    const questionKey = getActiveQuestionKey(session);
    if (!questionKey) return;
    const recordedSession = recordQuestionTime(session, questionKey, elapsedMs);
    const nextQuestionNumber = session.questionNumber + 1;
    const nextQuestionKey = getQuestionKey(
      session.activeSubjectId,
      nextQuestionNumber,
    );

    setSession({
      ...recordedSession,
      questionNumber: nextQuestionNumber,
      questionNumberText: String(nextQuestionNumber),
      questionElapsedMs: recordedSession.questionTimesMs[nextQuestionKey] ?? 0,
      questionStartedAt: null,
      questionNumbersBySubject: {
        ...session.questionNumbersBySubject,
        [session.activeSubjectId]: nextQuestionNumber,
      },
      questionNumberTextsBySubject: {
        ...session.questionNumberTextsBySubject,
        [session.activeSubjectId]: String(nextQuestionNumber),
      },
    });
  }

  function skipNextQuestion() {
    if (!session || session.questionStartedAt !== null) return;
    const nextQuestionNumber = session.questionNumber + 1;
    setSession({
      ...session,
      questionNumber: nextQuestionNumber,
      questionNumberText: String(nextQuestionNumber),
      questionElapsedMs:
        session.questionTimesMs[
          getQuestionKey(session.activeSubjectId, nextQuestionNumber)
        ] ?? 0,
      questionNumbersBySubject: {
        ...session.questionNumbersBySubject,
        [session.activeSubjectId]: nextQuestionNumber,
      },
      questionNumberTextsBySubject: {
        ...session.questionNumberTextsBySubject,
        [session.activeSubjectId]: String(nextQuestionNumber),
      },
    });
  }

  function updateQuestionNumberText(value: string) {
    if (!session || session.questionStartedAt !== null) return;
    if (!/^\d*$/.test(value)) return;
    const parsed = Number(value);
    const validQuestionNumber =
      Number.isSafeInteger(parsed) && parsed > 0;
    const questionKey = validQuestionNumber
      ? getQuestionKey(session.activeSubjectId, parsed)
      : undefined;
    setSession({
      ...session,
      questionNumberText: value,
      questionNumberTextsBySubject: {
        ...session.questionNumberTextsBySubject,
        [session.activeSubjectId]: value,
      },
      ...(validQuestionNumber
        ? {
            questionNumber: parsed,
            questionElapsedMs: session.questionTimesMs[questionKey!] ?? 0,
            questionNumbersBySubject: {
              ...session.questionNumbersBySubject,
              [session.activeSubjectId]: parsed,
            },
          }
        : {}),
    });
  }

  function commitQuestionNumberText() {
    if (!session || session.questionStartedAt !== null) return;
    const parsed = Number(session.questionNumberText);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
        setSession({
          ...session,
          questionNumberText: String(session.questionNumber),
          questionNumberTextsBySubject: {
            ...session.questionNumberTextsBySubject,
            [session.activeSubjectId]: String(session.questionNumber),
          },
        });
    } else {
        setSession({
          ...session,
          questionNumber: parsed,
          questionNumberText: String(parsed),
          questionNumbersBySubject: {
            ...session.questionNumbersBySubject,
            [session.activeSubjectId]: parsed,
          },
          questionNumberTextsBySubject: {
            ...session.questionNumberTextsBySubject,
            [session.activeSubjectId]: String(parsed),
          },
          questionElapsedMs:
            session.questionTimesMs[
              getQuestionKey(session.activeSubjectId, parsed)
            ] ?? 0,
        });
    }
  }

  function selectSessionSubject(subjectId: ActiveSession["activeSubjectId"]) {
    if (!session || session.phase !== "active" || pendingWarning) return;
    const switchedAt = Date.now();
    lastInteractionAtRef.current = switchedAt;
    setNow(switchedAt);
    setSession((current) =>
      current?.phase === "active"
        ? switchQuestionSubject(current, subjectId, switchedAt)
        : current,
    );
  }

  function endSession(endedAt = Date.now()) {
    if (!session || session.phase !== "active") return;

    const finishedSession = finishSessionAt(session, endedAt);
    pendingWarningRef.current = null;
    setPendingWarning(null);
    setNow(endedAt);
    setSession(finishedSession);
  }

  function confirmStillHere() {
    const confirmedAt = Date.now();
    pendingWarningRef.current = null;
    lastInteractionAtRef.current = confirmedAt;
    setPendingWarning(null);
    setNow(confirmedAt);
    scheduleActiveSessionSave();
  }

  function setQuestionResult(questionKey: QuestionKey, result: QuestionResult) {
    const current = session?.feedback[questionKey] ?? {
      result: null,
      cause: null,
      slipSubtype: null,
      topics: [],
    };
    const context = session
      ? getQuestionContext(session, questionKey)
      : undefined;
    const resultChanged = current.result !== result;

    // A result change invalidates every result-dependent capture. Clear the
    // attempt's card reference synchronously so a later session save cannot
    // attach a card from the previous outcome.
    if (resultChanged && current.questionId) {
      const previousQuestion = questionCards.find((card) => card.id === current.questionId);
      if (previousQuestion && previousQuestion.createdFromAttemptId === current.attemptId) {
        const previousQuestionId = previousQuestion.id;
        // Discard the attempt-created question, but never cascade-delete fact
        // cards: they are independent records even when their link is removed.
        void (async () => {
          await softDeleteQuestionCard(previousQuestionId);
          await refreshCardData();
        })().catch((error: unknown) => {
          setPersistenceError(error instanceof Error ? error.message : "Could not discard the previous feedback draft.");
        });
      }
    }

    updateFeedbackForQuestion(questionKey, (latest) => ({
      ...latest,
      ...(context ? { subjectId: context.subjectId } : {}),
      result,
      ...(resultChanged
        ? {
            cause: null,
            slipSubtype: null,
            topics: [],
            questionId: undefined,
            questionDraft: undefined,
            smarterApproachDraft: undefined,
            factDraft: undefined,
            linkedFactIds: [],
            solutionSaved: undefined,
            smarterApproach: undefined,
            smarterApproachSaved: undefined,
            difficulty: undefined,
          }
        : {}),
      ...(result === "right" || result === "wrong_question"
        ? { cause: null, slipSubtype: null, topics: [] }
        : {}),
      ...(result !== "right" && !latest.attemptId
        ? { attemptId: globalThis.crypto.randomUUID() }
        : {}),
    }));
  }

  function setQuestionChapter(
    questionKey: QuestionKey,
    subjectId: string,
    chapterId: string,
  ): boolean {
    if (!session) return false;
    const selection = session.selectedChapters.find(
      (item) => item.subjectId === subjectId && item.chapterId === chapterId,
    );
    if (!selection) return false;
    const current = session.feedback[questionKey];
    if (!current) return false;
    const existingCard = current.questionId
      ? questionCards.find((card) => card.id === current.questionId)
      : undefined;
    if (
      existingCard &&
      (existingCard.subjectId !== subjectId || existingCard.chapterId !== chapterId)
    ) {
      setPersistenceError("This question card belongs to a different chapter. Keep its assigned chapter or choose a matching card.");
      return false;
    }

    updateFeedbackForQuestion(questionKey, (feedback) => ({
      ...feedback,
      subjectId: selection.subjectId,
      chapterId: selection.chapterId,
      ...(feedback.subjectId !== selection.subjectId ||
      feedback.chapterId !== selection.chapterId
        ? { topics: [] }
        : {}),
    }));
    setPersistenceError(null);
    return true;
  }

  function setSmarterApproach(
    questionKey: QuestionKey,
    answer: "found" | "not_found",
  ) {
    updateFeedbackForQuestion(questionKey, (current) => ({
      ...current,
      smarterApproach: answer,
      smarterApproachSaved: undefined,
    }));
  }

  function setQuestionCause(questionKey: QuestionKey, cause: Cause) {
    if (!session) return;
    const current = session.feedback[questionKey] ?? {
      result: null,
      cause: null,
      slipSubtype: null,
      topics: [],
    };
    if (current.cause === "missing_fact" && cause !== "missing_fact" && current.questionId) {
      const obsoleteLinks = questionFactLinks.filter(
        (link) => link.questionId === current.questionId && !link.deletedAt,
      );
      void (async () => {
        for (const link of obsoleteLinks) {
          // Removing a relationship must not remove the independent fact card.
          await unlinkQuestionAndFact(current.questionId!, link.factId);
        }
        await refreshCardData();
      })().catch((error: unknown) => {
        setPersistenceError(error instanceof Error ? error.message : "Could not update the fact-card link.");
      });
    }
    setSession({
      ...session,
      feedback: {
        ...session.feedback,
        [questionKey]: {
          ...current,
          cause,
          slipSubtype: cause === "slip" ? current.slipSubtype : null,
        },
      },
    });
  }

  function setQuestionSlipSubtype(
    questionKey: QuestionKey,
    subtype: SlipSubtype | null,
  ) {
    if (!session) return;
    const current = session.feedback[questionKey] ?? {
      result: null,
      cause: null,
      slipSubtype: null,
      topics: [],
    };
    setSession({
      ...session,
      feedback: {
        ...session.feedback,
        [questionKey]: { ...current, slipSubtype: subtype },
      },
    });
  }

  function addTopic(questionKey: QuestionKey, topicId: string) {
    if (!session) return;
    const current = session.feedback[questionKey] ?? {
      result: null,
      cause: null,
      slipSubtype: null,
      topics: [],
    };
    const selection = getFeedbackChapter(session, current);
    const topic = selection
      ? getChapter(selection.subjectId, selection.chapterId)?.topics.find(
      (candidate) => candidate.id === topicId,
        )
      : undefined;
    if (!topic || current.topics.some((existing) => existing.id === topic.id)) {
      return;
    }

    const updatedTopics = [...current.topics, { id: topic.id, name: topic.name }];
    setSession({
      ...session,
      feedback: {
        ...session.feedback,
        [questionKey]: {
          ...current,
          topics: updatedTopics,
        },
      },
    });

    if (current.questionId) {
      const card = questionCards.find((c) => c.id === current.questionId);
      if (card && !card.topicIds.includes(topic.id)) {
        void updateQuestionCard(card, {
          subjectId: card.subjectId,
          chapterId: card.chapterId,
          topicIds: [...card.topicIds, topic.id],
          promptText: card.promptText,
          promptImageId: card.promptImageId,
          solutionText: card.solutionText,
          solutionImageId: card.solutionImageId,
          smarterApproachText: card.smarterApproachText,
          smarterApproachImageId: card.smarterApproachImageId,
          keyInsight: card.keyInsight,
        }).then((updated) => {
          setQuestionCards((cards) =>
            cards.map((item) => (item.id === updated.id ? updated : item)),
          );
        });
      }
    }
  }

  function removeTopic(questionKey: QuestionKey, topicToRemove: string) {
    if (!session) return;
    const current = session.feedback[questionKey];
    if (!current) return;
    const updatedTopics = current.topics.filter((topic) => topic.id !== topicToRemove);
    setSession({
      ...session,
      feedback: {
        ...session.feedback,
        [questionKey]: {
          ...current,
          topics: updatedTopics,
        },
      },
    });

    if (current.questionId) {
      const card = questionCards.find((c) => c.id === current.questionId);
      if (card && card.topicIds.includes(topicToRemove)) {
        void updateQuestionCard(card, {
          subjectId: card.subjectId,
          chapterId: card.chapterId,
          topicIds: card.topicIds.filter((id) => id !== topicToRemove),
          promptText: card.promptText,
          promptImageId: card.promptImageId,
          solutionText: card.solutionText,
          solutionImageId: card.solutionImageId,
          smarterApproachText: card.smarterApproachText,
          smarterApproachImageId: card.smarterApproachImageId,
          keyInsight: card.keyInsight,
        }).then((updated) => {
          setQuestionCards((cards) =>
            cards.map((item) => (item.id === updated.id ? updated : item)),
          );
        });
      }
    }
  }

  function updateFeedbackForQuestion(
    questionKey: QuestionKey,
    update: (current: NonNullable<ActiveSession["feedback"][number]>) => ActiveSession["feedback"][number],
  ) {
    setSession((current) => {
      if (!current) return current;
      const feedback = current.feedback[questionKey] ?? {
        result: null,
        cause: null,
        slipSubtype: null,
        topics: [],
      };
      return {
        ...current,
        feedback: {
          ...current.feedback,
          [questionKey]: update(feedback),
        },
      };
    });
  }

  async function saveFeedbackQuestionCard(
    questionKey: QuestionKey,
    input: Pick<QuestionCardInput, "promptText" | "promptImageId">,
  ) {
    if (!session || session.sessionKind !== "practice") {
      throw new Error("New question cards can only be saved from practice feedback.");
    }
    if (!input.promptImageId) throw new Error("Add a photo of the question.");
    const feedback = session.feedback[questionKey];
    if (!feedback) throw new Error("The attempt is no longer available.");

    // Question capture remains a session draft. Replacing its photo or text
    // therefore never mutates a persisted question card before session save.
    const attemptId = feedback.attemptId ?? globalThis.crypto.randomUUID();
    updateFeedbackForQuestion(questionKey, (current) => ({
      ...current,
      attemptId,
      questionDraft: { ...current.questionDraft, ...input },
    }));
  }

  async function saveSmarterApproach(
    questionKey: QuestionKey,
    input: Pick<QuestionCardInput, "solutionText" | "solutionImageId" | "solutionImageIds">,
  ) {
    if (!session || session.sessionKind !== "practice") {
      throw new Error("Smarter approaches can only be drafted from practice feedback.");
    }
    if (!(input.solutionImageIds?.length || input.solutionImageId) && !input.solutionText) {
      throw new Error("Add the smarter method as text or an image.");
    }
    updateFeedbackForQuestion(questionKey, (current) => ({
      ...current,
      smarterApproachDraft: input,
      smarterApproachSaved: true,
      questionDraft: { ...current.questionDraft, ...input },
    }));
  }

  async function saveSolution(
    questionKey: QuestionKey,
    input: Pick<QuestionCardInput, "solutionText" | "solutionImageId" | "solutionImageIds">,
  ) {
    if (!session || session.sessionKind !== "practice") {
      throw new Error("Solutions can only be drafted during practice feedback.");
    }
    if (!(input.solutionImageIds?.length || input.solutionImageId) && !input.solutionText) {
      throw new Error("Add the solution as text or an image.");
    }
    updateFeedbackForQuestion(questionKey, (current) => ({
      ...current,
      solutionSaved: true,
      questionDraft: { ...current.questionDraft, ...input },
    }));
  }

  async function saveQuestionDifficulty(questionKey: QuestionKey, difficulty: QuestionDifficulty) {
    if (!session || session.sessionKind !== "practice") {
      throw new Error("Question difficulty can only be set during practice feedback.");
    }
    updateFeedbackForQuestion(questionKey, (current) => ({
      ...current,
      difficulty,
      questionDraft: { ...current.questionDraft, difficulty },
    }));
  }

  async function useQuestionCardForAttempt(
    questionKey: QuestionKey,
    card: QuestionCard,
  ) {
    const feedback = session?.feedback[questionKey];
    if (!session || !feedback) throw new Error("The attempt is no longer available.");
    const selection = getFeedbackChapter(session, feedback);
    if (!selection) throw new Error("Choose this question’s chapter first.");
    if (card.subjectId !== selection.subjectId || card.chapterId !== selection.chapterId) {
      throw new Error("Choose a question card from the selected chapter.");
    }
    // Existing-card use remains a reference to an already-persisted card.
    updateFeedbackForQuestion(questionKey, (current) => ({
      ...current,
      attemptId: current.attemptId ?? globalThis.crypto.randomUUID(),
      questionId: card.id,
      topics: Array.from(
        new Map(
          [
            ...current.topics,
            ...(getChapter(selection.subjectId, selection.chapterId)?.topics ?? [])
              .filter((topic) => card.topicIds.includes(topic.id))
              .map(({ id, name }) => ({ id, name })),
          ].map((topic) => [topic.id, topic]),
        ).values(),
      ),
    }));
    await refreshCardData();
  }

  async function saveFeedbackFactCard(
    questionKey: QuestionKey,
    input: Pick<FactCardInput, "kind" | "promptText" | "promptImageId" | "contentText" | "contentImageId" | "wrongBelief">,
  ) {
    if (!session) throw new Error("The session is no longer available.");
    const frontPresent = Boolean(input.promptText?.trim() || input.promptImageId);
    const backPresent = Boolean(input.contentText?.trim() || input.contentImageId);
    if (!frontPresent || !backPresent) {
      throw new Error("Add text or an image to both sides of the fact card.");
    }
    const feedback = session.feedback[questionKey];
    if (!feedback) throw new Error("The attempt is no longer available.");
    const selection = getFeedbackChapter(session, feedback);
    if (!selection) throw new Error("Choose this question’s chapter first.");
    const attemptId = feedback.attemptId ?? globalThis.crypto.randomUUID();

    // A fact is a first-class card: persist it independently, regardless of
    // whether this attempt's question is still a draft or already exists.
    const card = await createFactCard(
      {
        ...input,
        subjectId: selection.subjectId,
        chapterId: selection.chapterId,
        topicIds: feedback.topics.map((topic) => topic.id),
        createdFromAttemptId: attemptId,
      },
      { userId: authUser?.id },
    );
    updateFeedbackForQuestion(questionKey, (current) => ({
      ...current,
      attemptId,
      factDraft: undefined,
      linkedFactIds: Array.from(new Set([...(current.linkedFactIds ?? []), card.id])),
      unlinkedFactIds: (current.unlinkedFactIds ?? []).filter((id) => id !== card.id),
    }));

    // Link changes remain staged in feedback and are committed with the session.
    if (authUser) await queueImagesForUpload(authUser.id, [input.promptImageId, input.contentImageId].filter((id): id is string => Boolean(id)));
    await refreshCardData();
  }

  async function useFactCardForAttempt(questionKey: QuestionKey, card: FactCard) {
    const feedback = session?.feedback[questionKey];
    if (!session || !feedback) throw new Error("The attempt is no longer available.");
    updateFeedbackForQuestion(questionKey, (current) => ({
      ...current,
      linkedFactIds: Array.from(new Set([...(current.linkedFactIds ?? []), card.id])),
      unlinkedFactIds: (current.unlinkedFactIds ?? []).filter((id) => id !== card.id),
    }));
  }

  async function unlinkFactCardForAttempt(questionKey: QuestionKey, factId: string) {
    const feedback = session?.feedback[questionKey];
    if (!session || !feedback) throw new Error("The attempt is no longer available.");

    // Remove only the relationship. The fact card remains in the independent
    // fact library and remains searchable.
    updateFeedbackForQuestion(questionKey, (current) => ({
      ...current,
      linkedFactIds: (current.linkedFactIds ?? []).filter((id) => id !== factId),
      unlinkedFactIds: Array.from(new Set([...(current.unlinkedFactIds ?? []), factId])),
    }));
    await refreshCardData();
  }

  async function saveSession() {
    if (!session) return;
    if (!authUser || session.ownerUserId !== authUser.id) {
      setSaveError("Sign in to save this practice session.");
      return;
    }
    const activeOwnerUserId = authUser.id;
    if (session.sessionKind === "practice" && isFeedbackExpired(session.feedbackDeadlineAt, Date.now())) {
      await discardExpiredPendingSession(session);
      setSession(null);
      setStudyIntervalError("The feedback deadline has passed. This unfinished practice session was discarded; independently saved fact cards were kept.");
      return;
    }
    const recordId = globalThis.crypto.randomUUID();
    const timestamp = new Date().toISOString();
    const timedQuestions = getTimedQuestionKeys(session).map((questionKey) => ({
      questionKey,
      timeMs: session.questionTimesMs[questionKey],
      context: getQuestionContext(session, questionKey),
    }));
    const getQuestionLabel = (questionKey: QuestionKey) => {
      const context = getQuestionContext(session, questionKey);
      return context
        ? `${getSubject(context.subjectId)?.name ?? context.subjectId} Q${context.questionNumber}`
        : `Question ${questionKey}`;
    };
    const attempts: AttemptRecord[] = [];
    const attemptValidationErrors: string[] = [];
    const topicsByQuestionId = new Map<string, Set<string>>();
    const feedbackWithCards = new Map<QuestionKey, ActiveSession["feedback"][QuestionKey]>();
    const draftQuestions: QuestionCard[] = [];
    const draftFacts: FactCard[] = [];
    const draftLinks: QuestionFactLink[] = [];
    const pendingUnlinks = timedQuestions.flatMap(({ questionKey }) => {
      const feedback = session.feedback[questionKey];
      if (!feedback?.questionId) return [];
      return (feedback.unlinkedFactIds ?? []).map((factId) => ({
        questionId: feedback.questionId as string,
        factId,
      }));
    });
    const pendingUnlinkKeys = new Set(
      pendingUnlinks.map(({ questionId, factId }) => `${questionId}::${factId}`),
    );
    const linkKeys = new Set(
      questionFactLinks
        .filter((link) => !link.deletedAt && !pendingUnlinkKeys.has(`${link.questionId}::${link.factId}`))
        .map((link) => `${link.questionId}::${link.factId}`),
    );

    // Prepare all card records without writing them. They are inserted with the
    // session and attempts in one IndexedDB transaction below.
    for (const { questionKey, context } of timedQuestions) {
      if (!context) {
        attemptValidationErrors.push(`Could not identify the subject for ${getQuestionLabel(questionKey)}.`);
        continue;
      }
      const feedback = session.feedback[questionKey];
      if (!feedback) continue;
      const selection = getFeedbackChapter(session, feedback);
      if (
        feedback.result !== null &&
        feedback.result !== "wrong_question" &&
        !selection
      ) {
        attemptValidationErrors.push(`${getQuestionLabel(questionKey)}: Select the chapter for this question.`);
        continue;
      }
      const attemptId = feedback.attemptId ?? globalThis.crypto.randomUUID();
      let questionId = feedback.questionId;
      if (!questionId && feedback.questionDraft?.promptImageId) {
        if (!selection) {
          attemptValidationErrors.push(`${getQuestionLabel(questionKey)}: Select a chapter before saving its question card.`);
          continue;
        }
        const card = buildQuestionCardRecord(
          {
            ...feedback.questionDraft,
            subjectId: selection.subjectId,
            chapterId: selection.chapterId,
            topicIds: feedback.topics.map((topic) => topic.id),
            createdFromAttemptId: attemptId,
          },
          { userId: authUser?.id },
        );
        draftQuestions.push(card);
        questionId = card.id;
      }
      const nextFeedback = {
        ...feedback,
        ...(questionId ? { questionId } : {}),
        attemptId,
      };
      feedbackWithCards.set(questionKey, nextFeedback);

      if (!questionId) continue;
      const addLink = (factId: string) => {
        const key = `${questionId}::${factId}`;
        if (linkKeys.has(key)) return;
        linkKeys.add(key);
        const now = timestamp;
        draftLinks.push({
          questionId: questionId as string,
          factId,
          ...(authUser ? { ownerUserId: authUser.id } : {}),
          syncStatus: authUser ? "pending" : "local",
          createdAt: now,
          updatedAt: now,
        });
      };
      if (feedback.factDraft) {
        if (!selection) {
          attemptValidationErrors.push(`${getQuestionLabel(questionKey)}: Select a chapter before saving its fact card.`);
          continue;
        }
        const fact = buildFactCardRecord(
          {
            ...feedback.factDraft,
            subjectId: selection.subjectId,
            chapterId: selection.chapterId,
            topicIds: feedback.topics.map((topic) => topic.id),
            createdFromAttemptId: nextFeedback.attemptId,
          },
          { userId: authUser?.id },
        );
        draftFacts.push(fact);
        addLink(fact.id);
      }
      for (const factId of feedback.linkedFactIds ?? []) {
        const fact = factCards.find((item) => item.id === factId && !item.deletedAt);
        if (!fact) throw new Error("A selected fact card is no longer available. Choose it again.");
        if (authUser && fact.ownerUserId && fact.ownerUserId !== authUser.id) {
          throw new Error("The selected fact card does not belong to this account.");
        }
        addLink(factId);
      }
    }
    timedQuestions.forEach(({ questionKey, timeMs }) => {
      const feedback = feedbackWithCards.get(questionKey) ?? session.feedback[questionKey] ?? {
        result: null,
        cause: null,
        slipSubtype: null,
        topics: [],
      };
      attemptValidationErrors.push(
        ...validateAttempt({
          result: feedback.result,
          cause: feedback.cause,
          slipSubtype: feedback.slipSubtype,
          topicIds: feedback.topics.map((topic) => topic.id),
        }).map((message) => `${getQuestionLabel(questionKey)}: ${message}`),
      );
      if (feedback.result !== null && feedback.result !== "right" && feedback.result !== "wrong_question") {
        if (!feedback.questionId) attemptValidationErrors.push(`${getQuestionLabel(questionKey)}: Add a question photo.`);
        if (!feedback.solutionSaved) attemptValidationErrors.push(`${getQuestionLabel(questionKey)}: Save a text or image solution.`);
        if (!feedback.difficulty) attemptValidationErrors.push(`${getQuestionLabel(questionKey)}: Choose intrinsic question difficulty.`);
        if (feedback.cause === "missing_fact" && !questionFactLinks.some((link) => link.questionId === feedback.questionId && !link.deletedAt) && !(feedback.linkedFactIds?.length) && !feedback.factDraft) {
          attemptValidationErrors.push(`${getQuestionLabel(questionKey)}: Link or create the forgotten fact card.`);
        }
      }
      if (timeMs > SMARTER_APPROACH_THRESHOLD_MS && feedback.result === "right" && feedback.smarterApproach === "found" && (!feedback.questionId || !feedback.smarterApproachSaved || !feedback.difficulty)) {
        attemptValidationErrors.push(`${getQuestionLabel(questionKey)}: Complete the faster-method card and difficulty.`);
      }
      if (feedback.result === null) return;
      const selection = getFeedbackChapter(session, feedback);
      if (
        feedback.result !== "wrong_question" &&
        (!selection || !session.selectedChapters.some(
          (item) =>
            item.subjectId === selection.subjectId &&
            item.chapterId === selection.chapterId,
        ))
      ) {
        attemptValidationErrors.push(`${getQuestionLabel(questionKey)}: Select a chapter from this session.`);
        return;
      }
      if (feedback.questionId && feedback.topics.length > 0) {
        const linkedTopics =
          topicsByQuestionId.get(feedback.questionId) ?? new Set<string>();
        feedback.topics.forEach((topic) => linkedTopics.add(topic.id));
        topicsByQuestionId.set(feedback.questionId, linkedTopics);
      }
      attempts.push({
        id: feedback.attemptId ?? globalThis.crypto.randomUUID(),
        ...(authUser ? { ownerUserId: authUser.id } : {}),
        syncStatus: authUser ? "pending" : "local",
        sessionId: recordId,
        ...(selection
          ? {
              subjectId: selection.subjectId,
              chapterId: selection.chapterId,
            }
          : {}),
        ...(feedback.questionId ? { questionId: feedback.questionId } : {}),
        timeMs,
        result: feedback.result,
        ...(feedback.cause ? { cause: feedback.cause } : {}),
        ...(feedback.slipSubtype
          ? { slipSubtype: feedback.slipSubtype }
          : {}),
        topicIds: feedback.topics.map((topic) => topic.id),
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    });
    if (attemptValidationErrors.length > 0) {
      setSaveError(attemptValidationErrors.join(" "));
      return;
    }

    const finalizedQuestionIds = new Set(
      attempts.map((attempt) => attempt.questionId).filter((id): id is string => Boolean(id)),
    );
    const finalizedFactIds = new Set([
      ...questionFactLinks
        .filter((link) => finalizedQuestionIds.has(link.questionId) && !link.deletedAt && !pendingUnlinkKeys.has(`${link.questionId}::${link.factId}`))
        .map((link) => link.factId),
      ...draftLinks.filter((link) => finalizedQuestionIds.has(link.questionId)).map((link) => link.factId),
    ]);
    const finalizedImageIds = new Set<string>();
    questionCards
      .filter((card) => finalizedQuestionIds.has(card.id))
      .forEach((card) => {
        [card.promptImageId, card.solutionImageId, card.smarterApproachImageId,
          ...(card.solutionImageIds ?? [])].forEach((id) => {
          if (id) finalizedImageIds.add(id);
        });
      });
    factCards
      .filter((card) => finalizedFactIds.has(card.id))
      .forEach((card) => {
        [card.promptImageId, card.contentImageId].forEach((id) => {
          if (id) finalizedImageIds.add(id);
        });
      });
    draftQuestions.forEach((card) => {
      [card.promptImageId, card.solutionImageId, card.smarterApproachImageId,
        ...(card.solutionImageIds ?? [])].forEach((id) => {
        if (id) finalizedImageIds.add(id);
      });
    });
    draftFacts.forEach((card) => {
      [card.promptImageId, card.contentImageId].forEach((id) => {
        if (id) finalizedImageIds.add(id);
      });
    });
    // Include replacement images staged on an already-existing question card.
    for (const feedback of feedbackWithCards.values()) {
      const draft = feedback.questionDraft;
      if (!draft) continue;
      [draft.promptImageId, draft.solutionImageId,
        ...(draft.solutionImageIds ?? [])].forEach((id) => {
        if (id) finalizedImageIds.add(id);
      });
    }

    const rightCount = attempts.filter(
      (attempt) => attempt.result === "right",
    ).length;
    const wrongCount = attempts.filter(
      (attempt) => attempt.result === "wrong",
    ).length;
    const couldntSolveCount = attempts.filter(
      (attempt) => attempt.result === "couldnt_solve",
    ).length;
    const topicCounts = new Map<
      string,
      {
        topic: string;
        topicId: string;
        subjectId: string;
        chapterId: string;
        questionCount: number;
      }
    >();
    timedQuestions.forEach(({ questionKey }) => {
      const feedback = session.feedback[questionKey];
      if (
        !feedback ||
        feedback.result === "right" ||
        feedback.result === "wrong_question"
      ) {
        return;
      }
      const selection = getFeedbackChapter(session, feedback);
      if (!selection) return;
      feedback.topics.forEach((topic) => {
        const key = `${selection.subjectId}:${selection.chapterId}:${topic.id}`;
        const current = topicCounts.get(key);
        topicCounts.set(key, {
          topic: topic.name,
          topicId: topic.id,
          subjectId: selection.subjectId,
          chapterId: selection.chapterId,
          questionCount: (current?.questionCount ?? 0) + 1,
        });
      });
    });
    const endedAt = session.endedAt ?? Date.now();
    const selectedChapterDetails = session.selectedChapters.map((selection) => ({
      ...selection,
      subject: getSubject(selection.subjectId),
      chapter: getChapter(selection.subjectId, selection.chapterId),
    }));
    if (selectedChapterDetails.some(({ subject, chapter }) => !subject || !chapter)) {
      setSaveError("One or more selected chapters are not present in the loaded syllabus.");
      return;
    }
    const subjectIds = Array.from(
      new Set(session.selectedChapters.map(({ subjectId }) => subjectId)),
    );
    const subjects = subjectIds
      .map((subjectId) => getSubject(subjectId))
      .filter((subject) => subject !== undefined);
    const subjectLabel = subjects.map((subject) => subject.name).join(", ");
    const chapterLabel = selectedChapterDetails
      .map(({ subject, chapter }) =>
        subjectIds.length > 1
          ? `${subject!.name} · ${chapter!.name}`
          : chapter!.name,
      )
      .join(", ");

    // "Wrong question" attempts remain in attempt history, but are excluded
    // from valid-question counts, accuracy, and average solving time.
    const validAttempts = attempts.filter(
      (attempt) => attempt.result !== "wrong_question",
    );
    const timedQuestionCount = validAttempts.length;
    const activeTimeMs = validAttempts.reduce(
      (total, attempt) => total + attempt.timeMs,
      0,
    );
    const record: SessionRecord = {
      id: recordId,
      ...(authUser
        ? { ownerUserId: authUser.id, syncStatus: "pending" as const }
        : { syncStatus: "local" as const }),
      sessionKind: "practice",
      subject: subjectLabel,
      ...(subjectIds.length === 1 ? { subjectId: subjectIds[0] } : {}),
      subjectIds,
      chapter: chapterLabel,
      ...(session.selectedChapters.length === 1
        ? { chapterId: session.selectedChapters[0].chapterId }
        : {}),
      selectedChapters: session.selectedChapters.map((selection) => ({ ...selection })),
      syllabusExam: jeeSyllabus.exam,
      startedAt: new Date(session.startedAt).toISOString(),
      endedAt: new Date(endedAt).toISOString(),
      plannedDurationMinutes: session.duration,
      status: endedAt >= session.endsAt ? "completed" : "ended_early",
      rightCount,
      wrongCount,
      couldntSolveCount,
      timedQuestionCount,
      activeTimeMs,
      avgTimePerQuestionMs:
        timedQuestionCount > 0
          ? Math.round(activeTimeMs / timedQuestionCount)
          : null,
      weakTopics: Array.from(topicCounts, ([, topic]) => ({
        topic: topic.topic,
        topicId: topic.topicId,
        subjectId: topic.subjectId,
        chapterId: topic.chapterId,
        questionCount: topic.questionCount,
      })),
    };

    setIsSavingSession(true);
    setSaveError(null);
    try {
      if (activeSessionWriteTimeout.current !== null) {
        window.clearTimeout(activeSessionWriteTimeout.current);
        activeSessionWriteTimeout.current = null;
      }
      await activeSessionWriteQueue.current;
      const updatedQuestionCards = new Map<string, QuestionCard>();
      await database.transaction(
        "rw",
        [database.sessions, database.attempts, database.activeSession, database.pendingFeedback, database.questions, database.factCards, database.questionFactLinks],
        async () => {
          // Re-check inside the same local transaction as the complete feedback write.
          if (session.sessionKind === "practice" && isFeedbackExpired(session.feedbackDeadlineAt, Date.now())) {
            throw new Error("The feedback deadline passed before the session could be committed.");
          }
          await database.sessions.add(record);
          if (draftQuestions.length) await database.questions.bulkAdd(draftQuestions);
          if (draftFacts.length) await database.factCards.bulkAdd(draftFacts);
          if (authUser) {
            for (const factId of new Set(draftLinks.map((link) => link.factId))) {
              const fact = await database.factCards.get(factId);
              if (fact && !fact.ownerUserId) {
                await database.factCards.put({
                  ...fact,
                  ownerUserId: authUser.id,
                  syncStatus: "pending",
                  updatedAt: timestamp,
                });
              }
            }
          }
          for (const { questionId, factId } of pendingUnlinks) {
            const existingLink = await database.questionFactLinks.get([questionId, factId]);
            if (existingLink && !existingLink.deletedAt) {
              await database.questionFactLinks.put({
                ...existingLink,
                deletedAt: timestamp,
                updatedAt: timestamp,
                syncStatus: authUser ? "pending" : "local",
              });
            }
          }
          if (draftLinks.length) await database.questionFactLinks.bulkPut(draftLinks);
          await database.attempts.bulkPut(attempts);
          for (const feedback of feedbackWithCards.values()) {
            if (!feedback.questionId || !feedback.questionDraft) continue;
            const card = await database.questions.get(feedback.questionId);
            if (!card) continue;
            const updated: QuestionCard = {
              ...card,
              ...feedback.questionDraft,
              updatedAt: timestamp,
              syncStatus: card.ownerUserId ? "pending" : "local",
            };
            await database.questions.put(updated);
            updatedQuestionCards.set(updated.id, updated);
          }
          for (const [questionId, topicIds] of topicsByQuestionId) {
            const card = await database.questions.get(questionId);
            if (!card) continue;
            const updated: QuestionCard = {
              ...card,
              topicIds: Array.from(new Set([...card.topicIds, ...topicIds])),
              updatedAt: timestamp,
              syncStatus: card.ownerUserId ? "pending" : "local",
            };
            await database.questions.put(updated);
            updatedQuestionCards.set(questionId, updated);
          }
          const questionSeenCounts = new Map<string, number>();
          attempts.forEach((attempt) => {
            if (attempt.questionId) {
              questionSeenCounts.set(attempt.questionId, (questionSeenCounts.get(attempt.questionId) ?? 0) + 1);
            }
          });
          for (const [questionId, seenCount] of questionSeenCounts) {
            const card = await database.questions.get(questionId);
            if (!card) continue;
            const updated: QuestionCard = {
              ...card,
              timesSeen: card.timesSeen + seenCount,
              lastSeenAt: timestamp,
              updatedAt: timestamp,
              syncStatus: card.ownerUserId ? "pending" : "local",
            };
            await database.questions.put(updated);
            updatedQuestionCards.set(questionId, updated);
          }
          if (session.sessionKind === "practice" && isFeedbackExpired(session.feedbackDeadlineAt, Date.now())) {
            throw new Error("The feedback deadline passed before the session could be committed.");
          }
          record.feedbackSubmittedAt = new Date().toISOString();
          await database.sessions.update(record.id, { feedbackSubmittedAt: record.feedbackSubmittedAt });
          await database.activeSession.delete(activeSessionId(activeOwnerUserId));
          if (editingPendingFeedbackId) await database.pendingFeedback.delete(editingPendingFeedbackId);
        },
      );
      if (updatedQuestionCards.size > 0 || draftQuestions.length > 0) {
        setQuestionCards((cards) =>
          [...cards.map((card) => updatedQuestionCards.get(card.id) ?? card), ...draftQuestions],
        );
      }
      setPersistenceError(null);
      setSavedSessions((current) =>
        [record, ...current].sort((left, right) =>
          right.endedAt.localeCompare(left.endedAt),
        ),
      );
      setAttemptRecords((current) => [
        ...attempts,
        ...current.filter(
          (existing) => !attempts.some((attempt) => attempt.id === existing.id),
        ),
      ]);
      if (!authUser) {
        setUnassignedSessionCount((count) => count + 1);
      }
      // Everything below is post-commit housekeeping. A refresh, Drive or
      // cloud failure must not make a committed session look unsaved.
      try {
        if (draftFacts.length || draftLinks.length || pendingUnlinks.length) await refreshCardData();
      } catch (refreshError) {
        setPersistenceError(
          refreshError instanceof Error ? refreshError.message : "Cards were saved, but the view could not refresh.",
        );
      }
      try {
        if (authUser) await queueImagesForUpload(authUser.id, Array.from(finalizedImageIds));
      } catch (imageQueueError) {
        setSyncError(
          imageQueueError instanceof Error
            ? imageQueueError.message
            : "Your session is saved, but photo uploads are pending.",
        );
      }
      // The local transaction above is the save operation. Show the summary
      // immediately; cloud backup continues independently and must never keep
      // the Save session button in a loading state.
      if (editingPendingFeedbackId) {
        setPendingFeedback((items) => items.filter((item) => item.id !== editingPendingFeedbackId));
        setEditingPendingFeedbackId(null);
      }
      setSession({ ...session, phase: "summary", record });
      if (authUser) {
        void performSync(authUser, true);
      }
    } catch (error) {
      setSaveError(
        error instanceof Error
          ? `Could not save this session: ${error.message}`
          : "Could not save this session. Please try again.",
      );
    } finally {
      setIsSavingSession(false);
    }
  }

  async function resumeRecoveredSession() {
    if (!recoveryCandidate || !authUser) return;
    const resumedAt = Date.now();
    let candidate = recoveryCandidate;
    if (candidate.session.questionTrackMigrationError) {
      setPersistenceError(candidate.session.questionTrackMigrationError);
      return;
    }
    const daySnapshot = candidate.session.sessionKind === "practice"
      ? await getOrCreateStudyDaySnapshot(authUser.id, new Date(candidate.session.startedAt))
      : null;
    if (candidate.session.sessionKind === "practice") {
      const deadlineAt = daySnapshot
        ? getFeedbackDeadlineAt(new Date(candidate.session.startedAt), daySnapshot.schedule, daySnapshot.feedbackGraceHours ?? 6)
        : null;
      if (isFeedbackExpired(deadlineAt, resumedAt)) {
        await discardExpiredPendingSession(candidate.session);
        setRecoveryCandidate(null);
        setStudyIntervalError("The feedback deadline has passed. The unfinished practice session was discarded. Independently saved fact cards were kept.");
        return;
      }
      candidate = {
        ...candidate,
        session: { ...candidate.session, feedbackDeadlineAt: deadlineAt ?? undefined },
      };
    }
    if (candidate.session.sessionKind === "practice" && candidate.session.phase === "active") {
      const intervals = daySnapshot
        ? resolveDayIntervals(new Date(candidate.session.startedAt), daySnapshot.schedule, candidate.session.startedAt)
        : [];
      const containingInterval = intervals.find((interval) =>
        candidate.session.startedAt >= interval.startAt && candidate.session.startedAt < interval.endAt
      );
      if (containingInterval) {
        candidate = {
          ...candidate,
          session: {
            ...candidate.session,
            endsAt: getPracticeSessionEndAt(candidate.session.startedAt, candidate.session.endsAt, containingInterval.endAt),
          },
        };
      } else {
        // A legacy/recovered practice session that did not begin in an allowed
        // interval is ended at its start rather than being allowed to continue.
        candidate = {
          ...candidate,
          session: {
            ...candidate.session,
            endsAt: getPracticeSessionEndAt(candidate.session.startedAt, candidate.session.endsAt, null),
          },
        };
      }
    }
    const recovered = recoverSessionSnapshot(candidate, resumedAt);
    lastInteractionAtRef.current = recovered.lastInteractionAt;
    pendingWarningRef.current = recovered.pendingWarning;
    setPendingWarning(recovered.pendingWarning);
    setNow(resumedAt);
    setRecoveryCandidate(null);
    setSession(recovered.session);
    setPersistenceError(null);
  }

  async function discardRecoveredSession() {
    try {
      await clearActiveSessionSnapshot();
      setRecoveryCandidate(null);
      setPendingWarning(null);
      pendingWarningRef.current = null;
      lastInteractionAtRef.current = Date.now();
    } catch (error) {
      setPersistenceError(
        error instanceof Error
          ? `Could not discard the recovered session: ${error.message}`
          : "Could not discard the recovered session.",
      );
    }
  }

  async function pauseFeedbackForLater() {
    if (
      !session ||
      session.phase !== "feedback" ||
      !authUser ||
      session.ownerUserId !== authUser.id
    ) return;
    try {
      const id = editingPendingFeedbackId ?? globalThis.crypto.randomUUID();
      const snapshot: PendingFeedbackRecord = {
        id,
        session,
        lastInteractionAt: Date.now(),
        pendingWarning: null,
        savedAt: Date.now(),
        ownerUserId: authUser.id,
        deadlineAt: session.feedbackDeadlineAt ?? null,
      };
      if (activeSessionWriteTimeout.current !== null) {
        window.clearTimeout(activeSessionWriteTimeout.current);
        activeSessionWriteTimeout.current = null;
      }
      await activeSessionWriteQueue.current;
      await database.transaction("rw", [database.pendingFeedback, database.activeSession], async () => {
        await database.pendingFeedback.put(snapshot);
        await database.activeSession.delete(activeSessionId(authUser.id));
      });
      const items = await database.pendingFeedback.where("ownerUserId").equals(authUser.id).toArray();
      setPendingFeedback(items);
      setEditingPendingFeedbackId(null);
      setSession(null);
      setActiveTab("practice");
      setPersistenceError(null);
    } catch (error) {
      setPersistenceError(error instanceof Error ? `Could not save feedback for later: ${error.message}` : "Could not save feedback for later.");
    }
  }

  async function resumePendingFeedback(item: PendingFeedbackRecord) {
    if (!authUser || item.ownerUserId !== authUser.id) {
      setPersistenceError("This pending feedback belongs to a different account.");
      return;
    }
    if (item.session.questionTrackMigrationError) {
      setPersistenceError(item.session.questionTrackMigrationError);
      return;
    }
    if (item.deadlineAt !== null && isFeedbackExpired(item.deadlineAt, Date.now())) {
      await discardPendingFeedback(item);
      return;
    }
    try {
      const snapshot: ActiveSessionSnapshot = {
        id: activeSessionId(authUser.id),
        ownerUserId: authUser.id,
        session: {
          ...normalizeQuestionTracks(item.session),
          ownerUserId: authUser.id,
        },
        lastInteractionAt: item.lastInteractionAt,
        pendingWarning: null,
        savedAt: Date.now(),
      };
      await database.transaction("rw", [database.activeSession, database.pendingFeedback], async () => {
        await database.activeSession.put(snapshot);
        await database.pendingFeedback.delete(item.id);
      });
      setPendingFeedback((items) => items.filter((entry) => entry.id !== item.id));
      setEditingPendingFeedbackId(null);
      lastInteractionAtRef.current = snapshot.lastInteractionAt;
      setSession(snapshot.session);
      setActiveTab("practice");
    } catch (error) {
      setPersistenceError(error instanceof Error ? error.message : "Could not reopen pending feedback.");
    }
  }

  async function discardPendingFeedback(item: PendingFeedbackRecord) {
    try {
      await discardExpiredPendingSession(item.session);
      await database.pendingFeedback.delete(item.id);
      setPendingFeedback((items) => items.filter((entry) => entry.id !== item.id));
    } catch (error) {
      setPersistenceError(error instanceof Error ? error.message : "Could not discard pending feedback.");
    }
  }

  async function startNewSession() {
    try {
      await clearActiveSessionSnapshot();
      setSession(null);
      setActiveTab("practice");
      setPendingWarning(null);
      pendingWarningRef.current = null;
      lastInteractionAtRef.current = Date.now();
    } catch (error) {
      setPersistenceError(
        error instanceof Error
          ? `Could not clear the previous session: ${error.message}`
          : "Could not clear the previous session.",
      );
    }
  }

  if (isAuthLoading || isLoadingActiveSession) {
    return (
      <main className="setup-shell">
        <section className="setup-card app-page-card" aria-live="polite">
          <h1>Loading your study space…</h1>
        </section>
      </main>
    );
  }

  if (!authUser) {
    return (
      <main className="setup-shell">
        <section className="setup-card app-page-card" aria-labelledby="app-title">
          <h1 id="app-title">Sign in to continue.</h1>
          <p className="intro">
            A Google account is required so every practice session, question
            card, fact card and image is associated with your account and can
            sync across devices.
          </p>
          <AccountPanel
            configured={supabaseConfigured}
            email={undefined}
            authMessage={authMessage}
            authError={authError}
            isSubmittingAuth={isSubmittingAuth}
            unassignedSessionCount={unassignedSessionCount}
            unassignedCardCount={unassignedCardCount}
            onGoogleSignIn={() => void signInWithGoogle()}
            onSignOut={() => undefined}
            onImportLocalSessions={() => undefined}
          />
        </section>
      </main>
    );
  }

  if (recoveryCandidate) {
    return (
      <SessionRecoveryScreen
        snapshot={recoveryCandidate}
        error={persistenceError}
        onResume={() => void resumeRecoveredSession()}
        onDiscard={() => void discardRecoveredSession()}
      />
    );
  }

  if (!session && activeTab === "pending-feedback") {
    return <TabScreenTransition screenKey={activeTab}><PendingFeedbackScreen items={visiblePendingFeedback} onBack={() => setActiveTab("practice")} onResume={(item) => void resumePendingFeedback(item)} onDiscard={(item) => void discardPendingFeedback(item)} /></TabScreenTransition>;
  }

  if (!session && activeTab === "revision" && authUser) {
    const revisionDaySnapshot = studyDaySnapshots.find(
      (snapshot) => snapshot.dateKey === getLocalDateKey(new Date(now)),
    );
    const revisionIntervals = revisionDaySnapshot
      ? resolveDayIntervals(new Date(now), revisionDaySnapshot.schedule, now)
      : [];
    return (
      <TabScreenTransition screenKey={activeTab}>
        <RevisionScreen
          userId={authUser.id}
          questions={questionCards}
          facts={factCards}
          links={questionFactLinks}
          attempts={attemptRecords}
          questionReviews={questionReviews}
          factReviews={factReviews}
          sessions={savedSessions}
          intervals={revisionIntervals}
          remainingStudyMinutes={getRemainingScheduledMinutes(revisionIntervals, now)}
          onNavigate={navigate}
          onConnectDrive={() => connectGoogleDrive()}
          onImageUploadComplete={() => { if (authUser) void performSync(authUser); }}
          onCreateFact={async (input) => {
            const card = await createFactCard(input, { userId: authUser.id });
            await refreshCardData();
            void performSync(authUser);
            return card;
          }}
          onCreateLinkedFact={(input, questionId) =>
            createFactCardAndLink(input, questionId, { userId: authUser.id }).then(async (card) => {
              await refreshCardData();
              if (authUser) void performSync(authUser);
              return card;
            })
          }
          onLinkFact={async (questionId, factId) => {
            await linkQuestionAndFact(questionId, factId, { userId: authUser.id });
            await refreshCardData();
            if (authUser) void performSync(authUser);
          }}
          onCommitted={async () => {
            await refreshCardData();
            const records = await database.sessions
              .where("ownerUserId")
              .equals(authUser.id)
              .toArray();
            setSavedSessions(
              records.sort((left, right) =>
                right.endedAt.localeCompare(left.endedAt),
              ),
            );
            await performSync(authUser);
          }}
        />
      </TabScreenTransition>
    );
  }

  if (!session && activeTab === "sync") {
    return (
      <TabScreenTransition screenKey={activeTab}>
      <SyncScreen
        email={authUser?.email}
        configured={supabaseConfigured}
        syncStatus={syncStatus}
        syncError={syncError}
        driveStatus={driveConnectionStatus}
        driveError={driveConnectionError}
        sessions={savedSessions}
        facts={factCards}
        pendingPhotoCount={pendingPhotoCount}
        syncPhase={syncPhase}
        photoUploadProgress={photoUploadProgress}
        syncingSessionId={syncingSessionId}
        syncingFactCardId={syncingFactCardId}
        driveProgress={syncDriveProgress}
        onBack={() => setActiveTab("practice")}
        onNavigate={navigate}
        onSyncNow={() => {
          if (authUser) {
            void retryFailedUploads(authUser.id)
              .then(() => performSync(authUser))
              .catch((error: unknown) => {
                setSyncStatus("error");
                setSyncError(error instanceof Error ? error.message : "Could not retry backup.");
              });
          }
        }}
        onConnectDrive={() => void connectGoogleDrive()}
        onSignIn={() => void signInWithGoogle()}
      />
      </TabScreenTransition>
    );
  }

  if (!session && activeTab === "cards") {
    return (
      <TabScreenTransition screenKey={activeTab}>
      <CardsScreen
        questions={questionCards}
        facts={factCards}
        links={questionFactLinks}
        reviews={factReviews}
        attempts={attemptRecords}
        userId={authUser?.id}
        onImageUploadComplete={() => { if (authUser) void performSync(authUser); }}
        syncError={syncError}
        onCreateFact={(input) =>
          createFactCard(input, { userId: authUser?.id }).then(async (card) => {
            await refreshCardData();
            if (authUser) void performSync(authUser);
            return card;
          })
        }
        onCreateLinkedFact={(input, questionId) =>
          createFactCardAndLink(input, questionId, {
            userId: authUser?.id,
          }).then(async (card) => {
            await refreshCardData();
            if (authUser) void performSync(authUser);
            return card;
          })
        }
        onUpdateQuestion={(card, input) =>
          updateQuestionCard(card, input).then(async (updated) => {
            await refreshCardData();
            if (authUser) void performSync(authUser);
            return updated;
          })
        }
        onUpdateFact={(card, input) =>
          updateFactCard(card, input).then(async (updated) => {
            await refreshCardData();
            if (authUser) void performSync(authUser);
            return updated;
          })
        }
        onDeleteQuestion={(id) =>
          softDeleteQuestionCard(id).then(async () => {
            await refreshCardData();
            if (authUser) void performSync(authUser);
          })
        }
        onDeleteFact={(id) =>
          softDeleteFactCard(id).then(async () => {
            await refreshCardData();
            if (authUser) void performSync(authUser);
          })
        }
        onLink={async (questionId, factId) => {
          await linkQuestionAndFact(questionId, factId, {
            userId: authUser?.id,
          });
          await refreshCardData();
          if (authUser) void performSync(authUser);
        }}
        onUnlink={async (questionId, factId) => {
          await unlinkQuestionAndFact(questionId, factId);
          await refreshCardData();
          if (authUser) void performSync(authUser);
        }}
        onRefresh={refreshCardData}
        activeTab="cards"
        onNavigate={navigate}
      />
      </TabScreenTransition>
    );
  }

  if (!session && activeTab === "history") {
    return (
      <TabScreenTransition screenKey={activeTab}>
      <main className="cards-shell">
        <header className="cards-header app-page-heading">
          <div>
            <h1>Study history</h1>
          </div>
        </header>
        <section className="saved-sessions history-page-list">
          <h2>Saved sessions</h2>
          {isLoadingSessions ? (
            <p className="history-empty">Loading saved sessions…</p>
          ) : savedSessions.length === 0 ? (
            <p className="history-empty">Your saved sessions will appear here.</p>
          ) : (
            <ul>
              {savedSessions.map((record) => (
                <li key={record.id}>
                  <div className="history-session-title">
                    <strong>{record.chapter}</strong>
                    <span>
                      {record.sessionKind === "question_revision"
                        ? "Question revision"
                        : record.sessionKind === "fact_revision"
                          ? "Fact revision"
                          : "Practice"}
                      {" · "}{record.subject} · {new Date(record.endedAt).toLocaleDateString()}
                    </span>
                  </div>
                  <div className="history-session-stats">
                    <span>{record.timedQuestionCount} timed</span>
                    <span>{record.rightCount} right</span>
                    <span>{record.wrongCount} wrong</span>
                    <span>{formatStopwatch(record.activeTimeMs)} active</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <MainNavigation activeTab={activeTab} onNavigate={navigate} />
      </main>
      </TabScreenTransition>
    );
  }

  if (!session && activeTab === "streak") {
    return (
      <TabScreenTransition screenKey={activeTab}>
        <StreakScreen
          sessions={savedSessions}
          attempts={attemptRecords}
          now={now}
          onNavigate={navigate}
        />
      </TabScreenTransition>
    );
  }

  if (session?.phase === "summary" && session.record) {
    return (
      <SessionSummaryScreen
        record={session.record}
        feedback={session.feedback}
        questionTimesMs={session.questionTimesMs}
        questionOrder={session.questionOrder}
        questionCards={questionCards}
        questionFactLinks={questionFactLinks}
        syncStatus={syncStatus}
        syncError={syncError}
        onRetrySync={() => { if (!authUser) return; void (async () => { const pending = await database.localImages.where("ownerUserId").equals(authUser.id)
            .filter((image) => ["pending", "uploading", "failed"].includes(image.status)).count(); if (pending > 0 && !hasDriveConnection(authUser.id)) { await connectGoogleDrive(); return; } await performSync(authUser, true); })().catch((error: unknown) => { setSyncStatus("error"); setSyncError(error instanceof Error ? error.message : "Could not retry sync."); }); }}
        onNewSession={() => void startNewSession()}
      />
    );
  }

  if (session?.phase === "feedback") {
    return (
      <SessionFeedbackScreen
        session={session}
        feedbackDeadlineAt={session.feedbackDeadlineAt}
        userId={authUser.id}
        onImageUploadComplete={() => { if (authUser) void performSync(authUser); }}
        persistenceError={persistenceError}
        saveError={saveError}
        isSaving={isSavingSession}
        onSetQuestionResult={setQuestionResult}
        onSetQuestionChapter={setQuestionChapter}
        onSetCause={setQuestionCause}
        onSetSlipSubtype={setQuestionSlipSubtype}
        onSetSmarterApproach={setSmarterApproach}
        onAddTopic={addTopic}
        onRemoveTopic={removeTopic}
        questions={questionCards}
        facts={factCards}
        links={questionFactLinks}
        onCreateQuestionCard={saveFeedbackQuestionCard}
        onUseQuestionCard={useQuestionCardForAttempt}
        onSaveSmarterApproach={saveSmarterApproach}
        onSaveSolution={saveSolution}
        onSaveDifficulty={saveQuestionDifficulty}
        onCreateFactCard={saveFeedbackFactCard}
        onUseFactCard={useFactCardForAttempt}
        onUnlinkFactCard={unlinkFactCardForAttempt}
        onSave={() => void saveSession()}
        onPause={() => void pauseFeedbackForLater()}
        onCursorChange={(index) => setSession((current) => current?.phase === "feedback" ? { ...current, feedbackCursor: index } : current)}
        onFormDraftChange={(draft) => setSession((current) => current?.phase === "feedback" ? { ...current, feedbackFormDraft: draft } : current)}
      />
    );
  }

  if (session) {
    return (
        <PracticeSessionScreen
          session={session}
          remaining={remaining}
          stopwatchElapsed={stopwatchElapsed}
          isOverAverage={isOverAverage}
          warning={pendingWarning}
          persistenceError={persistenceError}
          onEnd={() => endSession()}
          onSelectSubject={selectSessionSubject}
          onToggleStopwatch={toggleStopwatch}
          onSkipQuestion={skipNextQuestion}
          onUpdateQuestionNumber={updateQuestionNumberText}
          onCommitQuestionNumber={commitQuestionNumberText}
          onConfirmStillHere={confirmStillHere}
        />
    );
  }

  const syllabusChapters = jeeSyllabus.subjects.flatMap((subject) =>
    subject.chapters.map((chapter) => ({ ...chapter, subjectId: subject.id })),
  );
  const dayOffDates = new Set(
    studyDaySnapshots
      .filter((snapshot) => snapshot.schedule.off)
      .map((snapshot) => snapshot.dateKey),
  );
  const todayKey = new Date().toLocaleDateString();
  const todaySessions = savedSessions.filter((record) =>
    new Date(record.endedAt).toLocaleDateString() === todayKey
  );

  return (
      <TabScreenTransition screenKey={activeTab}>
    <main className="setup-shell measure-home measure-screen-enter">
      <section className="setup-card measure-home-card" aria-labelledby="app-title">
        <section className="measure-utility-bar" aria-label="Account, backup and today's study schedule">
          <div className="measure-utility-topline">
            {visiblePendingFeedback.length > 0 && <button type="button" className="measure-utility-sync" onClick={() => setActiveTab("pending-feedback")}><span className="measure-sync-indicator is-pending" aria-hidden="true" /><span>{visiblePendingFeedback.length} feedback pending</span><span aria-hidden="true">↗</span></button>}
            <button type="button" className="measure-utility-sync" onClick={() => setActiveTab("sync")}>
              <span className={`measure-sync-indicator is-${syncStatus}`} aria-hidden="true" />
              <span>{!authUser ? "Local only" : syncStatus === "syncing" ? "Syncing" : syncStatus === "error" ? "Sync issue" : pendingPhotoCount > 0 ? `${pendingPhotoCount} pending` : syncStatus === "synced" ? "Backed up" : "Backup status"}</span>
              <span aria-hidden="true">↗</span>
            </button>
            <div className="measure-utility-account">
              <span title={authUser?.email ?? "Not signed in"}>{authUser?.email ?? "Not signed in"}</span>
              {authUser ? (
                <button type="button" onClick={() => void signOut()} disabled={isSubmittingAuth}>Sign out</button>
              ) : (
                <button type="button" onClick={() => document.getElementById("measure-account")?.scrollIntoView({ behavior: "smooth", block: "center" })}>Sign in</button>
              )}
            </div>
          </div>
          <StudyIntervalPanel userId={authUser.id} sessions={savedSessions} />
        </section>

        <StatSection
          sessions={savedSessions}
          attempts={attemptRecords}
          chapters={syllabusChapters}
          chapterThresholds={chapterThresholds}
          dayOffDates={dayOffDates}
          now={Date.now()}
          totalQuestionsPracticed={savedSessions.reduce(
            (total, record) => total + record.rightCount + record.wrongCount + record.couldntSolveCount,
            0,
          )}
          factsCount={factCards.filter((card) => !card.deletedAt).length}
        />

        <section className="measure-create-card" aria-labelledby="measure-create-title">
          <div>
            <h2 id="measure-create-title">Start a practice session</h2>
            <p>Choose chapters and set your session length.</p>
          </div>
          <form className="setup-form" onSubmit={startSession}>
            {studyIntervalError && <p className="database-error" role="alert">{studyIntervalError}</p>}
            <SearchSelect
              label="Add chapters"
              value=""
              showAllOnFocus
              options={availableChapterOptions
                .filter((option) => !setup.selectedChapters.some(
                  (selection) =>
                    selection.subjectId === option.subjectId &&
                    selection.chapterId === option.chapterId,
                ))
                .map((option) => ({
                  id: option.key,
                  label: option.name,
                  detail: option.detail,
                }))}
              placeholder="Search by chapter or subject"
              emptyMessage="No chapters match. Try another search."
              onChange={(key) => {
                const option = availableChapterOptions.find(
                  (candidate) => candidate.key === key,
                );
                if (!option) return;
                setSetup((current) => ({
                  ...current,
                  selectedChapters: [
                    ...current.selectedChapters,
                    {
                      subjectId: option.subjectId,
                      chapterId: option.chapterId,
                    },
                  ],
                }));
              }}
            />
            {setup.selectedChapters.length > 0 && (
              <ul className="selected-chapters" aria-label="Selected chapters">
                {setup.selectedChapters.map((selection) => {
                  const subject = getSubject(selection.subjectId);
                  const chapter = getChapter(selection.subjectId, selection.chapterId);
                  return (
                    <li key={`${selection.subjectId}:${selection.chapterId}`}>
                      <span>
                        <strong>{chapter?.name ?? selection.chapterId}</strong>
                        <small>{subject?.name ?? selection.subjectId}</small>
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove ${chapter?.name ?? selection.chapterId}`}
                        onClick={() => setSetup((current) => ({
                          ...current,
                          selectedChapters: current.selectedChapters.filter(
                            (item) =>
                              item.subjectId !== selection.subjectId ||
                              item.chapterId !== selection.chapterId,
                          ),
                        }))}
                      >
                        ×
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <fieldset className="duration-field">
              <legend>Duration</legend>
              <div className="duration-options">
                {DURATIONS.map((duration) => (
                  <button
                    className={setup.duration === duration ? "duration-option selected" : "duration-option"}
                    key={duration}
                    type="button"
                    aria-pressed={setup.duration === duration}
                    onClick={() => updateSetup("duration", duration)}
                  >
                    {duration} min
                  </button>
                ))}
              </div>
            </fieldset>
            <label>
              Starting question number
              <input
                type="number" min="1" step="1" value={setup.startingQuestion}
                onChange={(event) => updateSetup(
                  "startingQuestion",
                  event.target.value === "" ? 0 : Number(event.target.value),
                )}
                required
              />
            </label>
            <button
              className="start-button" type="submit"
              disabled={setup.selectedChapters.length === 0 || setup.startingQuestion < 1 || isStartingSession}
            >
              {isStartingSession ? "Checking schedule…" : "Start session"}
              <span aria-hidden="true">→</span>
            </button>
          </form>
        </section>

        {!authUser && (
          <div id="measure-account">
            <AccountPanel
              configured={supabaseConfigured}
              email={undefined}
              authMessage={authMessage}
              authError={authError}
              isSubmittingAuth={isSubmittingAuth}
              unassignedSessionCount={unassignedSessionCount}
              unassignedCardCount={unassignedCardCount}
              onGoogleSignIn={() => void signInWithGoogle()}
              onSignOut={() => void signOut()}
              onImportLocalSessions={() => void importLocalSessions()}
            />
          </div>
        )}
        <p className="storage-note">
          {authUser
            ? "Sessions are stored locally first and synced securely when online."
            : "Sessions are saved on this device. Sign in to enable cloud backup and sync."}
        </p>
        {persistenceError && <p className="database-error" role="alert">{persistenceError}</p>}
        {databaseError && <p className="database-error" role="alert">{databaseError}</p>}

        <section className="saved-sessions measure-today-history" aria-labelledby="saved-sessions-title">
          <div className="measure-section-heading">
            <div><p className="measure-overline">YOUR DAY</p><h2 id="saved-sessions-title">Today's study history</h2></div>
            <button type="button" onClick={() => setActiveTab("history")}>See all <span aria-hidden="true">›</span></button>
          </div>
          {isLoadingSessions ? (
            <p className="history-empty">Loading saved sessions…</p>
          ) : todaySessions.length === 0 ? (
            <p className="history-empty">Your completed study sessions for today will appear here.</p>
          ) : (
            <ul>
              {todaySessions.slice(0, 4).map((record) => {
                const questionCount =
                  record.rightCount + record.wrongCount + record.couldntSolveCount;
                const accuracy =
                  questionCount > 0
                    ? Math.round((record.rightCount / questionCount) * 100)
                    : null;
                const averageSeconds =
                  record.avgTimePerQuestionMs === null
                    ? null
                    : Math.round(record.avgTimePerQuestionMs / 1000);
                const averageTime =
                  averageSeconds === null
                    ? "—"
                    : `${Math.floor(averageSeconds / 60)}:${String(averageSeconds % 60).padStart(2, "0")}`;
                const activeMinutes = Math.round(record.activeTimeMs / 60000);
                const startTime = new Date(record.startedAt).toLocaleTimeString([], {
                  hour: "numeric",
                  minute: "2-digit",
                });
                const endTime = new Date(record.endedAt).toLocaleTimeString([], {
                  hour: "numeric",
                  minute: "2-digit",
                });
                return (
                  <li className="measure-history-row" key={record.id}>
                    <div className="measure-history-subject">
                      <strong title={record.subject}>
                        {record.sessionKind === "question_revision"
                          ? "Question revision"
                          : record.sessionKind === "fact_revision"
                            ? "Fact revision"
                            : record.subject}
                      </strong>
                      <span className="measure-history-chapter" title={record.chapter}>{record.chapter}</span>
                      <span className="measure-history-planned">{record.plannedDurationMinutes} min planned</span>
                    </div>
                    <div className="measure-history-usage">
                      <span className="measure-history-used">{activeMinutes > 0 ? `${activeMinutes} min` : "under 1 min"}</span>
                      <strong>{questionCount}</strong>
                      <span className="measure-history-label">total attempt</span>
                    </div>
                    <div className="measure-history-metric">
                      <strong>{accuracy === null ? "—" : `${accuracy}%`}</strong>
                      <span className="measure-history-label">Accuracy</span>
                    </div>
                    <div className="measure-history-metric">
                      <strong>{averageTime}</strong>
                      <span className="measure-history-label">avg time per question</span>
                    </div>
                    <div className="measure-history-times">
                      <span>{startTime} – {endTime}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <MainNavigation activeTab={activeTab} onNavigate={navigate} />
      </section>
    </main>
      </TabScreenTransition>
  );
}

export default App;
