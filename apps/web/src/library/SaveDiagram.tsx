import { Save } from "lucide-react";
import { useId, useState } from "react";
import { ICON } from "../components/ui/icons";
import type { DiagramDoc } from "../doc/types";
import { shareLink } from "../share/shareLink";
import { useDoc, useEditor } from "../store/store";
import {
  NAME_MAX_LENGTH,
  cleanName,
  findByName,
  freeName,
  restoreDiagram,
  saveDiagram,
} from "./library";
import type { SavedDiagram } from "./library";
import { originOf, setOrigin } from "./origin";
import { askToKeep, updateLibrary, useLibrary } from "./useLibrary";
import "./library.css";

const SAVE_ID = "library-save";

export interface SaveDiagramViewProps {
  name: string;
  /** What an empty name box saves as. */
  suggestion: string;
  /** The saved diagram this name would replace. */
  replaces: SavedDiagram | undefined;
  message: { kind: "ok" | "problem"; text: string } | undefined;
  onName: (name: string) => void;
  onSave: () => void;
  /** After a save that replaced a diagram: Undo puts the one before back. */
  canUndo: boolean;
  onUndo: () => void;
}

export function SaveDiagramView(props: SaveDiagramViewProps) {
  const id = useId();
  const { replaces, message } = props;
  return (
    <form
      className="library-panel"
      onSubmit={(e) => {
        e.preventDefault();
        props.onSave();
      }}
    >
      <h2>Save on this device</h2>
      <div className="field">
        <label htmlFor={`${id}-name`}>Name</label>
        <input
          id={`${id}-name`}
          type="text"
          autoComplete="off"
          maxLength={NAME_MAX_LENGTH}
          placeholder={props.suggestion}
          value={props.name}
          onChange={(e) => {
            props.onName(e.target.value);
          }}
        />
      </div>
      <button type="submit" id={SAVE_ID} className="btn-block library-save">
        <Save {...ICON} />
        <span>{replaces ? `Replace “${replaces.name}”` : "Save diagram"}</span>
      </button>
      <div className="library-message">
        <p className={message?.kind === "problem" ? "hint error" : "hint"} role="status">
          {message?.text ??
            "Kept in this browser only and listed under Open. Clearing the browser’s data removes it; a link from Share does not depend on this device."}
        </p>
        {props.canUndo ? (
          <button type="button" aria-label="Undo replacing" onClick={props.onUndo}>
            Undo
          </button>
        ) : null}
      </div>
    </form>
  );
}

/** Saves the diagram in this browser under a name. */
export function SaveDiagram() {
  const doc = useDoc();
  const replaceDoc = useEditor((s) => s.replaceDoc);
  const { items } = useLibrary();
  // Typed text, or undefined to follow the saved diagram that this one came from.
  const [typed, setTyped] = useState<string | undefined>(undefined);
  const [message, setMessage] = useState<SaveDiagramViewProps["message"]>(undefined);
  /** What the last save replaced, by what, and the document that was saved. */
  const [replaced, setReplaced] = useState<
    { before: SavedDiagram; by: SavedDiagram; doc: DiagramDoc } | undefined
  >(undefined);
  const origin = originOf(doc);
  const name = typed ?? items.find((d) => d.id === origin)?.name ?? "";
  const suggestion = freeName(items, "Diagram");

  const save = (): void => {
    const wanted = cleanName(name) || suggestion;
    void shareLink(doc, window.location.href).then(({ url, doc: kept, rounded }) => {
      const link = new URL(url).hash;
      const result = updateLibrary((storage) => saveDiagram(storage, wanted, link, Date.now()));
      setReplaced(
        result.ok && result.replaced && result.saved
          ? { before: result.replaced, by: result.saved, doc }
          : undefined,
      );
      if (!result.ok) {
        setMessage({ kind: "problem", text: result.problem });
        return;
      }
      askToKeep();
      setTyped(undefined);
      setMessage({
        kind: "ok",
        text: `${result.replaced ? "Replaced" : "Saved as"} “${wanted}”. It is in the list under Open.`,
      });
      setOrigin(doc, result.saved?.id);
      // As with Share: show exactly what was saved (positions are kept to 0.01 mm), so the
      // shot plays the same when it is opened again. One undo step, and none if nothing moved.
      if (rounded && useEditor.getState().history.present === doc) replaceDoc(kept, true);
    });
  };

  const undo = (): void => {
    if (!replaced) return;
    const result = updateLibrary((storage) =>
      restoreDiagram(storage, replaced.before, replaced.by),
    );
    if (!result.ok) {
      setMessage({ kind: "problem", text: result.problem });
      return;
    }
    setReplaced(undefined);
    setMessage({
      kind: "ok",
      text: `“${result.saved?.name ?? replaced.before.name}” is as it was. The diagram on the table is not saved.`,
    });
    // What was saved is no longer that diagram, so it is not offered again.
    if (originOf(replaced.doc) === replaced.before.id) setOrigin(replaced.doc, undefined);
    // The Undo button that had the focus goes away.
    document.getElementById(SAVE_ID)?.focus();
  };

  return (
    <SaveDiagramView
      name={name}
      suggestion={suggestion}
      replaces={findByName(items, name)}
      message={message}
      onName={(next) => {
        setTyped(next);
        setMessage(undefined);
        setReplaced(undefined);
      }}
      onSave={save}
      canUndo={replaced !== undefined}
      onUndo={undo}
    />
  );
}
