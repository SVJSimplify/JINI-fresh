import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Theme } from "@astryxdesign/core/theme";
import { LayerProvider } from "@astryxdesign/core/Layer";
import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/source-serif-4";
import "@fontsource-variable/source-serif-4/wght-italic.css";
import "@fontsource/jetbrains-mono/400.css";
import "@astryxdesign/core/reset.css";
import "@astryxdesign/core/astryx.css";
import "@xyflow/react/dist/style.css";
import "./app.css";
import { App, useCoreLink } from "./App";
import { MotionConfig } from "motion/react";
import { LiveBar } from "./components/LiveBar";
import { startMotion, useMoves } from "./motion";
import { useLight } from "./look";
import { usePlace } from "./nav";
import { jiniTheme } from "./theme";

/** Messages stay clear of what is in use: the box you type in on Chat, the page's buttons elsewhere. */
function Layers({ children }: { children: ReactNode }) {
  const chat = usePlace() === "home";
  return <LayerProvider toast={{ position: chat ? "topEnd" : "bottomEnd", maxVisible: 3 }}>{children}</LayerProvider>;
}

/** The same app is loaded twice: as the main window, and as the small bar over other windows. */
const isBar = window.location.hash === "#live";
if (isBar) {
  document.documentElement.classList.add("is-live");
  document.documentElement.style.background = "transparent";
}

startMotion();

function Moving({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion={useMoves() ? "never" : "always"}>{children}</MotionConfig>;
}

function Bar() {
  useCoreLink();
  return <LiveBar />;
}

function Paint({ children }: { children: ReactNode }) {
  // Scroll bars, date fields and the like are drawn by the system, which only needs to know light or dark.
  return (
    <Theme theme={jiniTheme} mode={useLight() ? "light" : "dark"}>
      {children}
    </Theme>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Paint>
      <Moving>
        <Layers>{isBar ? <Bar /> : <App />}</Layers>
      </Moving>
    </Paint>
  </StrictMode>
);
