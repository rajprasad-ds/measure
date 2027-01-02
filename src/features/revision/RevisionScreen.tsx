import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, animate, motion, useMotionValue, useMotionValueEvent, useScroll, useSpring, useTransform } from "motion/react";
import { database, type AttemptRecord, type SessionRecord } from "../../database";
import type {
  FactCard,
  FactCardInput,
  FactReviewRecord,
  QuestionCard,
  QuestionFactLink,
} from "../cards/types";
import { getChapter, getSubject } from "../../syllabus";
import { CAUSE_OPTIONS, getCauseLabel, type Cause } from "../../lib/causes";
import CardImage from "../images/CardImage";
import { getImageRecord, getLocalImageBlob } from "../images/imageRepository";
import { getDriveConnectionStatus } from "../images/driveImageStore";
import { downloadAndCacheImageBlob } from "../images/imageDownloadCoordinator";
import CardPicker from "../cards/CardPicker";
import FactCardCreator from "../cards/FactCardCreator";
import QuickFactCardCreator from "../cards/QuickFactCardCreator";
import MainNavigation, { type NavigationTab } from "../navigation/MainNavigation";
import type { ResolvedStudyInterval } from "../study-interval/studyInterval";
import {
  getFactRevisionPriority,
  getQuestionRevisionPriority,
} from "./priority";
import {
  createRevisionPlan,
  createPlannedRevisionSession,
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
  onNavigate: (tab: NavigationTab) => void;
  onConnectDrive: () => Promise<boolean>;
  onCreateFact: (input: FactCardInput) => Promise<FactCard>;
  onCreateLinkedFact: (input: FactCardInput, questionId: string) => Promise<FactCard>;
  onLinkFact: (questionId: string, factId: string) => Promise<void>;
  onImageUploadComplete: () => void;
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

/** Return a CSS modifier class (`""`, `" is-medium"`, or `" is-long"`) for adaptive prompt sizing. */
function getPromptLengthClass(
  text: string | undefined | null,
  mediumThreshold: number,
  longThreshold: number,
): string {
  const length = text?.trim().length ?? 0;
  if (length > longThreshold) return " is-long";
  if (length > mediumThreshold) return " is-medium";
  return "";
}

function formatQueueDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "date unavailable"
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function getDueLabel(dueAt: string, now: number): string {
  const remainingMs = Date.parse(dueAt) - now;
  if (!Number.isFinite(remainingMs)) return "Due date unavailable";
  if (remainingMs <= 0) {
    const overdueDays = Math.ceil(Math.abs(remainingMs) / 86_400_000);
    return overdueDays > 1 ? `Overdue ${overdueDays} days` : "Due today";
  }
  const days = Math.ceil(remainingMs / 86_400_000);
  return days === 1 ? "Due tomorrow" : `Due in ${days} days`;
}

function formatPlannedDuration(minutes: number): string {
  const totalSeconds = Math.max(1, Math.round(minutes * 60));
  if (totalSeconds < 60) return `${totalSeconds} sec`;
  const wholeMinutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0
    ? `${wholeMinutes} min`
    : `${wholeMinutes} min ${seconds} sec`;
}

function getCardLocation(card: Pick<QuestionCard | FactCard, "subjectId" | "chapterId">) {
  const subject = getSubject(card.subjectId);
  const chapter = getChapter(card.subjectId, card.chapterId);
  return `${subject?.name ?? card.subjectId} · ${chapter?.name ?? card.chapterId}`;
}

function getTopicNames(card: Pick<QuestionCard | FactCard, "subjectId" | "chapterId" | "topicIds">) {
  const topics = getChapter(card.subjectId, card.chapterId)?.topics ?? [];
  return card.topicIds.flatMap((id) => {
    const topic = topics.find((candidate) => candidate.id === id);
    return topic ? [topic.name] : [];
  });
}

function getFactReviewLabel(review: FactReviewRecord | undefined): string {
  if (!review) return "Not reviewed yet";
  const outcome = review.outcome === "recalled" ? "Recalled" : "Forgot";
  const rating = review.rating
    ? ` · ${review.rating[0].toUpperCase()}${review.rating.slice(1)}`
    : "";
  return `${outcome}${rating}`;
}

function RevisionCardThumbnail({
  layoutId,
  imageId,
  fallback,
  alt,
  className,
}: {
  layoutId: string;
  imageId?: string;
  fallback: string;
  alt: string;
  className: string;
}) {
  return (
    <motion.div
      layoutId={layoutId}
      className={className}
      transition={{ type: "spring", stiffness: 260, damping: 29 }}
    >
      {imageId ? (
        <CardImage imageId={imageId} alt={alt} />
      ) : (
        <span className="revision-card-placeholder">{fallback}</span>
      )}
    </motion.div>
  );
}

type SelectedRevisionCard =
  | { type: "question"; card: QuestionCard }
  | { type: "fact"; card: FactCard };

function QuestionQueueCard({
  card,
  attempts,
  questionReviews,
  index,
  isSelected,
  onOpen,
}: {
  card: QuestionCard;
  attempts: AttemptRecord[];
  questionReviews: QuestionReviewRecord[];
  index: number;
  isSelected: boolean;
  onOpen: () => void;
}) {
  const latestAttempt = attempts
    .filter((attempt) => attempt.questionId === card.id)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0];
  const latestReview = questionReviews
    .filter((review) => review.questionId === card.id)
    .sort((left, right) => right.reviewedAt.localeCompare(left.reviewedAt))[0];
  const topics = getTopicNames(card);

  return (
    <button
      type="button"
      className={`revision-queue-question${isSelected ? " is-selected" : ""}`}
      onClick={onOpen}
      aria-label={`Open question card: ${card.promptText || "Photo-based question"}`}
    >
      <RevisionCardThumbnail
        layoutId={`revision-card-media-question-${card.id}`}
        className="revision-queue-question-image"
        imageId={card.promptImageId}
        alt="Question preview"
        fallback="Q"
      />
      <span className="revision-queue-question-copy">
        <span className="revision-queue-question-meta">
          <span>{index === 0 ? "Review first" : `Next · ${index + 1}`}</span>
          <span>{card.difficulty ?? "Difficulty not set"}</span>
        </span>
        <strong className={getPromptLengthClass(card.promptText, 75, 130).trim() || undefined}>
          {card.promptText || "Photo-based question"}
        </strong>
        <span className="revision-queue-question-location">{getCardLocation(card)}</span>
        <span className="revision-queue-question-topics">
          {topics.slice(0, 2).join(" · ") || "No topics tagged"}
        </span>
        <small>
          {latestReview
            ? `Last review: ${latestReview.result.replace(/_/g, " ")} · ${formatQueueDate(latestReview.reviewedAt)}`
            : latestAttempt
            ? `${latestAttempt.result.replace(/_/g, " ")} · ${formatQueueDate(latestAttempt.createdAt)}`
            : card.timesSeen > 0
              ? `Practiced ${card.timesSeen} times`
              : "No practice history yet"}
        </small>
      </span>
    </button>
  );
}

