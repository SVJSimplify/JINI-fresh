import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "@xyflow/react/dist/style.css";
import "@fontsource/rajdhani/500.css";
import "@fontsource/rajdhani/600.css";
import "@fontsource/rajdhani/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/600.css";
import "@fontsource-variable/inter";
import "@fontsource-variable/sora";
import "./styles.css";
import "./magic.css";

// Buttons light up where the pointer is (see .btn::after in magic.css).
document.addEventListener("pointermove", (e) => {
  const b = (e.target as Element | null)?.closest?.(".btn") as HTMLElement | null;
  if (!b) return;
  const r = b.getBoundingClientRect();
  b.style.setProperty("--mx", `${e.clientX - r.left}px`);
  b.style.setProperty("--my", `${e.clientY - r.top}px`);
});

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
