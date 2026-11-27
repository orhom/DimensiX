import { exportCurrentRenderToGallery } from "./utils/gallerySave";

document.addEventListener(
  "click",
  (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    const btn = target.closest("button, [role='button'], a");
    if (!btn) return;
    const text = (btn.textContent || "").trim();
    if (text.includes("حفظ الصورة") || text.includes("PNG")) {
      setTimeout(() => {
        exportCurrentRenderToGallery();
      }, 150);
    }
  },
  true
);

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
