import { Clapperboard, Download, Share2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Segmented } from "../components/ui/Segmented";
import { ICON } from "../components/ui/icons";
import { download, exportFileName } from "../export/exportDiagram";
import { isTuned, useTuning } from "../sim/tuning";
import { useSimulation } from "../sim/useSimulation";
import { useDoc } from "../store/store";
import { isCancelled, makeShotVideo } from "./shotVideo";
import type { VideoShape } from "./timeline";
import "./VideoExport.css";

const SHAPES: readonly { value: VideoShape; label: string }[] = [
  { value: "wide", label: "Wide" },
  { value: "tall", label: "Tall (phone)" },
];

const RATES: readonly { value: number; label: string; name: string }[] = [
  { value: 1, label: "Real time", name: "Real time" },
  { value: 0.5, label: "Half", name: "Half speed" },
  { value: 0.25, label: "Quarter", name: "Quarter speed" },
];

export type VideoState =
  | { kind: "idle" }
  | { kind: "working"; done: number; total: number }
  | {
      kind: "ready";
      url: string;
      widthPx: number;
      heightPx: number;
      summary: string;
      canShare: boolean;
    }
  | { kind: "problem"; text: string };

const MAKE_ID = "shot-video-make";
const CANCEL_ID = "shot-video-cancel";
const DOWNLOAD_ID = "shot-video-download";

export interface VideoExportViewProps {
  /** False without a shot to film. */
  hasShot: boolean;
  /** Why there is none, when a shot was set up but cannot be played. */
  problem?: string | undefined;
  shape: VideoShape;
  rate: number;
  trails: boolean;
  state: VideoState;
  onShape: (shape: VideoShape) => void;
  onRate: (rate: number) => void;
  onTrails: (trails: boolean) => void;
  onMake: () => void;
  onCancel: () => void;
  onDownload: () => void;
  onShare: () => void;
}

export function VideoExportView(props: VideoExportViewProps) {
  const id = useId();
  const { state } = props;
  const working = state.kind === "working";
  return (
    <section className="video-export">
      <h2>Save as a video</h2>
      <div className="field">
        <span className="field-label" id={`${id}-shape`}>
          Shape
        </span>
        <Segmented<VideoShape>
          labelledBy={`${id}-shape`}
          options={SHAPES}
          value={props.shape}
          disabled={working}
          onChange={props.onShape}
        />
      </div>
      <div className="field">
        <span className="field-label" id={`${id}-rate`}>
          Speed
        </span>
        <Segmented<number>
          labelledBy={`${id}-rate`}
          options={RATES}
          value={props.rate}
          disabled={working}
          onChange={props.onRate}
        />
      </div>
      <label className="check">
        <input
          type="checkbox"
          checked={props.trails}
          disabled={working}
          onChange={(e) => {
            props.onTrails(e.target.checked);
          }}
        />
        Draw the paths as the balls move
      </label>
      {working ? (
        <div className="video-export-row">
          <progress
            aria-label="Making the video"
            value={state.done}
            max={Math.max(1, state.total)}
          />
          <button type="button" id={CANCEL_ID} onClick={props.onCancel}>
            Cancel
          </button>
        </div>
      ) : (
        <button
          type="button"
          id={MAKE_ID}
          className="btn-block"
          disabled={!props.hasShot}
          onClick={props.onMake}
        >
          <Clapperboard {...ICON} />
          Make video
        </button>
      )}
      {state.kind === "ready" ? (
        <>
          {/* With its size known, the page does not jump when the file has loaded. */}
          <video
            src={state.url}
            width={state.widthPx}
            height={state.heightPx}
            controls
            muted
            loop
            playsInline
            aria-label="The video made"
          />
          <div className="video-export-row">
            <button type="button" id={DOWNLOAD_ID} onClick={props.onDownload}>
              <Download {...ICON} />
              Download video
            </button>
            {state.canShare ? (
              <button type="button" onClick={props.onShare}>
                <Share2 {...ICON} />
                Send to an app
              </button>
            ) : null}
          </div>
        </>
      ) : null}
      <p
        className={state.kind === "problem" ? "hint error" : "hint"}
        role={state.kind === "problem" ? "alert" : "status"}
      >
        {state.kind === "problem"
          ? state.text
          : state.kind === "ready"
            ? state.summary
            : working
              ? "Making the video. Keep this page open."
              : props.hasShot
                ? "The shot as it plays, with the look chosen above. Made on this device."
                : (props.problem ?? "Add a shot to make a video of it.")}
      </p>
    </section>
  );
}

/** What went wrong, for people: the encoder's own errors say nothing to anyone else. */
export function videoProblem(e: unknown): string {
  return e instanceof Error && e.name === "ClipError"
    ? e.message
    : "The video could not be made. Try the other shape or a faster speed, or a recent Chrome, Edge, Firefox or Safari on a computer.";
}

