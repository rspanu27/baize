import { useSyncExternalStore } from "react";

/**
 * Installing Baize as an app. Chrome, Edge and Samsung Internet offer the page an install
 * prompt to show when it likes; iPhones and iPads do not, so there the person is told which menu
 * to use. Elsewhere nothing is shown.
 */

/** Chromium's event; not in TypeScript's DOM types. */
export interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

export type InstallOffer = "none" | "prompt" | "ios";

export interface Device {
  userAgent: string;
  maxTouchPoints: number;
  /** Already running as an installed app. */
  standalone: boolean;
}

export function installOffer(hasPrompt: boolean, device: Device): InstallOffer {
  if (device.standalone) return "none";
  if (hasPrompt) return "prompt";
  // An iPad says it is a Mac; no Mac has a touch screen.
  const ios =
    /iPhone|iPad|iPod/.test(device.userAgent) ||
    (/Macintosh/.test(device.userAgent) && device.maxTouchPoints > 1);
  return ios ? "ios" : "none";
}

let waiting: InstallPromptEvent | undefined;
const listeners = new Set<() => void>();

function set(event: InstallPromptEvent | undefined): void {
  waiting = event;
  for (const l of listeners) l();
}

/** Keeps the browser's install prompt for the button. Called once, before the page is drawn. */
export function watchInstallPrompt(target: Window): void {
  target.addEventListener("beforeinstallprompt", (e) => {
    // Stops the browser's own banner; the button in the panel's foot shows the prompt instead.
    e.preventDefault();
    set(e as InstallPromptEvent);
  });
  target.addEventListener("appinstalled", () => {
    set(undefined);
  });
}

/** Shows the kept prompt. It can be shown once; the browser gives a new one if it is declined. */
export async function install(): Promise<void> {
  const event = waiting;
  if (!event) return;
  set(undefined);
  await event.prompt();
}

function thisDevice(): Device {
  return {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: window.matchMedia("(display-mode: standalone)").matches,
  };
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export function useInstallOffer(): InstallOffer {
  return useSyncExternalStore(
    subscribe,
    () => installOffer(waiting !== undefined, thisDevice()),
    () => "none",
  );
}
