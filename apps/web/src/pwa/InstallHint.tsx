import { Download } from "lucide-react";
import { ICON } from "../components/ui/icons";
import { install, useInstallOffer } from "./install";
import type { InstallOffer } from "./install";

export function InstallHintView({ offer }: { offer: InstallOffer }) {
  if (offer === "none") return null;
  if (offer === "ios") {
    return (
      <p>
        To keep Baize on your home screen, open the browser’s Share menu and choose “Add to Home
        Screen”. It then opens like an app and works offline.
      </p>
    );
  }
  return (
    <p>
      <button
        type="button"
        onClick={() => {
          // Declining is an answer, not an error; so is a prompt the browser withdrew.
          install().catch(() => undefined);
        }}
      >
        <Download {...ICON} />
        Install Baize
      </button>
    </p>
  );
}

/** At the foot of the side panel: how to put Baize on this device, where that is possible. */
export function InstallHint() {
  return <InstallHintView offer={useInstallOffer()} />;
}
