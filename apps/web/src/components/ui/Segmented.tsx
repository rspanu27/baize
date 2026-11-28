import type { ReactNode } from "react";

export interface SegmentedOption<T> {
  value: T;
  /** What the segment shows. */
  label: ReactNode;
  /** The accessible name, when the label is a short form of it ("0.5×" for "Half speed"). */
  name?: string;
  title?: string;
}

export type SegmentedProps<T> = {
  options: readonly SegmentedOption<T>[];
  value: T | undefined;
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
} & ({ label: string; labelledBy?: undefined } | { labelledBy: string; label?: undefined });

/**
 * Two to four choices that all fit side by side (docs/DESIGN.md, section 3). A group of toggle
 * buttons: each says whether it is the one chosen (aria-pressed), and the group has a name.
 * Choosing the chosen one again does nothing.
 */
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  disabled,
  className,
  label,
  labelledBy,
}: SegmentedProps<T>) {
  return (
    <div
      className={className ? `segmented ${className}` : "segmented"}
      role="group"
      aria-label={label}
      aria-labelledby={labelledBy}
    >
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={o.value === value}
          aria-label={o.name}
          title={o.title}
          disabled={disabled}
          onClick={() => {
            if (o.value !== value) onChange(o.value);
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
