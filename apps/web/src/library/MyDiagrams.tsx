import { Check, Pencil, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ICON } from "../components/ui/icons";
import { docFromHash } from "../doc/codec";
import { useEditor } from "../store/store";
import { NAME_MAX_LENGTH, deleteDiagram, renameDiagram, restoreDiagram } from "./library";
import type { SavedDiagram } from "./library";
import { setOrigin } from "./origin";
import { updateLibrary, useLibrary } from "./useLibrary";
import "./library.css";

export interface MyDiagramsViewProps {
  items: readonly SavedDiagram[];
  /** The diagram whose name is being changed, and the text so far. */
  renaming: { id: number; name: string } | undefined;
  message: { kind: "ok" | "problem"; text: string } | undefined;
  /** Why some saved diagrams are missing from the list. */
  problem?: string | undefined;
  /** The diagram just deleted, which Undo brings back. */
  deleted: SavedDiagram | undefined;
  onOpen: (d: SavedDiagram) => void;
  onRename: (d: SavedDiagram) => void;
  onRenameText: (name: string) => void;
  onRenameDone: () => void;
  onRenameCancel: () => void;
  onDelete: (d: SavedDiagram) => void;
  onUndo: () => void;
}

const day = (ms: number): string =>
  new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

const openId = (id: number): string => `library-open-${String(id)}`;
const renameId = (id: number): string => `library-rename-${String(id)}`;

/** The list of saved diagrams: open, rename, delete (with undo). */
export function MyDiagramsView(props: MyDiagramsViewProps) {
  const { items, renaming, message } = props;
  return (
    <section className="library-panel">
      <h2>My diagrams</h2>
      {props.problem === undefined ? null : <p className="hint error">{props.problem}</p>}
      {items.length === 0 && props.problem !== undefined ? null : items.length === 0 ? (
        <p className="hint">Nothing saved yet. Save a diagram from the Save tab to find it here.</p>
      ) : (
        <ul className="library-list">
          {items.map((d) =>
            renaming?.id === d.id ? (
              <li key={d.id}>
                <form
                  className="library-row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    props.onRenameDone();
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== "Escape") return;
                    e.stopPropagation();
                    props.onRenameCancel();
                  }}
                >
                  <input
                    type="text"
                    aria-label={`New name for ${d.name}`}
                    maxLength={NAME_MAX_LENGTH}
                    autoComplete="off"
                    autoFocus
                    value={renaming.name}
                    onChange={(e) => {
                      props.onRenameText(e.target.value);
                    }}
                  />
                  <button type="submit" className="btn-ghost btn-icon" aria-label="Keep the name">
                    <Check {...ICON} />
                  </button>
                  <button
                    type="button"
                    className="btn-ghost btn-icon"
                    aria-label="Cancel renaming"
                    onClick={props.onRenameCancel}
                  >
                    <X {...ICON} />
                  </button>
                </form>
              </li>
            ) : (
              <li key={d.id} className="library-row">
                <button
                  type="button"
                  id={openId(d.id)}
                  className="library-open"
                  aria-label={`Open ${d.name}`}
                  onClick={() => {
                    props.onOpen(d);
                  }}
                >
                  <span className="library-name">{d.name}</span>
                  <span className="library-date">{day(d.savedAt)}</span>
                </button>
                <button
                  type="button"
                  id={renameId(d.id)}
                  className="btn-ghost btn-icon"
                  aria-label={`Rename ${d.name}`}
                  title="Rename"
                  onClick={() => {
                    props.onRename(d);
                  }}
                >
                  <Pencil {...ICON} />
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-icon"
                  aria-label={`Delete ${d.name}`}
                  title="Delete"
                  onClick={() => {
                    props.onDelete(d);
                  }}
                >
                  <Trash2 {...ICON} />
                </button>
              </li>
            ),
          )}
        </ul>
      )}
      <div className="library-message">
        <p className={message?.kind === "problem" ? "hint error" : "hint"} role="status">
          {message?.text ?? ""}
        </p>
        {props.deleted ? (
          // The Delete button that had the focus is gone with its row. A new button for each
          // diagram, so that it takes the focus each time.
          <button key={props.deleted.id} type="button" autoFocus onClick={props.onUndo}>
            Undo
          </button>
        ) : null}
      </div>
    </section>
  );
}

export function MyDiagrams() {
  const { items, problem } = useLibrary();
  const replaceDoc = useEditor((s) => s.replaceDoc);
  const [renaming, setRenaming] = useState<MyDiagramsViewProps["renaming"]>(undefined);
  const [message, setMessage] = useState<MyDiagramsViewProps["message"]>(undefined);
  const [deleted, setDeleted] = useState<SavedDiagram | undefined>(undefined);

  // What takes the focus once it is on the page, when the control that had it goes away.
  const focusNext = useRef<string | undefined>(undefined);
  useEffect(() => {
    const target = focusNext.current && document.getElementById(focusNext.current);
    if (!target) return;
    focusNext.current = undefined;
    target.focus();
  });

  const report = (ok: string, problem: string | undefined): boolean => {
    setMessage(
      problem === undefined ? { kind: "ok", text: ok } : { kind: "problem", text: problem },
    );
    return problem === undefined;
  };

  return (
    <MyDiagramsView
      items={items}
      renaming={renaming}
      message={message}
      problem={problem}
      deleted={deleted}
      onOpen={(d) => {
        setDeleted(undefined);
        void docFromHash(d.link).then((result) => {
          if (result?.ok) {
            // One undo step, so opening one never loses what was on the table.
            replaceDoc(result.doc);
            setOrigin(result.doc, d.id);
            report(`Opened “${d.name}”. Undo brings back the diagram before it.`, undefined);
          } else {
            report("", `“${d.name}” cannot be opened. ${result?.problem ?? ""}`.trim());
          }
        });
      }}
      onRename={(d) => {
        setMessage(undefined);
        setDeleted(undefined);
        setRenaming({ id: d.id, name: d.name });
      }}
      onRenameText={(name) => {
        setRenaming((r) => r && { ...r, name });
      }}
      onRenameCancel={() => {
        if (renaming) focusNext.current = renameId(renaming.id);
        setRenaming(undefined);
        setMessage(undefined);
      }}
      onRenameDone={() => {
        if (!renaming) return;
        const result = updateLibrary((s) => renameDiagram(s, renaming.id, renaming.name));
        if (report("Renamed.", result.ok ? undefined : result.problem)) {
          focusNext.current = renameId(renaming.id);
          setRenaming(undefined);
        }
      }}
      onDelete={(d) => {
        const result = updateLibrary((s) => deleteDiagram(s, d.id));
        setDeleted(result.ok ? d : undefined);
        report(`Deleted “${d.name}”.`, result.ok ? undefined : result.problem);
      }}
      onUndo={() => {
        if (!deleted) return;
        const result = updateLibrary((s) => restoreDiagram(s, deleted));
        if (report(`“${deleted.name}” is back.`, result.ok ? undefined : result.problem)) {
          if (result.ok && result.saved) focusNext.current = openId(result.saved.id);
          setDeleted(undefined);
        }
      }}
    />
  );
}
