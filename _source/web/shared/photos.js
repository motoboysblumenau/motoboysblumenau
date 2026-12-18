// Comprime a foto para caber no Firestore (limite de 1 MB por documento).
export async function compressPhoto(file) {
  const bitmap = await createImageBitmap(file);
  try {
    let maxSide = 1280;
    let quality = 0.72;
    for (let attempt = 0; attempt < 6; attempt++) {
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', quality);
      if (url.length < 700_000) return url;
      maxSide = Math.round(maxSide * 0.8);
      quality = Math.max(0.5, quality - 0.06);
    }
    throw new Error('Foto muito grande');
  } finally {
    bitmap.close?.();
  }
}

// Abre a câmera (no APK o Android abre a câmera traseira direto).
export function pickPhoto() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.setAttribute('capture', 'environment');
    input.addEventListener('change', () => resolve(input.files?.[0] || null), { once: true });
    input.click();
  });
}
