import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';

function dataUrlToBase64(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx !== -1 ? dataUrl.slice(idx + 1) : dataUrl;
}

export async function saveRenderedImageToGallery(
  dataUrl: string,
  prefix = 'DimensiX'
): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  const fileName = `${prefix}-${Date.now()}.png`;
  const base64Data = dataUrlToBase64(dataUrl);
  try {
    await Filesystem.requestPermissions().catch(() => null);
    await Filesystem.writeFile({
      path: `Pictures/DimensiX/${fileName}`,
      data: base64Data,
      directory: Directory.ExternalStorage,
      recursive: true,
    });
    return true;
  } catch {
    try {
      await Filesystem.writeFile({
        path: fileName,
        data: base64Data,
        directory: Directory.Documents,
        recursive: true,
      });
      return true;
    } catch {
      return false;
    }
  }
}
