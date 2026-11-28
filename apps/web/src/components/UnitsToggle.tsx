import type { UnitSystem } from "../units/units";
import { Segmented } from "./ui/Segmented";

const OPTIONS: readonly { value: UnitSystem; label: string }[] = [
  { value: "metric", label: "Metric" },
  { value: "imperial", label: "Imperial" },
];

interface Props {
  value: UnitSystem;
  onChange: (system: UnitSystem) => void;
}

/** Metric / Imperial. Changes how lengths are shown, never the document. */
export function UnitsToggle({ value, onChange }: Props) {
  return <Segmented label="Units" options={OPTIONS} value={value} onChange={onChange} />;
}
