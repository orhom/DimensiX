import { saveRenderedImageToGallery } from "./utils/gallerySave";
const origClick = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  if (this.href && this.href.startsWith("data:image")) {
    saveRenderedImageToGallery(this.href, "DimensiX").then((ok) => {
      if (!ok) origClick.call(this);
    });
    return;
  }
  return origClick.call(this);
};
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);
