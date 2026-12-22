import { Save } from "lucide-react";
import { useId, useState } from "react";
import { ICON } from "../components/ui/icons";
import { shareLink } from "../share/shareLink";
import { useDoc, useEditor } from "../store/store";
import { NAME_MAX_LENGTH, cleanName, findByName, freeName, saveDiagram } from "./library";
import type { SavedDiagram } from "./library";
import { askToKeep, updateLibrary, useLibrary } from "./useLibrary";
import "./library.css";

export interface SaveDiagramViewProps {
  name: string;
  /** What an empty name box saves as. */
  suggestion: string;
  /** The saved diagram this name would replace. */
  replaces: SavedDiagram | undefined;
  message: { kind: "ok" | "problem"; text: string } | undefined;
  onName: (name: string) => void;
  onSave: () => void;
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
      <button type="submit" className="btn-block library-save">
        <Save {...ICON} />
        <span>{replaces ? `Replace “${replaces.name}”` : "Save diagram"}</span>
      </button>
      <p className={message?.kind === "problem" ? "hint error" : "hint"} role="status">
        {message?.text ??
          "Kept in this browser only and listed under Open. Clearing the browser’s data removes it; a link from Share does not depend on this device."}
      </p>
    </form>
  );
}

/** The name last saved or opened, so that saving again offers to replace the same diagram. */
let lastName = "";
export function setLastName(name: string): void {
  lastName = name;
}

/** Saves the diagram in this browser under a name. */
export function SaveDiagram() {
  const doc = useDoc();
  const replaceDoc = useEditor((s) => s.replaceDoc);
  const items = useLibrary();
  // Typed text, or undefined to follow the diagram last opened or saved.
  const [typed, setTyped] = useState<string | undefined>(undefined);
  const [message, setMessage] = useState<SaveDiagramViewProps["message"]>(undefined);
  const name = typed ?? (findByName(items, lastName) ? lastName : "");
  const suggestion = freeName(items, "Diagram");

  const save = (): void => {
    const wanted = cleanName(name) || suggestion;
    void shareLink(doc, window.location.href).then(({ url, doc: kept, rounded }) => {
      const link = new URL(url).hash;
      const result = updateLibrary((storage) => saveDiagram(storage, wanted, link, Date.now()));
      if (!result.ok) {
        setMessage({ kind: "problem", text: result.problem });
        return;
      }
      askToKeep();
      setLastName(wanted);
      setTyped(undefined);
      setMessage({ kind: "ok", text: `Saved as “${wanted}”. It is in the list under Open.` });
      // As with Share: show exactly what was saved (positions are kept to 0.01 mm), so the
      // shot plays the same when it is opened again. One undo step, and none if nothing moved.
      if (rounded && useEditor.getState().history.present === doc) replaceDoc(kept);
    });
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
      }}
      onSave={save}
    />
  );
}