function FactQueueCard({
  card,
  now,
  latestReview,
  isSelected,
  onOpen,
}: {
  card: FactCard;
  now: number;
  latestReview?: FactReviewRecord;
  isSelected: boolean;
  onOpen: () => void;
}) {
  const topics = getTopicNames(card);

  return (
    <article className="revision-queue-fact">
      <button
        type="button"
        className={`revision-fact-tile${isSelected ? " is-selected" : ""}`}
        aria-label={`Open ${card.kind} card: ${card.promptText || "Photo recall prompt"}`}
        onClick={onOpen}
      >
        <RevisionCardThumbnail
          layoutId={`revision-card-media-fact-${card.id}`}
          className="revision-fact-tile-image"
          imageId={card.promptImageId}
          alt="Fact recall prompt"
          fallback={card.kind}
        />
        <span className="revision-fact-tile-content">
          <span className={`revision-fact-tile-heading${getPromptLengthClass(card.promptText, 50, 100)}`}>
            <strong>{card.promptText || "Photo recall prompt"}</strong>
            <span>{card.kind}</span>
          </span>
          <span className="revision-fact-tile-location">{getCardLocation(card)}</span>
          <span className="revision-fact-tile-topics">
            {topics.slice(0, 2).join(" · ") || "No topics tagged"}
          </span>
          <span className="revision-fact-tile-review">
            <strong>{getFactReviewLabel(latestReview)}</strong>
            {latestReview && <time>{formatQueueDate(latestReview.reviewedAt)}</time>}
          </span>
          <span className="revision-fact-tile-due">{getDueLabel(card.dueAt, now)}</span>
        </span>
      </button>
    </article>
  );
}

