/** Optional native decoder; no image leaves the browser. */
type Detector = {
  detect: (source: ImageBitmap | HTMLVideoElement) => Promise<{ rawValue: string }[]>;
};
type DetectorClass = {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats: () => Promise<string[]>;
};
export async function qrDetector(): Promise<Detector> {
  const constructor = (globalThis as typeof globalThis & { BarcodeDetector?: DetectorClass })
    .BarcodeDetector;
  if (!constructor || !(await constructor.getSupportedFormats()).includes('qr_code'))
    throw new Error('This browser cannot decode QR images. Paste QR text or choose a demo sample.');
  return new constructor({ formats: ['qr_code'] });
}
export async function importQr(file: File): Promise<string> {
  if (file.type === 'text/plain' || file.name.toLowerCase().endsWith('.txt')) {
    if (file.size > 1024) throw new Error('QR text must be at most 1,024 bytes.');
    return file.text();
  }
  if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 2 * 1024 * 1024)
    throw new Error('Choose a text file up to 1 KB, or a PNG/JPEG up to 2 MB.');
  const detector = await qrDetector(),
    bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 16000000 || bitmap.width > 8192 || bitmap.height > 8192)
      throw new Error('Choose a smaller image (up to 16 megapixels).');
    const results = await detector.detect(bitmap);
    if (results.length !== 1 || results[0].rawValue.length > 1024)
      throw new Error('Import exactly one QR code with at most 1,024 characters.');
    return results[0].rawValue;
  } finally {
    bitmap.close();
  }
}
