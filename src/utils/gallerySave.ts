import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';

async function toBase64(input: string): Promise<string> {
  if (!input) return '';
  if (input.startsWith('data:')) {
    const idx = input.indexOf(',');
    return idx !== -1 ? input.slice(idx + 1) : '';
  }
  const res = await fetch(input);
  const blob = await res.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const out = typeof reader.result === 'string' ? reader.result : '';
      const idx = out.indexOf(',');
      resolve(idx !== -1 ? out.slice(idx + 1) : out);
    };
    reader.onerror = () => reject(reader.error || new Error('Read failed'));
    reader.readAsDataURL(blob);
  });
}

export async function saveRenderedImage(
  source: string,
  prefix = 'DimensiX'
): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || !source) return false;
  const fileName = `${prefix}-${Date.now()}.png`;
  try {
    const base64 = await toBase64(source);
    if (!base64) return false;
    await Filesystem.requestPermissions().catch(() => null);
    const targets: Array<{ path: string; directory: Directory }> = [
      { path: `Pictures/DimensiX/${fileName}`, directory: Directory.ExternalStorage },
      { path: `Download/DimensiX/${fileName}`, directory: Directory.ExternalStorage },
      { path: fileName, directory: Directory.Documents },
    ];
    for (const t of targets) {
      try {
        await Filesystem.writeFile({
          path: t.path,
          data: base64,
          directory: t.directory,
          recursive: true,
        });
        return true;
      } catch {
        // try next directory
      }
    }
    return false;
  } catch {
    return false;
  }
}
