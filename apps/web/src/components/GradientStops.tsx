import type { Stop } from "../view/realism";

/** The `<stop>`s of a gradient. */
export function GradientStops({ stops }: { stops: readonly Stop[] }) {
  return (
    <>
      {stops.map((s) => (
        <stop key={s.offset} offset={s.offset} stopColor={s.colour} stopOpacity={s.opacity} />
      ))}
    </>
  );
}
