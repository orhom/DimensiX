import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';

function dataUrlToBase64(dataUrl: string): string {
  const parts = dataUrl.split(',');
  return parts.length > 1 ? parts[1] : dataUrl;
}

export async function saveRenderedImageToGallery(
  dataUrl: string,
  fileNameBase = 'DimensiX-render'
): Promise<{ ok: boolean; path?: string; error?: string }> {
  const cleanName = `${fileNameBase}-${Date.now()}.png`;
  const base64Data = dataUrlToBase64(dataUrl);

  if (Capacitor.isNativePlatform()) {
    try {
      await Filesystem.requestPermissions().catch(() => null);
      const saved = await Filesystem.writeFile({
        path: `Pictures/DimensiX/${cleanName}`,
        data: base64Data,
        directory: Directory.ExternalStorage,
        recursive: true,
      });
      return { ok: true, path: saved.uri || `Pictures/DimensiX/${cleanName}` };
    } catch (err: any) {
      try {
        const fallback = await Filesystem.writeFile({
          path: cleanName,
          data: base64Data,
          directory: Directory.Documents,
          recursive: true,
        });
        return { ok: true, path: fallback.uri || cleanName };
      } catch (err2: any) {
        return { ok: false, error: err2?.message || err?.message || 'Save failed' };
      }
    }
  }

  try {
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = cleanName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return { ok: true, path: cleanName };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Download failed' };
  }
}
