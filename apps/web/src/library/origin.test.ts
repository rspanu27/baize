import { beforeEach, describe, expect, test } from "vitest";
import { newDoc } from "../doc/resolve";
import { useEditor } from "../store/store";
import { originOf, setOrigin } from "./origin";

/** Which saved diagram the one on the table belongs to, as the editor's actions change it. */

const editor = () => useEditor.getState();
const origin = () => originOf(editor().history.present);

beforeEach(() => {
  editor().openDoc(newDoc("pool-9@1"));
  editor().addBall("cue", { x: 0.4, y: 0.6 });
  setOrigin(editor().history.present, 5);
});

describe("the saved diagram a document came from", () => {
  test("stays through edits, drags and a rounded copy", () => {
    editor().addBall("9", { x: 0.5, y: 1 });
    expect(origin()).toBe(5);
    const id = editor().history.present.balls[0]?.id ?? "";
    editor().placeBall(id, { x: 0.41, y: 0.6 }, "live");
    editor().placeBall(id, { x: 0.42, y: 0.6 }, "live");
    editor().endGesture();
    editor().setShot({});
    expect(origin()).toBe(5);
    editor().replaceDoc({ ...editor().history.present }, true);
    expect(origin()).toBe(5);
  });

  test("is forgotten when another diagram takes the table, and comes back with undo", () => {
    editor().replaceDoc(newDoc("snooker-12@1"));
    expect(origin()).toBeUndefined();
    editor().undo();
    expect(origin()).toBe(5);
    const cue = editor().history.present.balls[0]?.id ?? "";
    editor().continueFromShot([{ ballId: cue, position: { x: 0.7, y: 1.4 } }]);
    expect(origin()).toBeUndefined();
    editor().undo();
    expect(origin()).toBe(5);
    editor().clearBalls();
    expect(origin()).toBeUndefined();
    editor().undo();
    expect(origin()).toBe(5);
    editor().redo();
    expect(origin()).toBeUndefined();
  });

  test("is forgotten when a link is opened", () => {
    editor().openDoc(newDoc("snooker-12@1"));
    editor().addBall("cue", { x: 0.4, y: 0.6 });
    expect(origin()).toBeUndefined();
  });

  test("a save that finishes late marks the diagram it saved, with its edits, and no other", () => {
    const saved = editor().history.present;
    editor().addBall("9", { x: 0.5, y: 1 });
    editor().replaceDoc(newDoc("snooker-12@1"));
    setOrigin(saved, 8);
    expect(origin()).toBeUndefined();
    editor().undo();
    expect(origin()).toBe(8);
    editor().undo();
    expect(origin()).toBe(8);
  });
});
