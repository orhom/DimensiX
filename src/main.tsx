import { saveImageSourceToGallery } from "./utils/gallerySave";

const origClick = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  const href = this.href || "";
  if (href.startsWith("data:image") || href.startsWith("blob:")) {
    saveImageSourceToGallery(href, "DimensiX").then((ok) => {
      if (!ok) origClick.call(this);
    });
    return;
  }
  return origClick.call(this);
};

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
