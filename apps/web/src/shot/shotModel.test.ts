import { describe, expect, test } from "vitest";
import { SPEED_STOPS, powerWord, spinWords } from "./shotModel";

describe("the strike in words", () => {
  test("any speed has a name, the named ones their own", () => {
    for (const s of SPEED_STOPS) expect(powerWord(s.speedMps)).toBe(s.name);
    expect(powerWord(0.2)).toBe("Soft");
    expect(powerWord(1.2)).toBe("Medium");
    expect(powerWord(2.6)).toBe("Firm");
    expect(powerWord(10)).toBe("Break");
  });

  test("spin as a coach says it", () => {
    expect(spinWords(0, 0)).toBe("None: centre ball");
    expect(spinWords(0.02, -0.4)).toBe("Strong draw");
    expect(spinWords(-0.1, 0.2)).toBe("Follow, a touch of left side");
    expect(spinWords(0.25, 0)).toBe("Right side");
  });
});
