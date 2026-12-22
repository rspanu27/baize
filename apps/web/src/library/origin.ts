import type { DiagramDoc } from "../doc/types";

/**
 * Which saved diagram a document belongs to, so that saving again offers to replace that one and
 * no other. It is kept beside the documents, not in them (it means nothing outside this
 * browser). All the documents of one diagram, as it is edited, share one line; another diagram
 * on the table starts its own. So undo and redo bring back the right answer with the document,
 * and a save that finishes late marks the diagram it saved, not the one on the table by then.
 */
interface Line {
  savedId: number | undefined;
}

const lines = new WeakMap<DiagramDoc, Line>();

function lineOf(doc: DiagramDoc): Line {
  let line = lines.get(doc);
  if (!line) {
    line = { savedId: undefined };
    lines.set(doc, line);
  }
  return line;
}

/** `next` is `before` after an edit: the same diagram. */
export function sameDiagram(next: DiagramDoc, before: DiagramDoc): void {
  lines.set(next, lineOf(before));
}

export function originOf(doc: DiagramDoc): number | undefined {
  return lines.get(doc)?.savedId;
}

/** Sets it for the whole diagram: this document and those it was edited from and into. */
export function setOrigin(doc: DiagramDoc, id: number | undefined): void {
  lineOf(doc).savedId = id;
}
