import type { TableSpec } from "@baize/tables";
import { findTable } from "@baize/vision";
import type { PhotoImage, TableCorners } from "@baize/vision";

/** The table alone on one frame of a clip, which may be cropped: its corners, if it is found. */
export function tableCorners(image: PhotoImage, table: TableSpec): TableCorners | undefined {
  return findTable(image, table, undefined, true)?.corners;
}
