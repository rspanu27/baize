import { useEffect, useRef, useState } from "react";
import { useEditor } from "../store/store";
import { exampleDoc } from "./example";
import "./WelcomeCard.css";

export interface WelcomeCardViewProps {
  /** The example is on the table, so the tips can point at it. */
  loaded: boolean;
  onExample: () => void;
  onClose: () => void;
}

export function WelcomeCardView({ loaded, onExample, onClose }: WelcomeCardViewProps) {
  return (
    <section className="welcome" aria-labelledby="welcome-title">
      <h2 id="welcome-title">{loaded ? "Try these" : "New to Baize?"}</h2>
      {loaded ? (
        <ol>
          <li>
            Press <strong>Play</strong> above the table. The 3 drops and the cue ball comes back for
            the 9.
          </li>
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
        {loaded ? null : (
          <button type="button" onClick={onExample}>
            Show me an example
          </button>
        )}
        <button type="button" className={loaded ? undefined : "btn-ghost"} onClick={onClose}>
          {loaded ? "Got it" : "Skip"}
        </button>
      </div>
    </section>
  );
}

/** The card for a first visit: an example shot, then what to try with it. */
export function WelcomeCard({ onClose }: { onClose: () => void }) {
  const replaceDoc = useEditor((s) => s.replaceDoc);
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // The button that was pressed is gone; keep a keyboard's place in the card.
    if (loaded) ref.current?.focus();
  }, [loaded]);
  return (
    <div ref={ref} tabIndex={-1} className="welcome-focus">
      <WelcomeCardView
        loaded={loaded}
        onExample={() => {
          // One undo step, so nothing already on the table is lost.
          replaceDoc(exampleDoc());
          setLoaded(true);
        }}
        onClose={onClose}
      />
    </div>
  );
}
