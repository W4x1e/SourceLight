import React, { useSyncExternalStore } from "react";
import ReactDOM from "react-dom/client";
import { onLocaleChange, textVersion } from "../../src/i18n";
import App from "./App";
import { applyLanguage } from "./language";
import "./styles.css";

// The real system-bar insets on Android (MainActivity.kt), as CSS variables
// that styles.css folds into --safe-top and --safe-bottom; and how far in
// from each side the system's Back gesture starts, as --gesture-left and
// --gesture-right.
type InsetsBridge = { get(): string };
function applyInsets() {
  const bridge = (window as unknown as { SourceLightInsets?: InsetsBridge }).SourceLightInsets;
  if (!bridge) return;
  const [top = 0, bottom = 0, left = 0, right = 0] = bridge.get().split(",").map(Number);
  const root = document.documentElement.style;
  root.setProperty("--inset-top", `${top}px`);
  root.setProperty("--inset-bottom", `${bottom}px`);
  root.setProperty("--gesture-left", `${left}px`);
  root.setProperty("--gesture-right", `${right}px`);
}
applyInsets();
window.addEventListener("sourcelight-insets", applyInsets);
window.addEventListener("resize", applyInsets);

/** Re-renders everything when the language changes, as the desktop's does
 *  (src/main.tsx). */
function LocaleRoot() {
  useSyncExternalStore(onLocaleChange, textVersion);
  return <App />;
}

// The phone's own language unless one was chosen in the sync sheet, and the
// phone's still when it changes while the app runs.
window.addEventListener("languagechange", () => void applyLanguage());

void applyLanguage().finally(() => {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <LocaleRoot />
    </React.StrictMode>,
  );
});
