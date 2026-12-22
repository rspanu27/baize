import { newDoc } from "../doc/resolve";
import type { DiagramDoc } from "../doc/types";

/**
 * The shot shown to someone new: pot the 3 in the far corner and bring the cue ball back off two
 * cushions for the 9 in the middle pocket. Found by searching with the editor's own physics;
 * example.test.ts checks that it still does what it says.
 */
export function exampleDoc(): DiagramDoc {
  return {
    ...newDoc("pool-9@1"),
    balls: [
      { id: "b1", kind: "cue", x: 0.35, y: 0.9 },
      { id: "b2", kind: "3", x: 1, y: 2.15 },
      { id: "b3", kind: "9", x: 0.4, y: 1.29 },
    ],
    shot: {
      cueBallId: "b1",
      aimAngleRad: 1.0744,
      tipOffset: { side: 0.3, vertical: 0.25 },
      speedMps: 2.8,
    },
    style: { caption: "Pot the 3, come back off two cushions for the 9" },
  };
}
