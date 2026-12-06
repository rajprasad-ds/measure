import type { PendingFeedbackRecord } from "../../database";
import { getChapter, getSubject } from "../../syllabus";
import { formatStopwatch } from "./TimerDisplay";

type Props = {
  items: PendingFeedbackRecord[];
  onBack: () => void;
  onResume: (item: PendingFeedbackRecord) => void;
  onDiscard: (item: PendingFeedbackRecord) => void;
};

export default function PendingFeedbackScreen({ items, onBack, onResume, onDiscard }: Props) {
  const ordered = [...items].sort((a, b) =>
    (a.deadlineAt ?? Number.MAX_SAFE_INTEGER) - (b.deadlineAt ?? Number.MAX_SAFE_INTEGER),
  );

  return (
    <main className="pending-feedback-screen measure-screen-enter">
      <section className="pending-feedback-page" aria-labelledby="pending-feedback-title">
        <div className="pending-feedback-header">
          <div>
            <p className="eyebrow">SESSION QUEUE</p>
            <h1 id="pending-feedback-title">Pending feedback</h1>
            <p className="pending-feedback-intro">Your practice sessions are saved here. Finish the review whenever you have time.</p>
          </div>
          <button type="button" className="pending-feedback-back" onClick={onBack}>← Home</button>
        </div>
        {ordered.length === 0 ? (
          <div className="pending-feedback-empty"><h2>All caught up</h2><p>You have no pending feedback.</p></div>
        ) : (
          <div className="pending-feedback-list">
            {ordered.map((item) => {
              const session = item.session;
              const subjects = Array.from(new Set(
                session.selectedChapters.map((selection) => selection.subjectId),
              )).map((subjectId) => getSubject(subjectId)?.name ?? subjectId);
              const chapters = session.selectedChapters.map((selection) => {
                const subject = getSubject(selection.subjectId);
                const chapter = getChapter(selection.subjectId, selection.chapterId);
                return `${subjects.length > 1 && subject ? `${subject.name} · ` : ""}${chapter?.name ?? selection.chapterId}`;
              });
              const total = Object.keys(session.questionTimesMs).length;
              const completed = Object.values(session.feedback).filter((feedback) => feedback.result !== null).length;
              const remaining = item.deadlineAt === null ? "No deadline" : `Due ${new Date(item.deadlineAt).toLocaleString()}`;
              return (
                <article className="pending-feedback-card" key={item.id}>
                  <div className="pending-feedback-card-heading">
                    <div>
                      <span className="eyebrow">{subjects.join(", ")} · {new Date(session.startedAt).toLocaleDateString()}</span>
                      <h2>{chapters.join(", ")}</h2>
                    </div>
                    <span className="pending-feedback-duration">{formatStopwatch(Object.values(session.questionTimesMs).reduce((sum, value) => sum + value, 0))}</span>
                  </div>
                  <p>{completed} of {total} questions have a result recorded</p>
                  {session.questionTrackMigrationError && (
                    <p className="database-error" role="alert">
                      {session.questionTrackMigrationError}
                    </p>
                  )}
                  <div className="pending-feedback-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={completed}>
                    <span style={{ width: `${total ? (completed / total) * 100 : 0}%` }} />
                  </div>
                  <p className="pending-feedback-deadline">{remaining}</p>
                  <div className="pending-feedback-actions">
                    <button
                      type="button"
                      className="pending-feedback-continue"
                      onClick={() => onResume(item)}
                      disabled={Boolean(session.questionTrackMigrationError)}
                    >
                      Continue review
                    </button>
                    <button type="button" className="pending-feedback-discard" onClick={() => onDiscard(item)}>Discard</button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
