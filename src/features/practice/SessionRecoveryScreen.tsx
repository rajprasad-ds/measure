import { getChapter, getSubject } from "../../syllabus";
import type { ActiveSessionSnapshot } from "./types";

type Props = {
  snapshot: ActiveSessionSnapshot;
  error: string | null;
  onResume: () => void;
  onDiscard: () => void;
};

export default function SessionRecoveryScreen({
  snapshot,
  error,
  onResume,
  onDiscard,
}: Props) {
  const { session } = snapshot;
  const subjectIds = Array.from(new Set(
    session.selectedChapters.map((selection) => selection.subjectId),
  ));
  const subjectNames = subjectIds.map(
    (subjectId) => getSubject(subjectId)?.name ?? subjectId,
  );
  const chapterNames = session.selectedChapters.map((selection) => {
    const subject = getSubject(selection.subjectId);
    const chapter = getChapter(selection.subjectId, selection.chapterId);
    return `${subjectIds.length > 1 && subject ? `${subject.name} · ` : ""}${chapter?.name ?? selection.chapterId}`;
  });
  const plannedTimePassed =
    session.phase === "active" && Date.now() >= session.endsAt;
  const canResume = !session.questionTrackMigrationError;

  return (
    <main className="setup-shell">
      <section className="setup-card recovery-card" aria-labelledby="resume-title">
        <p className="eyebrow">SESSION RECOVERY</p>
        <h1 id="resume-title">An unfinished session was saved.</h1>
        <p className="intro">
          {subjectNames.join(", ")} · {chapterNames.join(", ")} ·{" "}
          {session.duration} min
        </p>
        {plannedTimePassed && (
          <p className="storage-note">
            The planned session time has passed. Resuming will take you to
            feedback, with the running question closed at the planned end.
          </p>
        )}
        {session.phase === "feedback" && (
          <p className="storage-note">
            This session ended and is waiting for question feedback.
          </p>
        )}
        {session.questionTrackMigrationError && (
          <p className="database-error" role="alert">
            {session.questionTrackMigrationError}
          </p>
        )}
        {error && (
          <p className="database-error" role="alert">
            {error}
          </p>
        )}
        <div className="recovery-actions">
          <button
            className="start-button"
            type="button"
            onClick={onResume}
            disabled={!canResume}
          >
            Resume session
          </button>
          <button
            className="account-secondary-button"
            type="button"
            onClick={onDiscard}
          >
            Discard session
          </button>
        </div>
      </section>
    </main>
  );
}
