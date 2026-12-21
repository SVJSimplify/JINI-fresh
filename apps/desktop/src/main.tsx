import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "@xyflow/react/dist/style.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource-variable/inter";
import "./styles.css";
import "./magic.css";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
