import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';

function showToast(msg: string, isError = false) {
  try {
    const existing = document.getElementById('dimensix-export-toast');
    if (existing) existing.remove();
    const el = document.createElement('div');
    el.id = 'dimensix-export-toast';
    el.textContent = msg;
    el.style.cssText = [
      'position:fixed',
      'bottom:24px',
      'left:50%',
      'transform:translateX(-50%)',
      `background:${isError ? '#7f1d1d' : '#111827'}`,
      'color:#ffffff',
      'padding:10px 18px',
      'border-radius:10px',
      'font-size:14px',
      'font-weight:600',
      'z-index:999999',
      'box-shadow:0 8px 24px rgba(0,0,0,0.45)',
      'border:1px solid rgba(255,255,255,0.18)',
      'max-width:90vw',
      'text-align:center',
    ].join(';');
    document.body.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3200);
  } catch {
    // ignore UI toast error
  }
}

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
  if (!source) {
    showToast('تعذر العثور على الصورة للتصدير', true);
    return false;
  }

  const fileName = `${prefix}-${Date.now()}.png`;

  if (Capacitor.isNativePlatform()) {
    try {
      const base64 = await toBase64(source);
      if (!base64) {
        showToast('تعذر قراءة بيانات الصورة', true);
        return false;
      }

      await Filesystem.requestPermissions().catch(() => null);

      const targets: Array<{ path: string; directory: Directory }> = [
        { path: `Pictures/DimensiX/${fileName}`, directory: Directory.ExternalStorage },
        { path: `Download/DimensiX/${fileName}`, directory: Directory.ExternalStorage },
        { path: `DimensiX/${fileName}`, directory: Directory.Documents },
        { path: fileName, directory: Directory.Data },
      ];

      for (const t of targets) {
        try {
          await Filesystem.writeFile({
            path: t.path,
            data: base64,
            directory: t.directory,
            recursive: true,
          });
          showToast('تم تصدير الصورة', false);
          return true;
        } catch {
          // try next target directory
        }
      }

      showToast('فشل حفظ الصورة على الجهاز', true);
      return false;
    } catch {
      showToast('حدث خطأ أثناء تصدير الصورة', true);
      return false;
    }
  }

  try {
    const a = document.createElement('a');
    a.href = source;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast('تم تصدير الصورة', false);
    return true;
  } catch {
    showToast('تعذر تنزيل الصورة', true);
    return false;
  }
}
