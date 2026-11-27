import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';

export function showExportToast(message: string, isError = false) {
  try {
    const old = document.getElementById('dimensix-toast');
    if (old) old.remove();
    const toast = document.createElement('div');
    toast.id = 'dimensix-toast';
    toast.textContent = message;
    toast.style.cssText = [
      'position:fixed',
      'bottom:22px',
      'left:50%',
      'transform:translateX(-50%)',
      `background:${isError ? '#991b1b' : '#0f172a'}`,
      'color:#ffffff',
      'padding:10px 16px',
      'border-radius:10px',
      'font-size:13px',
      'font-weight:700',
      'z-index:2147483647',
      'box-shadow:0 8px 24px rgba(0,0,0,0.5)',
      'border:1px solid rgba(255,255,255,0.2)',
      'pointer-events:none',
      'max-width:92vw',
      'text-align:center',
    ].join(';');
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 4000);
  } catch {
    // ignore toast error
  }
}

function extractBase64(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx !== -1 ? dataUrl.slice(idx + 1) : '';
}

function capturePreviewDataUrl(): string {
  const imgs = Array.from(document.querySelectorAll('img'));
  for (let i = imgs.length - 1; i >= 0; i--) {
    const src = imgs[i].currentSrc || imgs[i].src || '';
    if (src.startsWith('data:image')) return src;
  }
  const canvases = Array.from(document.querySelectorAll('canvas'));
  for (let i = canvases.length - 1; i >= 0; i--) {
    try {
      const c = canvases[i];
      if (c.width > 0 && c.height > 0) {
        const url = c.toDataURL('image/png');
        if (url && url.startsWith('data:image/png;base64,')) return url;
      }
    } catch {
      // try next canvas
    }
  }
  return '';
}

function fallbackBrowserDownload(dataUrl: string, fileName: string): boolean {
  try {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showExportToast('تم تصدير الصورة', false);
    return true;
  } catch {
    return false;
  }
}

export async function exportCurrentRenderToGallery(explicitDataUrl?: string): Promise<boolean> {
  const dataUrl = explicitDataUrl && explicitDataUrl.startsWith('data:image')
    ? explicitDataUrl
    : capturePreviewDataUrl();

  if (!dataUrl) {
    showExportToast('تعذر التقاط الصورة للتصدير', true);
    return false;
  }

  const base64 = extractBase64(dataUrl);
  if (!base64) {
    showExportToast('بيانات الصورة غير صالحة', true);
    return false;
  }

  const fileName = `DimensiX-${Date.now()}.png`;

  if (Capacitor.isNativePlatform()) {
    try {
      await Filesystem.requestPermissions().catch(() => null);
      const locations: Array<{ path: string; directory: Directory }> = [
        { path: `Pictures/DimensiX/${fileName}`, directory: Directory.ExternalStorage },
        { path: `Download/DimensiX/${fileName}`, directory: Directory.ExternalStorage },
        { path: `DimensiX/${fileName}`, directory: Directory.External },
        { path: `DimensiX/${fileName}`, directory: Directory.Documents },
        { path: fileName, directory: Directory.Data },
        { path: fileName, directory: Directory.Cache },
      ];
      for (const loc of locations) {
        try {
          await Filesystem.writeFile({
            path: loc.path,
            data: base64,
            directory: loc.directory,
            recursive: true,
          });
          showExportToast('تم تصدير الصورة', false);
          return true;
        } catch {
          // try next location
        }
      }
      if (fallbackBrowserDownload(dataUrl, fileName)) {
        return true;
      }
      showExportToast('فشل حفظ الصورة على الجهاز', true);
      return false;
    } catch {
      if (fallbackBrowserDownload(dataUrl, fileName)) {
        return true;
      }
      showExportToast('خطأ أثناء حفظ الصورة', true);
      return false;
    }
  }

  if (fallbackBrowserDownload(dataUrl, fileName)) {
    return true;
  }
  showExportToast('تعذر تنزيل الصورة', true);
  return false;
}
