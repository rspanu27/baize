// The fonts, the tokens and the base styles come first, so that component styles (imported
// with the components) come after them and can refine them.
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./tokens.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { watchInstallPrompt } from "./pwa/install";
import { registerServiceWorker } from "./pwa/register";

watchInstallPrompt(window);
registerServiceWorker();

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
