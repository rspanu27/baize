import { Redo2, Undo2 } from "lucide-react";
import { useEffect } from "react";
import { canRedo, canUndo } from "../store/history";
import { useEditor } from "../store/store";
import { historyShortcut, isTypingTarget } from "./ToolbarModel";
import { ICON } from "./ui/icons";

export interface HistoryButtonsViewProps {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** On macOS and iOS the tooltips name the Command key. */
  apple?: boolean;
}

/** What `isApplePlatform` reads from `navigator`. */
export interface PlatformInfo {
  platform?: string;
  userAgentData?: { platform?: string };
}

/** True on macOS, iOS and iPadOS, where the shortcuts use the Command key. */
export function isApplePlatform(nav: PlatformInfo | undefined): boolean {
  const platform = nav?.userAgentData?.platform || nav?.platform || "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/** The tooltips of Undo and Redo, with the shortcut as the platform writes it. */
export function historyTitles(apple: boolean): { undo: string; redo: string } {
  return apple
    ? { undo: "Undo (⌘Z)", redo: "Redo (⇧⌘Z)" }
    : { undo: "Undo (Ctrl+Z)", redo: "Redo (Ctrl+Shift+Z)" };
}

/** Undo and Redo as icon buttons; their names are for screen readers and tooltips. */
export function HistoryButtonsView(props: HistoryButtonsViewProps) {
  const titles = historyTitles(props.apple === true);
  return (
    <div className="history" role="group" aria-label="History">
      <button
        type="button"
        className="btn-ghost btn-icon"
        aria-label="Undo"
        title={titles.undo}
        aria-keyshortcuts="Control+Z Meta+Z"
        onClick={props.onUndo}
        disabled={!props.canUndo}
      >
        <Undo2 {...ICON} />
      </button>
      <button
        type="button"
        className="btn-ghost btn-icon"
        aria-label="Redo"
        title={titles.redo}
        aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
        onClick={props.onRedo}
        disabled={!props.canRedo}
      >
        <Redo2 {...ICON} />
      </button>
    </div>
  );
}

/** Undo and redo, wired to the store, with Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z (and Ctrl+Y). */
export function HistoryButtons() {
  const history = useEditor((s) => s.history);
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target as { tagName?: string; isContentEditable?: boolean } | null)) {
        return;
      }
      const action = historyShortcut(e);
      if (!action) return;
      e.preventDefault();
      (action === "undo" ? undo : redo)();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [undo, redo]);

  return (
    <HistoryButtonsView
      canUndo={canUndo(history)}
      canRedo={canRedo(history)}
      onUndo={undo}
      onRedo={redo}
      apple={isApplePlatform(typeof navigator === "undefined" ? undefined : navigator)}
    />
  );
}
