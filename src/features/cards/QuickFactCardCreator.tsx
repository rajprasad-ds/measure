import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import FactCardCreator from "./FactCardCreator";
import type { FactCard, FactCardInput } from "./types";

type Props = {
  userId: string;
  onImageUploadComplete: () => void;
  onCreate: (input: FactCardInput) => Promise<FactCard>;
  onClose: () => void;
};

export default function QuickFactCardCreator({
  userId,
  onImageUploadComplete,
  onCreate,
  onClose,
}: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  const isSavingRef = useRef(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  onCloseRef.current = onClose;
  isSavingRef.current = isSaving;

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
            <h2 id="quick-fact-title">New fact card</h2>
            <p>Add it to your revision collection.</p>
          </div>
          <button
            ref={closeRef}
            className="account-secondary-button"
            type="button"
            aria-label="Close fact card creation"
            disabled={isSaving}
            onClick={onClose}
          >
            Close
          </button>
        </header>
        {error && <p className="database-error" role="alert">{error}</p>}
        <FactCardCreator
          userId={userId}
          onImageUploadComplete={onImageUploadComplete}
          allowQuestionLinking={false}
          activeQuestions={[]}
          onCreate={onCreate}
          onCreateLinked={onCreate}
          onDone={onClose}
          onError={setError}
          onSavingChange={setIsSaving}
        />
      </section>
    </div>,
    document.body,
  );
}
