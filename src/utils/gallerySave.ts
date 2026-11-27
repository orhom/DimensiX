import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';

async function sourceToBase64(src: string): Promise<string> {
  if (src.startsWith('data:')) {
    const idx = src.indexOf(',');
    return idx !== -1 ? src.slice(idx + 1) : '';
  }
  const resp = await fetch(src);
  const blob = await resp.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const idx = res.indexOf(',');
      resolve(idx !== -1 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

export async function saveImageSourceToGallery(
  src: string,
  prefix = 'DimensiX'
): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || !src) return false;
  const fileName = `${prefix}-${Date.now()}.png`;
  try {
    const base64Data = await sourceToBase64(src);
    if (!base64Data) return false;
    await Filesystem.requestPermissions().catch(() => null);
    try {
      await Filesystem.writeFile({
        path: `Pictures/DimensiX/${fileName}`,
        data: base64Data,
        directory: Directory.ExternalStorage,
        recursive: true,
      });
      return true;
    } catch {
      await Filesystem.writeFile({
        path: `Download/DimensiX/${fileName}`,
        data: base64Data,
        directory: Directory.ExternalStorage,
        recursive: true,
      });
      return true;
    }
  } catch {
    return false;
  }
}
