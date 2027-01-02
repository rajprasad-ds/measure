import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { getChapter, jeeSyllabus } from "../../syllabus";
import SearchSelect from "../../SearchSelect";
import ImageInput from "../images/ImageInput";
import type { FactCard, FactCardInput, FactCardKind } from "./types";

type Props = {
  userId: string;
  onImageUploadComplete: () => void;
  onCreate: (input: FactCardInput) => Promise<FactCard>;
  onClose: () => void;
};

const CARD_KINDS: Array<{ value: FactCardKind; label: string }> = [
  { value: "fact", label: "Fact" },
  { value: "formula", label: "Formula" },
  { value: "reaction", label: "Reaction" },
  { value: "misconception", label: "Misconception" },
  { value: "trap", label: "Trap" },
];

export default function QuickFactCardCreator({
  userId,
  onImageUploadComplete,
  onCreate,
  onClose,
}: Props) {
  const [subjectId, setSubjectId] = useState(jeeSyllabus.subjects[0].id);
  const [chapterId, setChapterId] = useState("");
  const [topicIds, setTopicIds] = useState<string[]>([]);
  const [kind, setKind] = useState<FactCardKind>("fact");
  const [promptText, setPromptText] = useState("");
  const [promptImageId, setPromptImageId] = useState("");
  const [contentText, setContentText] = useState("");
  const [contentImageId, setContentImageId] = useState("");
  const [wrongBelief, setWrongBelief] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  const isSavingRef = useRef(isSaving);
  onCloseRef.current = onClose;
  isSavingRef.current = isSaving;

  const chapters = jeeSyllabus.subjects.find((subject) => subject.id === subjectId)?.chapters ?? [];
  const topics = getChapter(subjectId, chapterId)?.topics ?? [];

  useEffect(() => {
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus({ preventScroll: true });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !isSavingRef.current) onCloseRef.current();
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!chapterId) {
      setError("Choose a chapter for this fact card.");
      return;
    }
    if (!promptText.trim() && !promptImageId) {
      setError("Add prompt text or a front photo.");
      return;
    }
    if (!contentText.trim() && !contentImageId) {
      setError("Add answer text or a back photo.");
      return;
    }

    setIsSaving(true);
    try {
      await onCreate({
        subjectId,
        chapterId,
        topicIds,
        kind,
        promptText: promptText.trim(),
        ...(promptImageId ? { promptImageId } : {}),
        contentText: contentText.trim(),
        ...(contentImageId ? { contentImageId } : {}),
        ...(kind === "misconception" && wrongBelief.trim()
          ? { wrongBelief: wrongBelief.trim() }
          : {}),
      });
      onClose();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save this fact card.");
    } finally {
      setIsSaving(false);
    }
  }

  return createPortal(
    <div
      className="quick-fact-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isSaving) onClose();
      }}
    >
      <section
        className="quick-fact-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-fact-title"
      >
        <header className="quick-fact-header">
          <div>
            <p className="eyebrow">NEW · ONE SIMPLE FORM</p>
            <h2 id="quick-fact-title">Add a fact card</h2>
            <p>Fill in the front and back, then save it to Revision.</p>
          </div>
          <button
            ref={closeRef}
            className="account-secondary-button"
            type="button"
            aria-label="Close fact card form"
            disabled={isSaving}
            onClick={onClose}
          >
            Close
          </button>
        </header>

        <form className="quick-fact-form" onSubmit={(event) => void submit(event)}>
          <div className="quick-fact-location">
            <SearchSelect
              label="Subject"
              value={subjectId}
              options={jeeSyllabus.subjects.map((subject) => ({ id: subject.id, label: subject.name }))}
              placeholder="Search subjects"
              emptyMessage="No subjects match."
              onChange={(id) => {
                setSubjectId(id);
                setChapterId("");
                setTopicIds([]);
              }}
            />
            <SearchSelect
              label="Chapter"
              value={chapterId}
              options={chapters.map((chapter) => ({ id: chapter.id, label: chapter.name }))}
              placeholder="Search chapters"
              emptyMessage="No chapters match."
              onChange={(id) => {
                setChapterId(id);
                setTopicIds([]);
              }}
            />
          </div>

          <label>
            Card type
            <select value={kind} onChange={(event) => setKind(event.target.value as FactCardKind)}>
              {CARD_KINDS.map((cardKind) => (
                <option key={cardKind.value} value={cardKind.value}>{cardKind.label}</option>
              ))}
            </select>
          </label>

          <div className="quick-fact-sides">
            <section className="quick-fact-side" aria-labelledby="quick-fact-front-title">
              <h3 id="quick-fact-front-title">Front · what to recall</h3>
              <ImageInput
                label="Recall prompt photo"
                name="quickFactPromptImage"
                value={promptImageId}
                ownerUserId={userId}
                onUploadComplete={onImageUploadComplete}
                onChange={setPromptImageId}
              />
              <label>
                Fact label <span className="optional-label">optional</span>
                <textarea
                  value={promptText}
                  onChange={(event) => setPromptText(event.target.value)}
                  placeholder="Optional text on the recall prompt"
                  rows={2}
                />
              </label>
            </section>

            <section className="quick-fact-side" aria-labelledby="quick-fact-back-title">
              <h3 id="quick-fact-back-title">Back · the answer</h3>
              <ImageInput
                label="Answer / fact photo"
                name="quickFactContentImage"
                value={contentImageId}
                ownerUserId={userId}
                onUploadComplete={onImageUploadComplete}
                onChange={setContentImageId}
              />
              <label>
                Answer / fact text <span className="optional-label">optional</span>
                <textarea
                  value={contentText}
                  onChange={(event) => setContentText(event.target.value)}
                  placeholder="The fact, formula, or correction"
                  rows={2}
                />
              </label>
            </section>
          </div>

          {kind === "misconception" && (
            <label>
              What did you wrongly believe? <span className="optional-label">optional</span>
              <textarea
                value={wrongBelief}
                onChange={(event) => setWrongBelief(event.target.value)}
                placeholder="The misconception this card should correct"
                rows={2}
              />
            </label>
          )}

          {chapterId && (
            <div className="quick-fact-topics">
              <p>Topics · optional</p>
              <SearchSelect
                label="Add a topic"
                value=""
                options={topics
                  .filter((topic) => !topicIds.includes(topic.id))
                  .map((topic) => ({ id: topic.id, label: topic.name }))}
                placeholder="Search topics"
                emptyMessage="No topics match."
                showAllOnFocus
                onChange={(id) => setTopicIds((current) => [...current, id])}
              />
              {topicIds.length > 0 && (
                <ul className="topic-chips">
                  {topicIds.map((id) => {
                    const topic = topics.find((candidate) => candidate.id === id);
                    return (
                      <li key={id}>
                        {topic?.name ?? id}
                        <button
                          type="button"
                          aria-label={`Remove ${topic?.name ?? id}`}
                          onClick={() => setTopicIds((current) => current.filter((topicId) => topicId !== id))}
                        >
                          ×
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {error && <p className="database-error" role="alert">{error}</p>}
          <div className="quick-fact-actions">
            <button className="account-secondary-button" type="button" disabled={isSaving} onClick={onClose}>
              Cancel
            </button>
            <button className="account-action-button" type="submit" disabled={isSaving}>
              {isSaving ? "Saving…" : "Save fact card"}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  );
}