function megabytes(bytes: number): string {
  const mb = bytes / 1e6;
  return mb < 0.1 ? "under 0.1 MB" : `${mb.toFixed(1)} MB`;
}

/** Saving the shot as a video file. Nothing leaves the browser unless the person sends it. */
export function VideoExport() {
  const doc = useDoc();
  const tuning = useTuning();
  const { scene, outcome, paths, problems } = useSimulation(doc);
  const result = outcome.result;
  const [shape, setShape] = useState<VideoShape>("wide");
  const [rate, setRate] = useState(1);
  const [trails, setTrails] = useState(true);
  const [state, setState] = useState<VideoState>({ kind: "idle" });
  const file = useRef<File | undefined>(undefined);
  const running = useRef<AbortController | undefined>(undefined);
  /** The button to focus once it is on the page. */
  const focusNext = useRef<string | undefined>(undefined);

  // A video belongs to the diagram and the settings it was made from: any change stops the one
  // being made and puts a finished one away.
  useEffect(
    () => () => {
      running.current?.abort();
      running.current = undefined;
      file.current = undefined;
      // Undo from the keyboard takes away the button that has the focus.
      const at = document.activeElement?.id;
      if (at === CANCEL_ID || at === DOWNLOAD_ID) focusNext.current = MAKE_ID;
      setState({ kind: "idle" });
    },
    [doc, tuning, shape, rate, trails],
  );
  const url = state.kind === "ready" ? state.url : undefined;
  useEffect(
    () => () => {
      if (url !== undefined) URL.revokeObjectURL(url);
    },
    [url],
  );

  // The buttons take each other's place. The focus goes along only when one of them had it: by
  // the time a video is ready, the person may be doing something else.
  useEffect(() => {
    const target = focusNext.current && document.getElementById(focusNext.current);
    if (!target) return;
    focusNext.current = undefined;
    // Without a shot Make video is off and cannot have the focus: the panel then does.
    const usable = target.matches(":disabled")
      ? target.closest<HTMLElement>("[role=tabpanel]")
      : target;
    usable?.focus({ preventScroll: true });
    // The new video may have pushed its Download button out of view.
    if (target.id === DOWNLOAD_ID) target.scrollIntoView({ block: "nearest" });
  });
  const moveFocus = (from: string, to: string): void => {
    if (document.activeElement?.id === from) focusNext.current = to;
  };

  const make = (): void => {
    if (!scene || !result || !paths) return;
    const controller = new AbortController();
    running.current = controller;
    moveFocus(MAKE_ID, CANCEL_ID);
    setState({ kind: "working", done: 0, total: 1 });
    makeShotVideo({
      scene,
      result,
      paths,
      style: doc.style,
      tuned: isTuned(tuning),
      shape,
      rate,
      trails,
      signal: controller.signal,
      onProgress: (done, total) => {
        if (running.current === controller) setState({ kind: "working", done, total });
      },
    }).then(
      (video) => {
        if (running.current !== controller) return;
        running.current = undefined;
        const date = new Date().toISOString().slice(0, 10);
        const name = exportFileName(scene.table.name, date, video.format);
        const made = new File([video.blob], name, { type: video.blob.type });
        file.current = made;
        // Not to Make video, which would put this one away.
        moveFocus(CANCEL_ID, DOWNLOAD_ID);
        setState({
          kind: "ready",
          url: URL.createObjectURL(made),
          widthPx: video.widthPx,
          heightPx: video.heightPx,
          summary: `${video.seconds.toFixed(1)} s, ${String(video.widthPx)} by ${String(video.heightPx)}, ${megabytes(made.size)}.`,
          canShare:
            typeof navigator.canShare === "function" && navigator.canShare({ files: [made] }),
        });
      },
      (e: unknown) => {
        if (running.current !== controller) return;
        running.current = undefined;
        moveFocus(CANCEL_ID, MAKE_ID);
        setState(isCancelled(e) ? { kind: "idle" } : { kind: "problem", text: videoProblem(e) });
      },
    );
  };

  return (
    <VideoExportView
      hasShot={result !== undefined}
      problem={problems[0]}
      shape={shape}
      rate={rate}
      trails={trails}
      state={state}
      onShape={setShape}
      onRate={setRate}
      onTrails={setTrails}
      onMake={make}
      onCancel={() => {
        moveFocus(CANCEL_ID, MAKE_ID);
        running.current?.abort();
        running.current = undefined;
        setState({ kind: "idle" });
      }}
      onDownload={() => {
        if (file.current) download(file.current, file.current.name);
      }}
      onShare={() => {
        // Closing the phone's own share sheet is an answer, not an error.
        if (file.current) navigator.share({ files: [file.current] }).catch(() => undefined);
      }}
    />
  );
}
