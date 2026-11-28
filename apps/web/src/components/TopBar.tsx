import type { ReactNode } from "react";
import { BrandMark } from "./BrandMark";
import { HistoryButtons } from "./HistoryButtons";
import { ShareButton } from "./ShareButton";
import "./TopBar.css";

/**
 * The bar across the top (docs/DESIGN.md, section 2): the mark and name, undo and redo, the
 * playback controls and Share. On a wide screen it is one line; on a narrower one the playback
 * controls move to a second line directly under the first.
 */
export function TopBar({ playBar }: { playBar: ReactNode }) {
  return (
    <header className="top-bar">
      <div className="top-brand">
        <BrandMark />
        <h1 className="top-wordmark">Baize</h1>
      </div>
      <div className="top-history">
        <HistoryButtons />
      </div>
      <div className="top-play">{playBar}</div>
      <div className="top-share">
        <ShareButton />
      </div>
    </header>
  );
}
