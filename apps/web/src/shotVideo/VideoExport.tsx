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
  | { kind: "ready"; url: string; summary: string; canShare: boolean }
  | { kind: "problem"; text: string };

export interface VideoExportViewProps {
  /** False without a shot to film. */
  hasShot: boolean;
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
          <button type="button" onClick={props.onCancel}>
            Cancel
          </button>
        </div>
      ) : (
        <button
          type="button"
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
          <video src={state.url} controls muted loop playsInline aria-label="The video made" />
          <div className="video-export-row">
            <button type="button" onClick={props.onDownload}>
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
                : "Add a shot to make a video of it."}
      </p>
    </section>
  );
}

function megabytes(bytes: number): string {
  const mb = bytes / 1e6;
  return mb < 0.1 ? "under 0.1 MB" : `${mb.toFixed(1)} MB`;
}

/** Saving the shot as a video file. Nothing leaves the browser unless the person sends it. */
export function VideoExport() {
  const doc = useDoc();
  const tuning = useTuning();
  const { scene, outcome, paths } = useSimulation(doc);
  const result = outcome.result;
  const [shape, setShape] = useState<VideoShape>("wide");
  const [rate, setRate] = useState(1);
  const [trails, setTrails] = useState(true);
  const [state, setState] = useState<VideoState>({ kind: "idle" });
  const file = useRef<File | undefined>(undefined);
  const running = useRef<AbortController | undefined>(undefined);

  // A video belongs to the diagram and the settings it was made from: any change stops the one
  // being made and puts a finished one away.
  useEffect(
    () => () => {
      running.current?.abort();
      running.current = undefined;
      file.current = undefined;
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

  const make = (): void => {
    if (!scene || !result || !paths) return;
    const controller = new AbortController();
    running.current = controller;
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
        setState({
          kind: "ready",
          url: URL.createObjectURL(made),
          summary: `${video.seconds.toFixed(1)} s, ${String(video.widthPx)} by ${String(video.heightPx)}, ${megabytes(made.size)}.`,
          canShare:
            typeof navigator.canShare === "function" && navigator.canShare({ files: [made] }),
        });
      },
      (e: unknown) => {
        if (running.current !== controller) return;
        running.current = undefined;
        setState(
          isCancelled(e)
            ? { kind: "idle" }
            : {
                kind: "problem",
                text: e instanceof Error ? e.message : "The video could not be made.",
              },
        );
      },
    );
  };

  return (
    <VideoExportView
      hasShot={result !== undefined}
      shape={shape}
      rate={rate}
      trails={trails}
      state={state}
      onShape={setShape}
      onRate={setRate}
      onTrails={setTrails}
      onMake={make}
      onCancel={() => {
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
