import { useEffect, useRef, useState } from "react";
import { sameExceptStyle } from "../doc/types";
import type { DiagramDoc } from "../doc/types";
import { useDoc, useEditor } from "../store/store";
import { exampleDoc } from "./example";
import type { WelcomeStart } from "./useWelcome";
import "./WelcomeCard.css";

export interface WelcomeCardViewProps {
  show: WelcomeStart;
  /** The example shot is on the table, unchanged, so the first tip can say what it does. */
  example: boolean;
  onExample: () => void;
  onClose: () => void;
}

export function WelcomeCardView({ show, example, onExample, onClose }: WelcomeCardViewProps) {
  const tips = show === "tips";
  return (
    <section className="welcome" aria-labelledby="welcome-title">
      <h2 id="welcome-title">{tips ? "Try these" : "New to Baize?"}</h2>
      {tips ? (
        <ol>
          {example ? (
            <li>
              Press <strong>Play shot</strong> above the table. The 3 drops and the cue ball comes
              back for the 9.
            </li>
          ) : (
            <li>
              Put balls on the table, press <strong>Add a shot</strong> above it, then{" "}
              <strong>Play shot</strong>.
            </li>
          )}
          <li>Drag any ball, or drag on the cloth to aim. The paths follow as you move.</li>
          <li>
            In the <strong>Shot</strong> tab, change where the tip hits the cue ball and how hard.
          </li>
          <li>
            In the <strong>Table</strong> tab, pick your own table, balls and cloth.
          </li>
          <li>
            <strong>Share</strong> copies a link that opens this exact diagram.
          </li>
        </ol>
      ) : (
        <p>
          Set up a shot on any table and see where every ball really goes. Start with a ready one.
        </p>
      )}
      <div className="welcome-actions">
        {tips ? (
          <button type="button" onClick={onClose}>
            Got it
          </button>
        ) : null}
        {tips && example ? null : (
          <button type="button" className={tips ? "btn-ghost" : undefined} onClick={onExample}>
            Show me an example
          </button>
        )}
        {tips ? null : (
          <button type="button" className="btn-ghost" onClick={onClose}>
            Skip
          </button>
        )}
      </div>
    </section>
  );
}

/** The card for a first visit: an example shot, then what to try with it. */
export function WelcomeCard({ start, onClose }: { start: WelcomeStart; onClose: () => void }) {
  const doc = useDoc();
  const replaceDoc = useEditor((s) => s.replaceDoc);
  const [show, setShow] = useState(start);
  const [example, setExample] = useState<DiagramDoc | undefined>(undefined);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // The button that was pressed is gone, and may have been at the far end of the panel.
    if (show !== "tips") return;
    ref.current?.scrollIntoView({ block: "start" });
    ref.current?.focus({ preventScroll: true });
  }, [show, example]);
  return (
    <div ref={ref} tabIndex={-1} className="welcome-focus">
      <WelcomeCardView
        show={show}
        example={example !== undefined && sameExceptStyle(example, doc)}
        onExample={() => {
          // One undo step, so nothing already on the table is lost.
          const next = exampleDoc();
          replaceDoc(next);
          setExample(next);
          setShow("tips");
        }}
        onClose={onClose}
      />
    </div>
  );
}