function ExpandedRevisionCard({
  selection,
  attempts,
  questionReviews,
  factReviews,
  questions,
  facts,
  links,
  closeButtonRef,
  onConnectDrive,
  onClose,
}: {
  selection: SelectedRevisionCard;
  attempts: AttemptRecord[];
  questionReviews: QuestionReviewRecord[];
  factReviews: FactReviewRecord[];
  questions: QuestionCard[];
  facts: FactCard[];
  links: QuestionFactLink[];
  closeButtonRef: RefObject<HTMLButtonElement | null>;
  onConnectDrive: () => Promise<boolean>;
  onClose: () => void;
}) {
  const card = selection.card;
  const question = selection.type === "question" ? selection.card : undefined;
  const fact = selection.type === "fact" ? selection.card : undefined;
  const topics = getTopicNames(selection.card);
  const detailScrollRef = useRef<HTMLDivElement>(null);
  const carouselRef = useRef<HTMLDivElement>(null);
  const [activeSlide, setActiveSlide] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isSettling, setIsSettling] = useState(false);
  const [canPage, setCanPage] = useState(true);
  const dismissY = useMotionValue(0);
  const pointerGestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
    startPage: number;
    axis: "" | "horizontal" | "scroll" | "dismiss";
    lastY: number;
    lastTime: number;
    velocityY: number;
    canPage: boolean;
  } | null>(null);
  const snapRestoreCleanupRef = useRef<(() => void) | null>(null);
  const { scrollY } = useScroll({ container: detailScrollRef });
  useEffect(() => () => snapRestoreCleanupRef.current?.(), []);
  const expandedHeight = Math.min(360, Math.max(240, window.innerHeight * 0.42));
  const targetHeroHeight = useTransform(
    scrollY,
    [0, 180],
    [expandedHeight, expandedHeight * 0.5],
  );
  const heroHeight = useSpring(targetHeroHeight, {
    stiffness: 260,
    damping: 38,
    mass: 0.55,
  });
  useMotionValueEvent(scrollY, "change", (value) => {
    const shouldPage = value < 2;
    setCanPage((current) => current === shouldPage ? current : shouldPage);
  });
  const questionAttempts = question
    ? attempts
        .filter((attempt) => attempt.questionId === question.id)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    : [];
  const questionHistory = question
    ? questionReviews
        .filter((review) => review.questionId === question.id)
        .sort((left, right) => right.reviewedAt.localeCompare(left.reviewedAt))
    : [];
  const factHistory = fact
    ? factReviews
        .filter((review) => review.factId === fact.id)
        .sort((left, right) => right.reviewedAt.localeCompare(left.reviewedAt))
    : [];
  const relatedFactIds = question
    ? links
        .filter((link) => link.questionId === question.id && !link.deletedAt)
        .map((link) => link.factId)
    : [];
  const relatedFacts = facts.filter((candidate) => relatedFactIds.includes(candidate.id));
  const linkedQuestionIds = fact
    ? links
        .filter((link) => link.factId === fact.id && !link.deletedAt)
        .map((link) => link.questionId)
    : [];
  const relatedQuestions = questions.filter((candidate) => linkedQuestionIds.includes(candidate.id));
  const heading = question
    ? question.promptText || "Photo-based question"
    : fact?.promptText || "Photo recall prompt";
  const layoutId = `revision-card-media-${selection.type}-${card.id}`;
  type DetailSlide = {
    label: string;
    alt: string;
    imageId?: string;
    fallback: string;
    text?: string;
  };
  const questionSolutionImageIds = question
    ? question.solutionImageIds?.length
      ? question.solutionImageIds
      : question.solutionImageId
        ? [question.solutionImageId]
        : []
    : [];
  const questionSolutionSlides: DetailSlide[] = question
    ? questionSolutionImageIds.length > 0
      ? questionSolutionImageIds.map((imageId, index) => ({
          label: questionSolutionImageIds.length > 1 ? `Solution ${index + 1}` : "Solution",
          alt: questionSolutionImageIds.length > 1
            ? `Question solution ${index + 1}`
            : "Question solution",
          imageId,
          fallback: question.solutionText || "No solution saved",
        }))
      : [{
          label: "Solution",
          alt: "Question solution",
          fallback: question.solutionText || "No solution saved",
          text: question.solutionText,
        }]
    : [];
  const slides: DetailSlide[] = question
    ? [
        {
          label: "Question",
          alt: "Question prompt",
          imageId: question.promptImageId,
          fallback: "Question prompt",
        },
        ...questionSolutionSlides,
      ]
    : [
        {
          label: "Prompt",
          alt: "Fact card front",
          imageId: fact?.promptImageId,
          fallback: "Fact prompt",
        },
        {
          label: "Answer",
          alt: "Fact card back",
          imageId: fact?.contentImageId,
          fallback: fact?.contentText || "No answer saved",
          text: fact?.contentText,
        },
      ];
  const questionRecallRate = questionHistory.length
    ? Math.round(
        (questionHistory.filter((review) =>
          review.result === "right" || review.result === "right_slow",
        ).length /
          questionHistory.length) *
          100,
      )
    : null;
  const factRecallRate = factHistory.length
    ? Math.round(
        (factHistory.filter((review) => review.outcome === "recalled").length /
          factHistory.length) *
          100,
      )
    : null;
  const recentQuestionHistory = questionHistory.slice(0, 8).reverse();
  const recentFactHistory = factHistory.slice(0, 8).reverse();

  function handleCarouselScroll() {
    const track = carouselRef.current;
    if (!track) return;
    const nextSlide = Math.round(track.scrollLeft / Math.max(track.clientWidth, 1));
    setActiveSlide((current) => current === nextSlide ? current : nextSlide);
  }

  function showSlide(index: number) {
    const track = carouselRef.current;
    if (!track || !canPage || (detailScrollRef.current?.scrollTop ?? 0) >= 2) return;
    settleTrackToPage(index);
  }

  function settleTrackToPage(index: number) {
    const track = carouselRef.current;
    if (!track) return;
    snapRestoreCleanupRef.current?.();
    const targetPage = Math.min(slides.length - 1, Math.max(0, index));
    const targetLeft = targetPage * track.clientWidth;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    track.style.scrollSnapType = "none";
    if (reducedMotion) {
      track.scrollLeft = targetLeft;
      track.style.scrollSnapType = "";
      setIsDragging(false);
      setIsSettling(false);
      return;
    }

    let timerId = 0;
    const restoreScrollSnap = () => {
      if (timerId) window.clearTimeout(timerId);
      track.removeEventListener("scrollend", restoreScrollSnap);
      track.style.scrollSnapType = "";
      setIsDragging(false);
      setIsSettling(false);
      if (snapRestoreCleanupRef.current === restoreScrollSnap) {
        snapRestoreCleanupRef.current = null;
      }
    };
    snapRestoreCleanupRef.current = restoreScrollSnap;
    track.addEventListener("scrollend", restoreScrollSnap, { once: true });
    setIsDragging(false);
    setIsSettling(true);
    track.scrollTo({ left: targetLeft, behavior: "smooth" });
    timerId = window.setTimeout(restoreScrollSnap, 700);
  }

  function handleCarouselPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest("button")) return;
    const track = carouselRef.current;
    const scrollArea = detailScrollRef.current;
    if (!track || !scrollArea) return;
    const startScrollTop = scrollArea.scrollTop;
    pointerGestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: track.scrollLeft,
      startScrollTop,
      startPage: Math.round(track.scrollLeft / Math.max(track.clientWidth, 1)),
      axis: "",
      lastY: event.clientY,
      lastTime: event.timeStamp,
      velocityY: 0,
      canPage: startScrollTop < 2,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function handleCarouselPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = pointerGestureRef.current;
    const track = carouselRef.current;
    const scrollArea = detailScrollRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId || !track || !scrollArea) return;
    const deltaX = event.clientX - gesture.startX;
    const deltaY = event.clientY - gesture.startY;
    const axisWasPending = !gesture.axis;
    if (axisWasPending) {
      if (Math.hypot(deltaX, deltaY) < 8) return;
      gesture.axis = Math.abs(deltaX) > Math.abs(deltaY)
        ? "horizontal"
        : deltaY > 0 && gesture.startScrollTop < 2
          ? "dismiss"
          : "scroll";
    }
    const elapsedSeconds = Math.max((event.timeStamp - gesture.lastTime) / 1000, 0.001);
    gesture.velocityY = (event.clientY - gesture.lastY) / elapsedSeconds;
    gesture.lastY = event.clientY;
    gesture.lastTime = event.timeStamp;

    if (gesture.axis === "horizontal") {
      if (!gesture.canPage) return;
      event.preventDefault();
      track.style.scrollSnapType = "none";
      track.scrollLeft = gesture.startScrollLeft - deltaX;
      if (axisWasPending) setIsDragging(true);
    } else if (gesture.axis === "scroll") {
      event.preventDefault();
      scrollArea.scrollTop = Math.max(0, gesture.startScrollTop - deltaY);
    } else {
      event.preventDefault();
      dismissY.set(Math.max(0, deltaY));
    }
  }

  function finishCarouselPointer(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = pointerGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    pointerGestureRef.current = null;
    setIsDragging(false);
    if (gesture.axis === "horizontal" && gesture.canPage) {
      const deltaX = event.clientX - gesture.startX;
      const targetPage = Math.abs(deltaX) > 50
        ? gesture.startPage + (deltaX < 0 ? 1 : -1)
        : gesture.startPage;
      settleTrackToPage(targetPage);
    } else if (gesture.axis === "dismiss") {
      const deltaY = event.clientY - gesture.startY;
      if (deltaY > 100 || gesture.velocityY > 700) {
        onClose();
      } else {
        animate(dismissY, 0, { type: "spring", stiffness: 300, damping: 32 });
      }
    } else {
      setIsDragging(false);
    }
  }

  return (
    <motion.div
      className="revision-detail-backdrop"
      role="presentation"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onClick={onClose}
    >
      <motion.section
        className="revision-detail-screen"
        style={{ y: dismissY }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="revision-detail-title"
        onClick={(event) => event.stopPropagation()}
      >
        <motion.div
          layoutId={layoutId}
          className="revision-detail-hero"
          style={{ height: heroHeight }}
          transition={{ type: "spring", stiffness: 260, damping: 29 }}
          onPointerDown={handleCarouselPointerDown}
          onPointerMove={handleCarouselPointerMove}
          onPointerUp={finishCarouselPointer}
          onPointerCancel={finishCarouselPointer}
        >
          <div className="revision-detail-topbar">
            <span>
              {selection.type === "question"
                ? "Question card"
                : `${fact?.kind?.replace(/^\w/, (letter) => letter.toUpperCase()) ?? "Fact"} card`}
            </span>
            <button
              ref={closeButtonRef}
              className="revision-detail-close"
              type="button"
              aria-label="Close card details"
              onClick={onClose}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="m5 5 10 10M15 5 5 15" />
              </svg>
            </button>
          </div>
          <div
            ref={carouselRef}
            className={[
              "revision-detail-track",
              canPage ? "is-pageable" : "",
              isDragging ? "is-dragging" : "",
              isSettling ? "is-settling" : "",
            ].filter(Boolean).join(" ")}
            role="region"
            aria-label={question ? "Question and solution images" : "Fact card front and back"}
            tabIndex={0}
            onScroll={handleCarouselScroll}
            onKeyDown={(event) => {
              if (!canPage) return;
              if (event.key === "ArrowLeft") showSlide(Math.max(0, activeSlide - 1));
              if (event.key === "ArrowRight") showSlide(Math.min(slides.length - 1, activeSlide + 1));
            }}
          >
            {slides.map((slide) => (
              <div className="revision-detail-slide" key={slide.label}>
                <span className="revision-detail-slide-label">{slide.label}</span>
                {slide.imageId ? (
                  <CardImage
                    imageId={slide.imageId}
                    alt={slide.alt}
                    onConnectDrive={onConnectDrive}
                    zoomable
                  />
                ) : (
                  <div className={`revision-detail-slide-copy${getPromptLengthClass(slide.text || slide.fallback, 60, 120)}`}>
                    <p>{slide.text || slide.fallback}</p>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="revision-detail-pagination" role="group" aria-label="Choose card side">
            {slides.map((slide, index) => (
              <button
                type="button"
                key={slide.label}
                aria-label={`Show ${slide.label.toLowerCase()} side`}
                aria-current={activeSlide === index}
                disabled={!canPage}
                onClick={() => showSlide(index)}
              />
            ))}
          </div>
        </motion.div>
        <div className="revision-detail-scroll" ref={detailScrollRef}>
        <motion.div
          className="revision-detail-content"
          style={{ paddingTop: expandedHeight + 22 }}
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8 }}
          transition={{ duration: 0.24, delay: 0.12 }}
        >
          {heading.trim().length > 110 && (
            <p className="revision-detail-prompt-eyebrow">
              {question ? "Question prompt" : "Fact prompt"}
            </p>
          )}
          <h2
            id="revision-detail-title"
            className={getPromptLengthClass(heading, 45, 110).trim() || undefined}
          >
            {heading}
          </h2>
          <p className="revision-detail-location">{getCardLocation(card)}</p>
          <div className="revision-detail-topics">
            {topics.length > 0
              ? topics.map((topic) => <span key={topic}>{topic}</span>)
              : <span>No topics tagged</span>}
          </div>

          {question && (
            <>
              <div className="revision-detail-stats">
                <div>
                  <strong>{questionRecallRate === null ? "—" : `${questionRecallRate}%`}</strong>
                  <span>Recall rate</span>
                </div>
                <div><strong>{questionHistory.length || questionAttempts.length || question.timesSeen}</strong><span>Reviews</span></div>
                <div><strong>{questionHistory[0] ? formatQueueDate(questionHistory[0].reviewedAt) : "—"}</strong><span>Last revised</span></div>
              </div>
              {recentQuestionHistory.length > 0 && (
                <div className="revision-detail-history-bars" role="img" aria-label="Recent question review outcomes, oldest to newest">
                  {recentQuestionHistory.map((review) => (
                    <i
                      className={
                        review.result === "right"
                          ? "is-recalled"
                          : review.result === "right_slow"
                            ? "is-partial"
                            : "is-forgotten"
                      }
                      key={review.id}
                    />
                  ))}
                </div>
              )}
              {question.solutionText && (
                <details className="revision-detail-accordion">
                  <summary>Answer text</summary>
                  <p>{question.solutionText}</p>
                </details>
              )}
              <section className="revision-detail-section">
                <p className="eyebrow">Question details</p>
                <dl className="revision-detail-definition-list">
                  <dt>Subject</dt><dd>{getSubject(question.subjectId)?.name ?? question.subjectId}</dd>
                  <dt>Chapter</dt><dd>{getChapter(question.subjectId, question.chapterId)?.name ?? question.chapterId}</dd>
                  <dt>Topic</dt><dd>{topics.join(", ") || "No topics tagged"}</dd>
                  <dt>Difficulty</dt><dd>{question.difficulty ?? "Not set"}</dd>
                  <dt>Added</dt><dd>{formatQueueDate(question.createdAt)}</dd>
                  {question.createdFromAttemptId && <><dt>Source</dt><dd>Practice feedback</dd></>}
                </dl>
              </section>
              {(question.smarterApproachText || question.smarterApproachImageId) && (
                <section className="revision-detail-section">
                  <p className="eyebrow">Smarter approach</p>
                  {question.smarterApproachText && <p>{question.smarterApproachText}</p>}
                  {question.smarterApproachImageId && (
                    <CardImage
                      imageId={question.smarterApproachImageId}
                      alt="Smarter approach"
                      onConnectDrive={onConnectDrive}
                      zoomable
                    />
                  )}
                </section>
              )}
              {question.keyInsight && (
                <section className="revision-detail-section">
                  <p className="eyebrow">Key insight</p>
                  <p>{question.keyInsight}</p>
                </section>
              )}
              {questionHistory.length > 0 && (
                <section className="revision-detail-section">
                  <p className="eyebrow">Revision history</p>
                  {questionHistory.slice(0, 5).map((review) => (
                    <p className="revision-detail-history-row" key={review.id}>
                      <strong>{review.result.replace(/_/g, " ").replace(/^\w/, (letter) => letter.toUpperCase())}{review.cause ? ` · ${getCauseLabel(review.cause)}` : ""}</strong>
                      <time>
                        {formatQueueDate(review.reviewedAt)}
                        {review.timeMs !== null ? ` · ${formatTime(review.timeMs / 1000)}` : ""}
                      </time>
                    </p>
                  ))}
                </section>
              )}
              {relatedFacts.length > 0 && (
                <section className="revision-detail-section">
                  <p className="eyebrow">Linked fact cards</p>
                  {relatedFacts.map((relatedFact) => (
                    <details className="revision-detail-accordion" key={relatedFact.id}>
                      <summary>{relatedFact.promptText || "Photo fact card"}</summary>
                      {relatedFact.contentText && <p>{relatedFact.contentText}</p>}
                      {relatedFact.contentImageId && (
                        <CardImage
                          imageId={relatedFact.contentImageId}
                          alt="Linked fact answer"
                          onConnectDrive={onConnectDrive}
                          zoomable
                        />
                      )}
                    </details>
                  ))}
                </section>
              )}
            </>
          )}

          {fact && (
            <>
              <div className="revision-detail-stats">
                <div>
                  <strong>{factRecallRate === null ? "—" : `${factRecallRate}%`}</strong>
                  <span>Recall rate</span>
                </div>
                <div><strong>{factHistory.length || fact.reps}</strong><span>Reviews</span></div>
                <div className="revision-detail-due-stat" aria-label={`Due on ${formatQueueDate(fact.dueAt)}`}>
                  <span>Due on</span>
                  <strong>{Number.isNaN(Date.parse(fact.dueAt)) ? "—" : new Date(fact.dueAt).getDate()}</strong>
                  <small>{Number.isNaN(Date.parse(fact.dueAt)) ? "Date unavailable" : new Date(fact.dueAt).toLocaleDateString(undefined, { month: "short", year: "numeric" })}</small>
                </div>
              </div>
              {recentFactHistory.length > 0 && (
                <div className="revision-detail-history-bars" role="img" aria-label="Recent fact recall outcomes, oldest to newest">
                  {recentFactHistory.map((review) => (
                    <i
                      className={review.outcome === "recalled" ? "is-recalled" : "is-forgotten"}
                      key={review.id}
                    />
                  ))}
                </div>
              )}
              {fact.contentText && (
                <section className="revision-detail-section">
                  <p className="eyebrow">Answer</p>
                  <p>{fact.contentText}</p>
                </section>
              )}
              {fact.wrongBelief && (
                <section className="revision-detail-section">
                  <p className="eyebrow">Common trap</p>
                  <p>{fact.wrongBelief}</p>
                </section>
              )}
              {relatedQuestions.length > 0 && (
                <section className="revision-detail-section">
                  <p className="eyebrow">Linked questions</p>
                  {relatedQuestions.map((relatedQuestion) => (
                    <details className="revision-detail-accordion" key={relatedQuestion.id}>
                      <summary>{relatedQuestion.promptText || "Photo-based question"}</summary>
                      {relatedQuestion.solutionText && <p>{relatedQuestion.solutionText}</p>}
                      {relatedQuestion.solutionImageId && (
                        <CardImage
                          imageId={relatedQuestion.solutionImageId}
                          alt="Linked question solution"
                          onConnectDrive={onConnectDrive}
                          zoomable
                        />
                      )}
                    </details>
                  ))}
                </section>
              )}
              {factHistory.length > 0 && (
                <section className="revision-detail-section">
                  <p className="eyebrow">Recall history</p>
                  {factHistory.slice(0, 5).map((review) => (
                    <p className="revision-detail-history-row" key={review.id}>
                      <strong>{getFactReviewLabel(review)}</strong>
                      <time>{formatQueueDate(review.reviewedAt)}</time>
                    </p>
                  ))}
                </section>
              )}
            </>
          )}
        </motion.div>
        </div>
      </motion.section>
    </motion.div>
  );
}


function RevisionLinkedFactOption({
  card,
  selected,
  onToggle,
  onConnectDrive,
  latestReview,
}: {
  card: FactCard;
  selected: boolean;
  onToggle: () => void;
  onConnectDrive: () => Promise<boolean>;
  latestReview?: FactReviewRecord;
}) {
  const [expanded, setExpanded] = useState(false);
  const topics = getTopicNames(card);
  return (
    <article className={`revision-linked-fact${selected ? " is-selected" : ""}`}>
      <div className="revision-linked-fact-row">
        <div className="revision-linked-fact-thumb">
          {card.promptImageId ? <CardImage imageId={card.promptImageId} alt="Fact card prompt" onConnectDrive={onConnectDrive} /> : <span className="revision-linked-fact-placeholder">{card.kind.slice(0, 1).toUpperCase()}</span>}
        </div>
        <div className="revision-linked-fact-copy">
          <strong>{card.promptText || `${card.kind} card`}</strong>
          <span>{getCardLocation(card)}</span>
          <small>{topics.slice(0, 2).join(" · ") || "No topics tagged"}</small>
          <small>{getFactReviewLabel(latestReview)} · {latestReview ? formatQueueDate(latestReview.reviewedAt) : "No review yet"}</small>
        </div>
        <button type="button" className="revision-linked-fact-select" aria-pressed={selected} onClick={onToggle}>
          {selected ? "Selected" : "Select"}
        </button>
      </div>
      <button type="button" className="revision-linked-fact-expand" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
        {expanded ? "Hide card content" : "Preview card"}<span aria-hidden="true">{expanded ? "−" : "+"}</span>
      </button>
      {expanded && (
        <div className="revision-linked-fact-content">
          {card.contentText && <p>{card.contentText}</p>}
          {card.contentImageId && <CardImage imageId={card.contentImageId} alt="Fact card answer" onConnectDrive={onConnectDrive} />}
          {!card.contentText && !card.contentImageId && <p>This card has no saved answer content.</p>}
        </div>
      )}
    </article>
  );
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
    onConnectDrive,
    onCreateFact,
    onCreateLinkedFact,
    onLinkFact,
    onImageUploadComplete,
    onCommitted,
  } = props;
  const [plans, setPlans] = useState<RevisionPlanRecord[]>([]);
  const [showRevisionHistory, setShowRevisionHistory] = useState(false);
  const [active, setActive] = useState<ActiveRevisionSnapshot | null>(null);
  const [selectedCard, setSelectedCard] = useState<SelectedRevisionCard | null>(null);
  const [requestedMinutes, setRequestedMinutes] = useState(30);
  const [showFactCreator, setShowFactCreator] = useState(false);
  const [showQuickFactCreator, setShowQuickFactCreator] = useState(false);
  const [showFactSearch, setShowFactSearch] = useState(false);
  const [solutionRevealed, setSolutionRevealed] = useState(false);
  const [feedbackIndex, setFeedbackIndex] = useState(0);
  const [feedbackStep, setFeedbackStep] = useState<"solution" | "result" | "cause" | "facts" | "done">("solution");
  const [feedbackDirection, setFeedbackDirection] = useState<"forward" | "back">("forward");
  const [now, setNow] = useState(Date.now());
  const [isLoading, setIsLoading] = useState(true);
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeRef = useRef<ActiveRevisionSnapshot | null>(null);
  const detailCloseButtonRef = useRef<HTMLButtonElement>(null);
  activeRef.current = active;

  useEffect(() => {
    if (!selectedCard) return;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusFrame = window.requestAnimationFrame(() =>
      detailCloseButtonRef.current?.focus({ preventScroll: true }),
    );
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectedCard(null);
      } else if (event.key === "Tab") {
        const dialog = document.querySelector<HTMLElement>(".revision-detail-screen");
        const focusable = dialog
          ? Array.from(
              dialog.querySelectorAll<HTMLElement>(
                'button:not(:disabled), summary, a[href], [tabindex]:not([tabindex="-1"])',
              ),
            )
          : [];
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!first || !last) {
          event.preventDefault();
          detailCloseButtonRef.current?.focus();
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        } else if (!dialog?.contains(document.activeElement)) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [selectedCard]);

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

  const pendingPlans = plans
    .map((plan) => ({
      ...plan,
      sessions: plan.sessions.filter((session) => session.status !== "completed"),
    }))
    .filter((plan) => plan.sessions.length > 0);
  const completedPlans = plans
    .map((plan) => ({
      ...plan,
      sessions: plan.sessions.filter((session) => session.status === "completed"),
    }))
    .filter((plan) => plan.sessions.length > 0);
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

  async function preparePlannedSessionImages(plan: RevisionPlanRecord, sessionId: string) {
    const planned = plan.sessions.find((item) => item.id === sessionId && item.status !== "completed");
    if (!planned) throw new Error("That planned revision session is no longer available.");

    const questionCards = planned.questionIds
      .map((id) => questions.find((card) => card.id === id))
      .filter((card): card is QuestionCard => Boolean(card));
    const plannedFactCards = planned.factIds
      .map((id) => facts.find((card) => card.id === id))
      .filter((card): card is FactCard => Boolean(card));
    const linkedFactIds = Array.from(new Set(
      links
        .filter((link) => planned.questionIds.includes(link.questionId) && !link.deletedAt)
        .map((link) => link.factId),
    ));
    const linkedFactCards = linkedFactIds
      .map((id) => facts.find((card) => card.id === id))
      .filter((card): card is FactCard => Boolean(card));
    const factCardsForSession = Array.from(new Map(
      [...plannedFactCards, ...linkedFactCards].map((card) => [card.id, card]),
    ).values());

    if (
      questionCards.length !== planned.questionIds.length ||
      plannedFactCards.length !== planned.factIds.length ||
      linkedFactCards.length !== linkedFactIds.length
    ) {
      throw new Error("Some cards in this planned revision session are not available on this device. Sync your cards before starting.");
    }

    // Include every image that can appear during solving or its feedback:
    // prompts, solutions, smarter approaches, queued facts, and linked facts.
    const imageIds = Array.from(new Set([
      ...questionCards.flatMap((card) => [
        card.promptImageId,
        card.solutionImageId,
        card.smarterApproachImageId,
        ...(card.solutionImageIds ?? []),
      ]),
      ...factCardsForSession.flatMap((card) => [card.promptImageId, card.contentImageId]),
    ].filter((id): id is string => Boolean(id))));

    const imageStates = await Promise.all(imageIds.map(async (id) => {
      const record = await getImageRecord(id);
      if (!record || record.ownerUserId !== userId) {
        throw new Error("A required revision image is missing or belongs to another Measure account.");
      }
      const localBlob = await getLocalImageBlob(id, userId);
      if (localBlob) return { id, ready: true as const };
      if (!record.remoteId) {
        throw new Error("A required revision image has no local copy or Google Drive backup. The session has not started.");
      }
      return { id, ready: false as const, remoteId: record.remoteId };
    }));
    const missingRemote = imageStates.filter(
      (item): item is { id: string; ready: false; remoteId: string } => !item.ready,
    );

    if (missingRemote.length === 0) return true;
    const status = await getDriveConnectionStatus(userId);
    if (!status.connected) {
      setError("This revision session has images that need Google Drive. Connect Drive first; your planned session is saved.");
      await onConnectDrive();
      return false;
    }

    let nextIndex = 0;
    const worker = async () => {
      while (nextIndex < missingRemote.length) {
        const item = missingRemote[nextIndex++];
        await downloadAndCacheImageBlob(item.id, item.remoteId, userId);
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, missingRemote.length) }, () => worker()));
    const stillMissing = await Promise.all(imageIds.map(async (id) => !(await getLocalImageBlob(id, userId))));
    if (stillMissing.some(Boolean)) {
      throw new Error("Some revision images are still unavailable. Retry preparation; the planned session is saved.");
    }
    return true;
  }

  async function beginSession(plan: RevisionPlanRecord, sessionId: string) {
    setIsWorking(true);
    setError(null);
    try {
      // Persist the session identity before touching Drive. If authorization or
      // a download fails, the created session remains available for retry.
      const createdPlan = await createPlannedRevisionSession(userId, plan.id, sessionId);
      setPlans((current) => current.map((item) => item.id === createdPlan.id ? createdPlan : item));
      const createdSession = createdPlan.sessions.find((item) => item.id === sessionId);
      if (!createdSession?.createdSessionId) throw new Error("Could not create the revision session.");

      const ready = await preparePlannedSessionImages(createdPlan, sessionId);
      if (ready === false) return;
      const snapshot = await startPlannedRevisionSession(
        userId,
        createdPlan.id,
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
      const segmentEnd = Math.min(Date.now(), current.endsAt);
      const activitySegments = [
        ...(current.activitySegments ?? []),
        ...(current.activeSegmentStartedAt == null
          ? []
          : [{ startedAt: current.activeSegmentStartedAt, endedAt: segmentEnd }]),
      ].filter((segment) => segment.endedAt > segment.startedAt);
      return {
        ...current,
        phase: "feedback",
        endedEarly,
        questionStartedAt: null,
        timeByQuestionId,
        activitySegments,
        activeSegmentStartedAt: null,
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
      const causeByQuestionId = { ...(current.causeByQuestionId ?? {}) };
      if (result === "right" || result === "right_slow") {
        forgottenFactIdsByQuestionId[questionId] = [];
        delete causeByQuestionId[questionId];
      }
      return { ...current, feedbackByQuestionId, forgottenFactIdsByQuestionId, causeByQuestionId };
    });
    setActive(updated);
  }

  async function chooseQuestionCause(questionId: string, cause: Cause) {
    const updated = await updateActiveRevision(userId, (current) => {
      if (current.kind !== "question_revision") return current;
      const causeByQuestionId = {
        ...(current.causeByQuestionId ?? {}),
        [questionId]: cause,
      };
      const forgottenFactIdsByQuestionId = {
        ...current.forgottenFactIdsByQuestionId,
        ...(cause === "missing_fact" ? {} : { [questionId]: [] }),
      };
      return { ...current, causeByQuestionId, forgottenFactIdsByQuestionId };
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

  async function finishQuestionFeedback() {
    if (!active || active.kind !== "question_revision") return;
    setIsWorking(true);
    setError(null);
    try {
      await submitQuestionRevisionFeedback(userId, {
        endedEarly: active.endedEarly,
        feedbackByQuestionId: active.feedbackByQuestionId,
        forgottenFactIdsByQuestionId: active.forgottenFactIdsByQuestionId,
        causeByQuestionId: active.causeByQuestionId,
        newFactDraftsByQuestionId: active.newFactDraftsByQuestionId,
      });
      setActive(null);
      await onCommitted();
      await refresh();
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

  const feedbackQuestionId = timedQuestionIds[feedbackIndex];
  const feedbackQuestion = feedbackQuestionId ? questionById.get(feedbackQuestionId) : undefined;
  const feedbackTimeMs = feedbackQuestionId && active?.kind === "question_revision"
    ? active.timeByQuestionId[feedbackQuestionId] ?? 0 : 0;
  const feedbackResult = feedbackQuestionId && active?.kind === "question_revision"
    ? active.feedbackByQuestionId[feedbackQuestionId] : undefined;
  const feedbackCause = feedbackQuestionId && active?.kind === "question_revision"
    ? active.causeByQuestionId?.[feedbackQuestionId] : undefined;
  const feedbackForgotten = feedbackQuestionId && active?.kind === "question_revision"
    ? active.forgottenFactIdsByQuestionId[feedbackQuestionId] ?? [] : [];
  const feedbackFacts = feedbackQuestionId
    ? links.filter((link) => link.questionId === feedbackQuestionId && !link.deletedAt)
        .map((link) => factById.get(link.factId))
        .filter((fact): fact is FactCard => Boolean(fact && !fact.deletedAt))
    : [];

  useEffect(() => {
    if (active?.kind === "question_revision" && active.phase === "feedback") {
      setFeedbackIndex(0);
      setFeedbackStep("solution");
      setFeedbackDirection("forward");
      setSolutionRevealed(false);
    }
  }, [active?.kind, active?.kind === "question_revision" ? active.phase : null]);

  function moveFeedbackStep(
    next: "solution" | "result" | "cause" | "facts" | "done",
    direction: "forward" | "back" = "forward",
  ) {
    setFeedbackDirection(direction);
    setFeedbackStep(next);
  }

  const isFactRevealed =
    active?.kind === "fact_revision" &&
    Boolean(currentFactId && active.revealedFactIds.includes(currentFactId));

  return (
    <main className="cards-shell revision-shell">
      <header className="cards-header app-page-heading">
        <div>
          <h1>Revision</h1>
        </div>
      </header>

      {!isLoading && !active && (
        <button
          className="revision-add-fact-fab"
          type="button"
          aria-haspopup="dialog"
          onClick={() => setShowQuickFactCreator(true)}
        >
          <span aria-hidden="true">+</span>
          Add fact card
        </button>
      )}

      {error && <p className="database-error" role="alert">{error}</p>}

      {isLoading ? (
        <section className="revision-panel"><p>Loading your revision workspace…</p></section>
      ) : active?.kind === "question_revision" ? (
        <section className={`revision-panel${active.phase === "solving" ? " revision-panel-solving" : ""}`} aria-live="polite">
          <div className="revision-session-heading">
            <div>
              <p className="eyebrow">Question revision</p>
              <h2>{active.phase === "solving" ? "Solve first. Review after." : "End feedback"}</h2>
              {activePlannedSession && (
                <p className="revision-note">
                  {formatPlannedDuration(activePlannedSession.plannedDurationMinutes)} session
                </p>
              )}
            </div>
            <div className={`revision-countdown ${remainingSeconds < 60 ? "is-low" : ""}`}>
              {active.phase === "solving" ? (
                <><small>SESSION LEFT</small><strong>{formatTime(remainingSeconds)}</strong></>
              ) : "Feedback"}
            </div>
          </div>
          {active.phase === "solving" ? (
            <>
              <div className="revision-solving-meta">
                <span>QUESTION {active.currentQuestionIndex + 1} / {active.questionIds.length}</span>
                <span className="revision-question-time">
                  <small>QUESTION TIME</small>
                  <strong>{formatTime(
                    (active.timeByQuestionId[currentQuestionId ?? ""] ?? 0) / 1000 +
                      (active.questionStartedAt === null ? 0 : (now - active.questionStartedAt) / 1000),
                  )}</strong>
                </span>
              </div>
              <article className="revision-card revision-session-question">
                {currentQuestion?.promptText && <p>{currentQuestion.promptText}</p>}
                <div className="revision-session-image-viewport">
                  <CardImage imageId={currentQuestion?.promptImageId} alt="Question prompt" onConnectDrive={onConnectDrive} zoomable />
                </div>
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
            </>
          ) : (
            <>
              {timedQuestionIds.length === 0 ? (
                <div className="revision-feedback-empty">
                  <h3>No attempted questions</h3>
                  <p>There is no question feedback to record for this session.</p>
                  <button type="button" className="start-button" disabled={isWorking} onClick={() => void finishQuestionFeedback()}>
                    Finish session
                  </button>
                </div>
              ) : feedbackQuestionId && feedbackQuestion ? (
                <div className="revision-feedback-flow">
                  <div className="revision-feedback-progress">
                    <span>Question {feedbackIndex + 1} of {timedQuestionIds.length}</span>
                    <span>{formatTime(feedbackTimeMs / 1000)} spent</span>
                    <div className="revision-feedback-progress-track">
                      <span style={{ width: `${((feedbackIndex + 1) / timedQuestionIds.length) * 100}%` }} />
                    </div>
                  </div>
                  <article className="revision-feedback-question">
                    <div className="revision-feedback-question-heading">
                      <span>QUESTION</span><strong>{getCardLocation(feedbackQuestion)}</strong>
                    </div>
                    <p>{getCardText(feedbackQuestion)}</p>
                  </article>
                  <div className="feedback-step-panel" key={feedbackStep} data-direction={feedbackDirection}>
                  {feedbackStep === "solution" && (
                    <section className="revision-feedback-step" aria-live="polite">
                      <div className="revision-feedback-step-heading"><span>STEP 1</span><h3>Review the solution</h3></div>
                      <p className="revision-feedback-guidance">Take a moment to compare your approach with the solution.</p>
                      <div className="revision-solution-flip">
                        <div className={`revision-solution-flip-inner${solutionRevealed ? " is-revealed" : ""}`}>
                          <div className="revision-solution-flip-face revision-solution-flip-front">
                            {feedbackQuestion.promptImageId && <CardImage imageId={feedbackQuestion.promptImageId} alt="Question prompt" onConnectDrive={onConnectDrive} zoomable />}
                            <div className="revision-solution-hidden-mark">?</div>
                            <strong>Tap reveal to see the solution</strong>
                          </div>
                          <div className="revision-solution-flip-face revision-solution-flip-back">
                            {feedbackQuestion.solutionText && <p>{feedbackQuestion.solutionText}</p>}
                            {(feedbackQuestion.solutionImageIds ?? (feedbackQuestion.solutionImageId ? [feedbackQuestion.solutionImageId] : [])).map((imageId) => (
                              <CardImage key={imageId} imageId={imageId} alt="Question solution" onConnectDrive={onConnectDrive} zoomable />
                            ))}
                            {feedbackQuestion.keyInsight && <p><strong>Key insight:</strong> {feedbackQuestion.keyInsight}</p>}
                            {!feedbackQuestion.solutionText && !(feedbackQuestion.solutionImageIds?.length || feedbackQuestion.solutionImageId) && <p>No solution has been added to this question card yet.</p>}
                          </div>
                        </div>
                      </div>
                      <div className="revision-feedback-actions">
                        {!solutionRevealed ? (
                          <button type="button" className="start-button" onClick={() => setSolutionRevealed(true)}>Reveal solution</button>
                        ) : (
                          <button type="button" className="start-button" onClick={() => moveFeedbackStep("result")}>Continue to outcome</button>
                        )}
                      </div>
                    </section>
                  )}
                  {feedbackStep === "result" && (
                    <section className="revision-feedback-step" aria-live="polite">
                      <div className="revision-feedback-step-heading"><span>STEP 2</span><h3>How did you do?</h3></div>
                      <div className="revision-rating-grid" aria-label="Question outcome">
                        {QUESTION_RESULTS.map((option) => (
                          <button key={option.value} type="button" className={feedbackResult === option.value ? "selected" : ""} aria-pressed={feedbackResult === option.value}
                            onClick={() => void updateQuestionFeedback(feedbackQuestionId, option.value).then(() => moveFeedbackStep(option.value === "wrong" || option.value === "couldnt_solve" ? "cause" : "done")).catch(reportError)}>
                            {option.label}
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                  {feedbackStep === "cause" && (
                    <section className="revision-feedback-step" aria-live="polite">
                      <div className="revision-feedback-step-heading"><span>STEP 3</span><h3>{feedbackResult === "couldnt_solve" ? "Why couldn’t you solve it?" : "Why did it go wrong?"}</h3></div>
                      <div className="revision-cause-options">
                        {CAUSE_OPTIONS.map((option) => (
                          <button
                            key={option.value}
                            type="button"
                            className={feedbackCause === option.value ? "selected" : ""}
                            aria-pressed={feedbackCause === option.value}
                            onClick={() => void chooseQuestionCause(feedbackQuestionId, option.value)
                              .then(() => moveFeedbackStep(option.value === "missing_fact" ? "facts" : "done"))
                              .catch(reportError)}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                  {feedbackStep === "facts" && (
                    <section className="revision-feedback-step" aria-live="polite">
                      <div className="revision-feedback-step-heading"><span>STEP 4</span><h3>Which fact did you miss?</h3></div>
                      <p className="revision-feedback-guidance">Select the linked fact cards you had forgotten. Open a card to inspect its prompt and answer.</p>
                      {feedbackFacts.length > 0 ? (
                        <div className="revision-linked-facts">
                          {feedbackFacts.map((fact) => (
                            <RevisionLinkedFactOption key={fact.id} card={fact} selected={feedbackForgotten.includes(fact.id)}
                              onConnectDrive={onConnectDrive}
                              latestReview={factReviews
                                .filter((review) => review.factId === fact.id)
                                .sort((left, right) => right.reviewedAt.localeCompare(left.reviewedAt))[0]}
                              onToggle={() => void toggleForgottenFact(feedbackQuestionId, fact.id).catch(reportError)} />
                          ))}
                        </div>
                      ) : (
                        <div className="revision-feedback-no-facts"><strong>No fact cards are linked to this question yet.</strong><p>You can still finish this review.</p></div>
                      )}
                      <button
                        type="button"
                        className="account-text-button"
                        onClick={() => setShowFactSearch((visible) => !visible)}
                      >
                        {showFactSearch ? "Hide card search" : "Search all fact cards in this chapter"}
                      </button>
                      {showFactSearch && (
                        <div className="revision-fact-search">
                          <CardPicker
                            label="Find an existing fact card"
                            placeholder="Search by fact, formula, or topic"
                            options={facts
                              .filter((fact) =>
                                !fact.deletedAt &&
                                fact.subjectId === feedbackQuestion.subjectId &&
                                fact.chapterId === feedbackQuestion.chapterId &&
                                !links.some((link) =>
                                  link.questionId === feedbackQuestionId &&
                                  link.factId === fact.id &&
                                  !link.deletedAt,
                                ),
                              )
                              .map((fact) => ({
                                id: fact.id,
                                label: fact.promptText || `${fact.kind} card`,
                                detail: getTopicNames(fact).join(" · ") || getCardLocation(fact),
                              }))}
                            onSelect={(option) => {
                              void onLinkFact(feedbackQuestionId, option.id)
                                .then(() => toggleForgottenFact(feedbackQuestionId, option.id))
                                .then(() => onCommitted())
                                .then(() => setShowFactSearch(false))
                                .catch(reportError);
                            }}
                          />
                        </div>
                      )}
                      <button
                        type="button"
                        className="account-secondary-button revision-create-fact-button"
                        onClick={() => setShowFactCreator(true)}
                      >
                        Create a new fact card
                      </button>
                    </section>
                  )}
                  {feedbackStep === "done" && (
                    <section className="revision-feedback-step revision-feedback-done" aria-live="polite">
                      <span className="revision-feedback-done-mark">✓</span><h3>Feedback recorded</h3>
                      <p>{feedbackResult === "right" || feedbackResult === "right_slow" ? "Your outcome is saved for this question." : "Your outcome and forgotten facts are saved for this question."}</p>
                    </section>
                  )}
                  </div>
                  <div className="revision-feedback-navigation">
                    <button type="button" className="account-secondary-button" disabled={feedbackStep === "solution" || isWorking}
                      onClick={() => moveFeedbackStep(
                        feedbackStep === "done"
                          ? (feedbackResult === "wrong" || feedbackResult === "couldnt_solve"
                            ? (feedbackCause === "missing_fact" ? "facts" : "cause")
                            : "result")
                          : feedbackStep === "facts" ? "cause"
                          : feedbackStep === "cause" ? "result"
                          : "solution",
                        "back",
                      )}>Back</button>
                    {feedbackStep === "facts" && (
                      <button
                        type="button"
                        className="start-button"
                        disabled={feedbackForgotten.length === 0}
                        onClick={() => moveFeedbackStep("done")}
                      >
                        Continue
                      </button>
                    )}
                    {feedbackStep === "done" && (
                      <button type="button" className="start-button" disabled={isWorking}
                        onClick={() => {
                          if (feedbackIndex < timedQuestionIds.length - 1) {
                            setFeedbackIndex((index) => index + 1);
                            moveFeedbackStep("solution");
                            setSolutionRevealed(false);
                            setShowFactSearch(false);
                          } else {
                            void finishQuestionFeedback();
                          }
                        }}>
                        {feedbackIndex < timedQuestionIds.length - 1 ? "Next question" : "Save revision feedback"}
                      </button>
                    )}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </section>
      ) : active?.kind === "fact_revision" ? (
        <section className="revision-panel" aria-live="polite">
          <div className="revision-session-heading">
            <div>
              <p className="eyebrow">Fact revision</p>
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
            <div className="revision-session-image-viewport"><CardImage imageId={currentFact?.promptImageId} alt="Fact-card recall prompt" onConnectDrive={onConnectDrive} zoomable /></div>
            {isFactRevealed && (
              <div className="revision-solution">
                {currentFact?.contentText && <p>{currentFact.contentText}</p>}
                <div className="revision-session-image-viewport"><CardImage imageId={currentFact?.contentImageId} alt="Fact-card answer" onConnectDrive={onConnectDrive} zoomable /></div>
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
          {!showRevisionHistory && <section className="revision-panel">
            <div className="revision-session-heading">
              <div>
                <p className="eyebrow">Today’s available study time</p>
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
              </form>
            )}
          </section>}
          {showRevisionHistory ? (
            <section className="revision-panel revision-history-panel">
              <header className="revision-history-heading">
                <h2>Revision History</h2>
                <button type="button" className="revision-history-back" onClick={() => setShowRevisionHistory(false)}>
                  Back to sessions
                </button>
              </header>
              {completedPlans.length === 0 ? (
                <p className="revision-note">No completed sessions yet.</p>
              ) : (
                <div className="revision-history-list">
                  {completedPlans.map((plan) => (
                    <section className="revision-history-plan" key={plan.id}>
                      <p className="revision-history-date">{formatQueueDate(plan.generatedAt)}</p>
                      {plan.sessions.map((session) => (
                        <article className="revision-history-item" key={session.id}>
                          <div>
                            <strong>{session.kind === "question_revision" ? "Question Revision" : "Fact Card Revision"}</strong>
                            <p>{formatPlannedDuration(session.plannedDurationMinutes)} · {session.kind === "question_revision" ? session.questionIds.length : session.factIds.length} cards</p>
                          </div>
                          <span>Completed</span>
                        </article>
                      ))}
                    </section>
                  ))}
                </div>
              )}
            </section>
          ) : (
            <>
              <section className="revision-panel revision-sessions-panel">
                <header className="revision-sessions-heading">
                  <h2>Your Sessions</h2>
                  <button type="button" className="revision-history-link" onClick={() => setShowRevisionHistory(true)}>
                    Revision history →
                  </button>
                </header>
                {pendingPlans.length === 0 ? (
                  <p className="revision-note">No pending sessions.</p>
                ) : (
                  <div className="revision-plan-list">
                    {pendingPlans.map((plan) => (
                      <section className="revision-pending-plan" key={plan.id}>
                        <p className="revision-plan-date">{formatQueueDate(plan.generatedAt)}</p>
                        {plan.sessions.map((session) => (
                          <article className="revision-plan-item" key={session.id}>
                            <div>
                              <p className="eyebrow">{session.kind === "question_revision" ? "Questions" : "Fact cards"}</p>
                              <h3>
                                {formatPlannedDuration(session.plannedDurationMinutes)} ·{" "}
                                {session.kind === "question_revision" ? session.questionIds.length : session.factIds.length} cards
                              </h3>
                              <p>
                                {session.kind === "question_revision"
                                  ? session.questionIds.slice(0, 3)
                                      .map((id) => questionById.get(id))
                                      .filter((card): card is QuestionCard => Boolean(card))
                                      .map(getCardLocation)
                                      .join(" · ")
                                  : session.factIds.slice(0, 3)
                                      .map((id) => factById.get(id))
                                      .filter((card): card is FactCard => Boolean(card))
                                      .map(getCardLocation)
                                      .join(" · ")}
                              </p>
                            </div>
                            <button
                              type="button"
                              className="account-secondary-button"
                              disabled={isWorking || Boolean(active)}
                              onClick={() => void beginSession(plan, session.id)}
                            >
                              {isWorking ? "Preparing images…" : session.status === "created" ? "Retry preparation & start" : "Create & prepare session"}
                            </button>
                          </article>
                        ))}
                      </section>
                    ))}
                  </div>
                )}
              </section>
          {latestQuestions.length + latestFacts.length > 0 && (
            <section className="revision-queue-panel" aria-labelledby="revision-queue-title">
              <header className="revision-queue-heading">
                <div>
                  <p className="eyebrow">Your review bank</p>
                  <h2 id="revision-queue-title">Next to revisit</h2>
                </div>
              </header>
              {latestQuestions.length > 0 && (
                <section className="revision-queue-group" aria-labelledby="revision-question-queue-title">
                  <header className="revision-queue-group-heading">
                    <div>
                      <h3 id="revision-question-queue-title">Questions</h3>
                    </div>
                    <span className="revision-queue-type-icon" aria-hidden="true">Q</span>
                  </header>
                  <div className="revision-question-queue">
                    {latestQuestions.map(({ card }, index) => (
                      <QuestionQueueCard
                        key={card.id}
                        card={card}
                        attempts={attempts}
                        questionReviews={questionReviews}
                        index={index}
                        isSelected={selectedCard?.type === "question" && selectedCard.card.id === card.id}
                        onOpen={() => setSelectedCard({ type: "question", card })}
                      />
                    ))}
                  </div>
                </section>
              )}
              {latestFacts.length > 0 && (
                <section className="revision-queue-group" aria-labelledby="revision-fact-queue-title">
                  <header className="revision-queue-group-heading">
                    <div>
                      <h3 id="revision-fact-queue-title">Facts to recall</h3>
                    </div>
                    <span className="revision-queue-type-icon is-fact" aria-hidden="true">F</span>
                  </header>
                  <div className="revision-fact-queue">
                    {latestFacts.map(({ card }) => (
                      <FactQueueCard
                        key={card.id}
                        card={card}
                        now={now}
                        latestReview={factReviews
                          .filter((review) => review.factId === card.id)
                          .sort((left, right) => right.reviewedAt.localeCompare(left.reviewedAt))[0]}
                        isSelected={selectedCard?.type === "fact" && selectedCard.card.id === card.id}
                        onOpen={() => setSelectedCard({ type: "fact", card })}
                      />
                    ))}
                  </div>
                </section>
              )}
            </section>
          )}
            </>
          )}
        </>
      )}
      {showFactCreator && active?.kind === "question_revision" && feedbackQuestion && feedbackQuestionId && (
        <div className="revision-fact-creator-backdrop" role="presentation">
          <section className="revision-fact-creator-sheet" role="dialog" aria-modal="true" aria-label="Create a fact card">
            <div className="revision-fact-creator-header">
              <div>
                <h2>Create fact card</h2>
                <p>This card will be linked to the question under review.</p>
              </div>
              <button type="button" className="account-secondary-button" onClick={() => setShowFactCreator(false)}>
                Close
              </button>
            </div>
            <FactCardCreator
              userId={userId}
              onImageUploadComplete={onImageUploadComplete}
              initialSubjectId={feedbackQuestion.subjectId}
              initialChapterId={feedbackQuestion.chapterId}
              initialTopicIds={feedbackQuestion.topicIds}
              initialQuestionId={feedbackQuestionId}
              lockInitialQuestionLink
              activeQuestions={[{
                id: feedbackQuestionId,
                promptText: feedbackQuestion.promptText,
                chapterId: feedbackQuestion.chapterId,
              }]}
              onCreate={(input) => onCreateLinkedFact(input, feedbackQuestionId)}
              onCreateLinked={(input) => onCreateLinkedFact(input, feedbackQuestionId)}
              onDone={(card) => {
                setShowFactCreator(false);
                void onCommitted()
                  .then(() => toggleForgottenFact(feedbackQuestionId, card.id))
                  .then(() => moveFeedbackStep("facts"))
                  .catch(reportError);
              }}
              onError={setError}
            />
          </section>
        </div>
      )}
      {showQuickFactCreator && !active && (
        <QuickFactCardCreator
          userId={userId}
          onImageUploadComplete={onImageUploadComplete}
          onCreate={onCreateFact}
          onClose={() => setShowQuickFactCreator(false)}
        />
      )}
      {createPortal(
        <AnimatePresence initial={false}>
          {selectedCard && (
            <ExpandedRevisionCard
              key={`${selectedCard.type}-${selectedCard.card.id}`}
              selection={selectedCard}
              attempts={attempts}
              questionReviews={questionReviews}
              factReviews={factReviews}
              questions={questions}
              facts={facts}
              links={links}
              closeButtonRef={detailCloseButtonRef}
              onConnectDrive={onConnectDrive}
              onClose={() => setSelectedCard(null)}
            />
          )}
        </AnimatePresence>,
        document.body,
      )}
      {!(active?.kind === "question_revision" && active.phase === "solving") && <MainNavigation activeTab="revision" onNavigate={onNavigate} />}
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
