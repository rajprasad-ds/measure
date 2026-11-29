import React from "react";
import ReactDOM from "react-dom/client";
import { MotionConfig } from "motion/react";
import App from "./App";
import "./style.css";
import "./design-system/tokens.css";
import "./design-system/motion.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user" transition={{ duration: 0.22, ease: [0.22, 0.75, 0.25, 1] }}>
      <App />
    </MotionConfig>
  </React.StrictMode>
);

import "./design-system/app-shell.css";
