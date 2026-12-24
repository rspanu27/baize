import { usePlayKey, usePlayback } from "../sim/usePlayback";
import { useSimulation } from "../sim/useSimulation";
import { MyDiagrams } from "../library/MyDiagrams";
import { SaveDiagram } from "../library/SaveDiagram";
import { PhotoImport } from "../photo/PhotoImport";
import { InstallHint } from "../pwa/InstallHint";
import { useDoc, useEditor } from "../store/store";
import { ClipImport } from "../video/ClipImport";
import { EDITOR_ORIENTATION } from "../view/transform";
import { AimLayer, AimSurface } from "./AimLayer";
import { BallsLayer } from "./BallsLayer";
import "./Editor.css";
import { DebugPanel } from "./DebugPanel";
import { ExportPanel } from "./ExportPanel";
import { LookPanel } from "./LookPanel";
import { MeasureLayer } from "./MeasureLayer";
import { MeasurePanel } from "./MeasurePanel";
import { tabPanelId, toolForTab, usePanelTab } from "./panelTabs";
import type { PanelTabId } from "./panelTabs";
import { PathsLayer } from "./PathsLayer";
import { PLAY_BUTTON_ID, PlayBar } from "./PlayBar";
import { PlaybackLayer } from "./PlaybackLayer";
import { PlannerPanel } from "./PlannerPanel";
import { RouteLayer } from "./RouteLayer";
import { SetupPanel } from "./SetupPanel";
import { ShotPanel } from "./ShotPanel";
import { SidePanelView } from "./SidePanel";
import { TableView } from "./TableView";
import { Toolbar } from "./Toolbar";
import { TopBar } from "./TopBar";
import { WelcomeCard } from "../welcome/WelcomeCard";
import { useWelcome } from "../welcome/useWelcome";
import { VideoExport } from "../shotVideo/VideoExport";

/**
 * The editor shell (docs/DESIGN.md, section 2): the top bar with the playback controls, the
 * table, and the side panel in tabs. The page itself never scrolls: the table stays in view and
 * the panel scrolls on its own.
 *
 * The table is always drawn lengthways. On a phone held upright that is also the larger
 * drawing, because the table has the full width and the panel needs the height below it.
 */
export function Editor() {
  const doc = useDoc();
  const setShot = useEditor((s) => s.setShot);
  const continueFromShot = useEditor((s) => s.continueFromShot);
  const simulation = useSimulation(doc);
  const { scene, problems, paths, outcome } = simulation;
  const result = outcome.result;
  const playback = usePlayback(doc, result?.durationS ?? 0);
  const playingAt = result ? playback.t : undefined;
  usePlayKey(playback, result !== undefined);
  const welcome = useWelcome();
  const [tab, chooseTab] = usePanelTab();
  const setTab = (next: PanelTabId): void => {
    chooseTab(next);
    // A UI-state change only: the tool is not part of the document or its history.
    const { tool, setTool } = useEditor.getState();
    const nextTool = toolForTab(tool, next);
    if (nextTool !== tool) setTool(nextTool);
  };

  return (
    <div className="editor">
      <TopBar
        playBar={
          <PlayBar
            hasCueBall={scene?.balls.some((b) => b.kind === "cue") === true}
            hasShot={scene?.shot !== undefined}
            durationS={result?.durationS}
            playback={playback}
            onAddShot={() => {
              setShot({});
              // The shot's controls are where the next step is.
              setTab("shot");
            }}
            onContinue={() => {
              if (paths) continueFromShot(paths.finals);
            }}
          />
        }
      />
      <main className="editor-table">
        {scene ? (
          <div className="table-stage">
            <TableView scene={scene} orientation={EDITOR_ORIENTATION} style={doc.style}>
              {result && playingAt !== undefined ? (
                <>
                  <PathsLayer paths={paths} />
                  <PlaybackLayer scene={scene} result={result} t={playingAt} />
                  <MeasureLayer scene={scene} interactive={false} />
                </>
              ) : (
                <>
                  <AimSurface scene={scene} />
                  <PathsLayer paths={paths} />
                  <BallsLayer scene={scene} />
                  <RouteLayer scene={scene} />
                  <AimLayer scene={scene} result={result} />
                  <MeasureLayer scene={scene} interactive />
                </>
              )}
            </TableView>
          </div>
        ) : (
          <p className="editor-problem">This diagram cannot be shown.</p>
        )}
      </main>
      <SidePanelView
        tab={tab}
        onTab={setTab}
        problems={problems}
        notice={
          welcome.open ? (
            <WelcomeCard
              start={welcome.open}
              onClose={() => {
                welcome.close();
                // The card's button had the focus: go on to playing the shot, which the tips
                // speak of, or else to the open tab's panel.
                const next =
                  document.getElementById(PLAY_BUTTON_ID) ??
                  document.getElementById(tabPanelId(tab));
                next?.focus({ preventScroll: true });
              }}
            />
          ) : null
        }
        panels={{
          balls: <Toolbar />,
          shot: (
            <>
              <ShotPanel />
              <MeasurePanel />
            </>
          ),
          plan: <PlannerPanel />,
          table: <SetupPanel />,
          import: (
            <>
              <MyDiagrams />
              <PhotoImport />
              <ClipImport />
            </>
          ),
          export: (
            <>
              <SaveDiagram />
              <LookPanel />
              <ExportPanel />
              <VideoExport />
              <DebugPanel />
            </>
          ),
        }}
        footer={
          <>
            <InstallHint />
            {welcome.open ? null : (
              <p>
                <button type="button" onClick={welcome.show}>
                  Show the tips
                </button>
              </p>
            )}
            <p>
              Physics v2: throw, squirt, swerve and nap are modelled. The dashed yellow line is
              where the cue points; with side the ball leaves slightly off it, and the ghost ball
              shows where it really arrives.
            </p>
            <p>
              Baize is open source (MIT).{" "}
              <a href="./third-party-notices.txt" target="_blank" rel="noreferrer">
                Third-party notices
              </a>
            </p>
          </>
        }
      />
    </div>
  );
}
