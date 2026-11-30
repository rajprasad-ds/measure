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
    <main className="setup-shell measure-screen-enter">
      <section className="setup-card measure-home-card" aria-labelledby="pending-feedback-title">
        <div className="screen-heading-row">
          <div>
            <p className="eyebrow">YOUR PRACTICE</p>
            <h1 id="pending-feedback-title">Pending feedback</h1>
            <p className="intro">Continue reviewing sessions when it suits you. Practice time stays available for practice.</p>
          </div>
          <button type="button" className="account-secondary-button" onClick={onBack}>Back home</button>
        </div>
        {ordered.length === 0 ? (
          <div className="empty-state"><h2>All caught up</h2><p>You have no pending feedback.</p></div>
        ) : (
          <div className="pending-feedback-list">
            {ordered.map((item) => {
              const session = item.session;
              const subject = getSubject(session.subjectId);
              const chapter = getChapter(session.subjectId, session.chapterId);
              const total = Object.keys(session.questionTimesMs).length;
              const completed = Object.values(session.feedback).filter((feedback) => feedback.result !== null).length;
              const remaining = item.deadlineAt === null ? "No deadline" : `Due ${new Date(item.deadlineAt).toLocaleString()}`;
              return (
                <article className="pending-feedback-card" key={item.id}>
                  <div className="pending-feedback-card-heading">
                    <div>
                      <span className="eyebrow">{subject?.name ?? session.subjectId} · {new Date(session.startedAt).toLocaleDateString()}</span>
                      <h2>{chapter?.name ?? session.chapterId}</h2>
                    </div>
                    <span className="pending-feedback-duration">{formatStopwatch(Object.values(session.questionTimesMs).reduce((sum, value) => sum + value, 0))}</span>
                  </div>
                  <p>{completed} of {total} questions have feedback recorded</p>
                  <div className="pending-feedback-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={completed}>
                    <span style={{ width: `${total ? (completed / total) * 100 : 0}%` }} />
                  </div>
                  <p className="study-interval-help">{remaining}</p>
                  <div className="form-button-row">
                    <button type="button" className="start-button" onClick={() => onResume(item)}>Continue feedback</button>
                    <button type="button" className="account-secondary-button" onClick={() => onDiscard(item)}>Discard</button>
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
