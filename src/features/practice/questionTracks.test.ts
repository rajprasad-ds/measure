import { describe, expect, it } from "vitest";
import type { ActiveSession } from "./types";
import { getQuestionKey } from "./types";
import {
  normalizeQuestionTracks,
  switchQuestionSubject,
} from "./questionTracks";

const session: ActiveSession = {
  ownerUserId: "user-1",
  selectedChapters: [
    { subjectId: "physics", chapterId: "physics-u1" },
    { subjectId: "chemistry", chapterId: "chemistry-u1" },
  ],
  duration: 30,
  startingQuestion: 1,
  sessionKind: "practice",
  phase: "active",
  startedAt: 0,
  endsAt: 60_000,
  endedAt: null,
  activeSubjectId: "physics",
  questionNumbersBySubject: { physics: 1, chemistry: 1 },
  questionNumberTextsBySubject: { physics: "1", chemistry: "1" },
  questionNumber: 1,
  questionNumberText: "1",
  questionElapsedMs: 300,
  questionStartedAt: 1_000,
  questionTimesMs: {},
  questionOrder: [],
  longQuestionPromptedNumbers: [],
  feedback: {},
  record: null,
};

describe("subject question tracks", () => {
  it("pauses the current subject timer and keeps same-number questions separate", () => {
    const chemistry = switchQuestionSubject(session, "chemistry", 2_500);

    expect(chemistry.questionStartedAt).toBeNull();
    expect(chemistry.questionElapsedMs).toBe(0);
    expect(chemistry.questionTimesMs[getQuestionKey("physics", 1)]).toBe(1_800);
    expect(chemistry.questionOrder).toEqual([getQuestionKey("physics", 1)]);

    const physics = switchQuestionSubject(chemistry, "physics", 4_000);
    expect(physics.questionNumber).toBe(1);
    expect(physics.questionElapsedMs).toBe(1_800);
    expect(physics.questionTimesMs[getQuestionKey("chemistry", 1)]).toBeUndefined();
  });

  it("does not switch to a subject that is not part of the session", () => {
    expect(
      switchQuestionSubject(session, "maths", 2_500),
    ).toBe(session);
  });

  it("restores each subject's own question number and elapsed time", () => {
    const withChemistryProgress = {
      ...session,
      questionNumbersBySubject: { physics: 1, chemistry: 7 },
      questionNumberTextsBySubject: { physics: "1", chemistry: "7" },
      questionTimesMs: { [getQuestionKey("chemistry", 7)]: 900 },
      questionOrder: [getQuestionKey("chemistry", 7)],
    };

    const chemistry = switchQuestionSubject(
      { ...withChemistryProgress, questionStartedAt: null },
      "chemistry",
      2_500,
    );

    expect(chemistry.questionNumber).toBe(7);
    expect(chemistry.questionNumberText).toBe("7");
    expect(chemistry.questionElapsedMs).toBe(900);
  });

  it("rekeys a legacy single-subject snapshot, including its long-question prompt", () => {
    const legacy = {
      ...session,
      selectedChapters: [{ subjectId: "physics" as const, chapterId: "physics-u1" }],
      activeSubjectId: undefined,
      questionNumbersBySubject: undefined,
      questionNumberTextsBySubject: undefined,
      questionTimesMs: { "1": 1_800 },
      questionOrder: undefined,
      longQuestionPromptedNumbers: [1],
      feedback: {
        "1": {
          result: "wrong" as const,
          cause: null,
          slipSubtype: null,
          topics: [],
        },
      },
    } as unknown as ActiveSession;

    const normalized = normalizeQuestionTracks(legacy);
    const questionKey = getQuestionKey("physics", 1);

    expect(normalized.questionTimesMs[questionKey]).toBe(1_800);
    expect(normalized.longQuestionPromptedNumbers).toEqual([questionKey]);
    expect(normalized.feedback[questionKey]?.subjectId).toBe("physics");
  });

  it("blocks ambiguous legacy multi-subject snapshots with recorded question data", () => {
    const legacy = {
      ...session,
      activeSubjectId: undefined,
      questionNumbersBySubject: undefined,
      questionNumberTextsBySubject: undefined,
      questionTimesMs: { "1": 1_800 },
      questionOrder: undefined,
    } as unknown as ActiveSession;

    expect(normalizeQuestionTracks(legacy).questionTrackMigrationError).toContain(
      "cannot be separated safely",
    );
  });

  it("initializes separate cursors for an untouched legacy multi-subject session", () => {
    const legacy = {
      ...session,
      activeSubjectId: undefined,
      questionNumbersBySubject: undefined,
      questionNumberTextsBySubject: undefined,
      questionTimesMs: {},
      questionOrder: undefined,
      questionStartedAt: null,
      questionElapsedMs: 0,
      feedback: {},
    } as unknown as ActiveSession;

    const normalized = normalizeQuestionTracks(legacy);

    expect(normalized.questionTrackMigrationError).toBeUndefined();
    expect(normalized.questionNumbersBySubject).toEqual({
      physics: 1,
      chemistry: 1,
    });
  });
});
