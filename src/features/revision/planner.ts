import type { PlannedRevisionSession } from "./types";

export const DEFAULT_REVISION_SESSION_MINUTES = 30;
export const FALLBACK_QUESTION_TIME_MS = 2 * 60_000;
export const FACT_REVISION_ESTIMATE_MINUTES = 2;

export type RevisionCandidate = {
  id: string;
  priority: number;
  estimatedMinutes: number;
  explanation: string;
};

export type RevisionPlanInput = {
  requestedMinutes: number;
  remainingStudyMinutes: number;
  questions: RevisionCandidate[];
  facts: RevisionCandidate[];
  idFactory?: () => string;
};

export type GeneratedRevisionPlan = {
  requestedMinutes: number;
  plannedMinutes: number;
  questionMinutes: number;
  factMinutes: number;
  sessions: PlannedRevisionSession[];
};

type Selection = {
  candidates: RevisionCandidate[];
  remainingMinutes: number;
};

function normalizedCandidates(
  candidates: RevisionCandidate[],
): RevisionCandidate[] {
  const seen = new Set<string>();
  return candidates
    .filter((candidate) => {
      if (
        !Number.isFinite(candidate.priority) ||
        !Number.isFinite(candidate.estimatedMinutes) ||
        candidate.estimatedMinutes <= 0 ||
        seen.has(candidate.id)
      ) {
        return false;
      }
      seen.add(candidate.id);
      return true;
    })
    .sort(
      (left, right) =>
        right.priority - left.priority || left.id.localeCompare(right.id),
    );
}

function selectForBudget(
  queue: RevisionCandidate[],
  budgetMinutes: number,
): Selection {
  const selected: RevisionCandidate[] = [];
  let remainingMinutes = budgetMinutes;
  while (queue.length > 0 && remainingMinutes > 0) {
    const candidate = queue[0];
    if (candidate.estimatedMinutes > remainingMinutes && selected.length > 0) {
      break;
    }
    queue.shift();
    selected.push(candidate);
    if (candidate.estimatedMinutes >= remainingMinutes) {
      remainingMinutes = 0;
      break;
    }
    remainingMinutes -= candidate.estimatedMinutes;
  }
  return { candidates: selected, remainingMinutes };
}

function makeSessions(
  kind: PlannedRevisionSession["kind"],
  candidates: RevisionCandidate[],
  budgetMinutes: number,
  idFactory: () => string,
): PlannedRevisionSession[] {
  if (candidates.length === 0 || budgetMinutes <= 0) return [];

  const groups: RevisionCandidate[][] = [];
  let group: RevisionCandidate[] = [];
  let groupMinutes = 0;
  for (const candidate of candidates) {
    if (
      group.length > 0 &&
      groupMinutes + candidate.estimatedMinutes >
        DEFAULT_REVISION_SESSION_MINUTES
    ) {
      groups.push(group);
      group = [];
      groupMinutes = 0;
    }
    group.push(candidate);
    groupMinutes += candidate.estimatedMinutes;
  }
  if (group.length > 0) groups.push(group);

  let remainingMinutes = budgetMinutes;
  return groups.flatMap((cards) => {
    if (remainingMinutes <= 0) return [];
    const estimatedMinutes = cards.reduce(
      (total, candidate) => total + candidate.estimatedMinutes,
      0,
    );
    const plannedDurationMinutes = Math.min(
      DEFAULT_REVISION_SESSION_MINUTES,
      remainingMinutes,
      Math.max(1, Math.ceil(estimatedMinutes)),
    );
    remainingMinutes -= plannedDurationMinutes;
    return [
      {
        id: idFactory(),
        kind,
        plannedDurationMinutes,
        questionIds:
          kind === "question_revision" ? cards.map((card) => card.id) : [],
        factIds: kind === "fact_revision" ? cards.map((card) => card.id) : [],
        explanationByCardId: Object.fromEntries(
          cards.map((card) => [card.id, card.explanation]),
        ),
        status: "planned",
      },
    ];
  });
}

