import type { DiagramDoc } from "../doc/types";

/**
 * Which saved diagram a document came from, so that saving again offers to replace that one and
 * no other. It is kept beside the document, not in it (it means nothing outside this browser),
 * and per document object, so undo and redo bring back the right answer with the document.
 */
const origins = new WeakMap<DiagramDoc, number>();

export function originOf(doc: DiagramDoc): number | undefined {
  return origins.get(doc);
}

export function setOrigin(doc: DiagramDoc, id: number | undefined): void {
  if (id === undefined) origins.delete(doc);
  else origins.set(doc, id);
}
