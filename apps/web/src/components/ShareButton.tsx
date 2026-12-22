import { Copy, Share2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { docFromUrl, shareLink } from "../share/shareLink";
import { useDoc, useEditor } from "../store/store";
import { ICON } from "./ui/icons";

export type ShareStatus = { kind: "idle" | "ok" | "problem"; text: string };

export interface SharePopoverViewProps {
  id: string;
  status: ShareStatus;
  /** The last link made, shown so it can be copied by hand. */
  url: string | undefined;
  onCopy: () => void;
}

/**
 * What the Share button opens: the link, how it went, and copying it again. A non-modal dialog:
 * the page stays usable, and Escape or a tap outside closes it. How it went is shown here and
 * announced by the live region beside the button (`ShareStatusAnnouncer`), which is there even
 * when the popover is closed.
 */
export function SharePopoverView({ id, status, url, onCopy }: SharePopoverViewProps) {
  return (
    <div className="share-popover" id={id} role="dialog" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="section-heading">
        Share this diagram
      </h2>
      <p className="hint">
        The whole diagram is in the link. Nothing is uploaded; anyone with the link sees it.
      </p>
      {url !== undefined ? (
        <div className="field">
          <label htmlFor={`${id}-url`}>Link</label>
          <input
            id={`${id}-url`}
            type="text"
            className="share-url mono"
            readOnly
            value={url}
            onFocus={(e) => {
              e.currentTarget.select();
            }}
          />
        </div>
      ) : null}
      <p className={`share-status share-${status.kind}`}>{status.text}</p>
      <button type="button" className="btn-block" onClick={onCopy}>
        <Copy {...ICON} />
        Copy link
      </button>
    </div>
  );
}

/**
 * The one live region for Share's messages ("Link copied", "Opened the diagram from the link"),
 * always in the page and visually hidden, so a message is announced whether or not the popover
 * is open.
 */
export function ShareStatusAnnouncer({ status }: { status: ShareStatus }) {
  return (
    <p className="sr-only" role="status">
      {status.text}
    </p>
  );
}

/**
 * Share, the one primary button: it makes a link for the diagram, copies it and opens a small
 * popover saying so. It also opens the diagram carried by the page address, when the page
 * loads and whenever the hash changes (by hand, or with back and forward). The link is only
 * written to the address bar when it is asked for, so the history is not filled with every edit.
 */
export function ShareButton() {
  const doc = useDoc();
  const openDoc = useEditor((s) => s.openDoc);
  const replaceDoc = useEditor((s) => s.replaceDoc);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<ShareStatus>({ kind: "idle", text: "" });
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    const openFromAddress = (): void => {
      void docFromUrl(window.location.href).then((result) => {
        if (cancelled || !result) return;
        if (result.ok) {
          openDoc(result.doc);
          setStatus({ kind: "ok", text: "Opened the diagram from the link." });
        } else {
          setStatus({ kind: "problem", text: result.problem });
          // A link that cannot be opened is said where it can be seen.
          setOpen(true);
        }
      });
    };
    openFromAddress();
    window.addEventListener("hashchange", openFromAddress);
    return () => {
      cancelled = true;
      window.removeEventListener("hashchange", openFromAddress);
    };
  }, [openDoc]);

  // A click or tap outside closes the popover.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  const copy = (): void => {
    void shareLink(doc, window.location.href).then(async ({ url: link, doc: shared, rounded }) => {
      // The diagram was changed while the link was being made: that link is already out of date.
      if (useEditor.getState().history.present !== doc) return;
      // Show exactly what the link carries (one undo step), so both ends see the same shot.
      if (rounded) replaceDoc(shared, true);
      // Put the link in the address bar too, without adding a history entry.
      window.history.replaceState(null, "", link);
      setUrl(link);
      try {
        await navigator.clipboard.writeText(link);
        setStatus({ kind: "ok", text: "Link copied. Anyone with it sees this diagram." });
      } catch {
        setStatus({ kind: "ok", text: "Copy the link above to share it." });
      }
    });
  };

  return (
    <div
      className="share"
      ref={wrapRef}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className="btn-primary"
        // The label is hidden on short screens; the tooltip keeps the button's name visible.
        title="Share"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          if (open) {
            setOpen(false);
            return;
          }
          setOpen(true);
          copy();
        }}
      >
        <Share2 {...ICON} />
        <span className="share-label">Share</span>
      </button>
      <ShareStatusAnnouncer status={status} />
      {open ? <SharePopoverView id={id} status={status} url={url} onCopy={copy} /> : null}
    </div>
  );
}