export function getQuestionEstimateMinutes(
  recentAverageTimeMs: number | null | undefined,
): number {
  const averageMs =
    recentAverageTimeMs && Number.isFinite(recentAverageTimeMs) &&
    recentAverageTimeMs > 0
      ? recentAverageTimeMs
      : FALLBACK_QUESTION_TIME_MS;
  return averageMs / 60_000;
}

export function generateRevisionPlan({
  requestedMinutes,
  remainingStudyMinutes,
  questions,
  facts,
  idFactory = () => crypto.randomUUID(),
}: RevisionPlanInput): GeneratedRevisionPlan {
  const safeRequestedMinutes = Number.isFinite(requestedMinutes)
    ? Math.max(0, Math.floor(requestedMinutes))
    : 0;
  const availableMinutes = Number.isFinite(remainingStudyMinutes)
    ? Math.max(0, Math.floor(remainingStudyMinutes))
    : 0;
  const plannedMinutes = Math.min(safeRequestedMinutes, availableMinutes);
  if (plannedMinutes === 0) {
    return {
      requestedMinutes: safeRequestedMinutes,
      plannedMinutes: 0,
      questionMinutes: 0,
      factMinutes: 0,
      sessions: [],
    };
  }

  const questionQueue = normalizedCandidates(questions);
  const factQueue = normalizedCandidates(facts);
  let questionBudget = Math.round(plannedMinutes * 0.6);
  let factBudget = plannedMinutes - questionBudget;

  const questionSelection = selectForBudget(questionQueue, questionBudget);
  const factSelection = selectForBudget(factQueue, factBudget);
  questionBudget -= questionSelection.remainingMinutes;
  factBudget -= factSelection.remainingMinutes;

  const factTransfer = selectForBudget(
    factQueue,
    questionSelection.remainingMinutes,
  );
  const questionTransfer = selectForBudget(
    questionQueue,
    factSelection.remainingMinutes,
  );
  const selectedQuestions = [
    ...questionSelection.candidates,
    ...questionTransfer.candidates,
  ];
  const selectedFacts = [
    ...factSelection.candidates,
    ...factTransfer.candidates,
  ];
  questionBudget += questionTransfer.candidates.reduce(
    (total, card) => total + card.estimatedMinutes,
    0,
  );
  factBudget += factTransfer.candidates.reduce(
    (total, card) => total + card.estimatedMinutes,
    0,
  );

  const questionMinutes = Math.min(
    plannedMinutes,
    Math.max(
      0,
      Math.min(questionBudget, Math.ceil(
        selectedQuestions.reduce(
          (total, card) => total + card.estimatedMinutes,
          0,
        ),
      )),
    ),
  );
  const factMinutes = Math.min(
    plannedMinutes - questionMinutes,
    Math.max(
      0,
      Math.min(factBudget, Math.ceil(
        selectedFacts.reduce(
          (total, card) => total + card.estimatedMinutes,
          0,
        ),
      )),
    ),
  );
  const actualQuestionMinutes =
    selectedQuestions.length > 0 && questionMinutes === 0 ? 1 : questionMinutes;
  const actualFactMinutes =
    selectedFacts.length > 0 && factMinutes === 0 && actualQuestionMinutes < plannedMinutes
      ? 1
      : factMinutes;
  const boundedQuestionMinutes = Math.min(
    actualQuestionMinutes,
    plannedMinutes - actualFactMinutes,
  );
  const sessions = [
    ...makeSessions(
      "question_revision",
      selectedQuestions,
      boundedQuestionMinutes,
      idFactory,
    ),
    ...makeSessions(
      "fact_revision",
      selectedFacts,
      actualFactMinutes,
      idFactory,
    ),
  ];
  return {
    requestedMinutes: safeRequestedMinutes,
    plannedMinutes,
    questionMinutes: boundedQuestionMinutes,
    factMinutes: actualFactMinutes,
    sessions,
  };
}
