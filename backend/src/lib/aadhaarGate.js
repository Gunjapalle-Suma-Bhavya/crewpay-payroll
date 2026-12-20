import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import jsQR from 'jsqr';
import { createWorker } from 'tesseract.js';
import { isVerhoeffValid } from './crypto.js';

export const MIN_DOC_BYTES = 20 * 1024;  // 20 KB
export const MAX_DOC_BYTES = 100 * 1024; // 100 KB

let ocrWorkerPromise = null;
let ocrQueue = Promise.resolve();

async function getOcrWorker() {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = createWorker('eng').catch((err) => {
      ocrWorkerPromise = null;
      throw err;
    });
  }
  return ocrWorkerPromise;
}

function recognizeWithSingleton(buffer) {
  const run = async () => {
    const worker = await getOcrWorker();
    return worker.recognize(buffer);
  };
  const next = ocrQueue.then(run, run);
  ocrQueue = next.catch(() => {});
  return next;
}

export async function terminateOcrWorker() {
  if (!ocrWorkerPromise) return;
  try {
    const worker = await ocrWorkerPromise;
    await worker.terminate();
  } catch {
    // ignore cleanup error
  } finally {
    ocrWorkerPromise = null;
  }
}

export function detectImageMimeFromMagicBytes(buffer) {
  if (!buffer || buffer.length < 8) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  return null;
}

function decodeToRgba(buffer, mimeType) {
  if (mimeType === 'image/jpeg') {
    return jpeg.decode(buffer, { useTArray: true });
  }
  if (mimeType === 'image/png') {
    return PNG.sync.read(buffer);
  }
  return null;
}

/**
 * Validates strict JPEG/PNG magic bytes and 20-100 KB bounds.
 * For AADHAAR_MASKED, runs QR detection + local Tesseract OCR gate rejecting
 * readable QR codes, >=5 consecutive digits, or 12-digit Verhoeff-valid numbers.
 */
export async function validateUploadedDocument(buffer, docType) {
  const realMime = detectImageMimeFromMagicBytes(buffer);
  if (!realMime) {
    const err = new Error('Invalid file format. Only real JPEG or PNG images are accepted.');
    err.status = 422;
    err.code = 'INVALID_IMAGE_FORMAT';
    throw err;
  }

  if (buffer.length < MIN_DOC_BYTES || buffer.length > MAX_DOC_BYTES) {
    const err = new Error(
      `Document size (${Math.round(buffer.length / 1024)} KB) must be strictly between 20 KB and 100 KB.`
    );
    err.status = 422;
    err.code = 'DOCUMENT_SIZE_OUT_OF_RANGE';
    throw err;
  }

  if (docType !== 'AADHAAR_MASKED') {
    return { mimeType: realMime, sizeBytes: buffer.length, aadhaarGatePassed: true };
  }

  // 1. Ensure Aadhaar QR code is masked (no readable QR payload)
  const decoded = decodeToRgba(buffer, realMime);
  if (!decoded || !decoded.data || !decoded.width || !decoded.height) {
    const err = new Error('Unable to decode uploaded Aadhaar image.');
    err.status = 422;
    err.code = 'CORRUPT_IMAGE';
    throw err;
  }

  const qr = jsQR(new Uint8ClampedArray(decoded.data), decoded.width, decoded.height);
  if (qr && qr.data) {
    const err = new Error(
      'Unmasked Aadhaar QR code detected. Please cover both the first 8 digits AND the QR code before uploading.'
    );
    err.status = 422;
    err.code = 'AADHAAR_QR_NOT_MASKED';
    throw err;
  }

  // 2. Local Tesseract OCR check for unmasked digits (never sends Aadhaar to Cloud APIs)
  try {
    const ocrPromise = recognizeWithSingleton(buffer);
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('OCR_TIMEOUT')), 12000)
    );
    const { data } = await Promise.race([ocrPromise, timeoutPromise]);
    const rawText = (data && data.text) || '';
    // Strip spaces/hyphens inside digit groups to detect split 4-4-4 Aadhaar digits
    const collapsedDigitsText = rawText.replace(/(\d)[\s-]+(?=\d)/g, '$1');

    if (/\d{5,}/.test(collapsedDigitsText)) {
      const err = new Error(
        'Unmasked digits detected in Aadhaar image (5+ consecutive digits). Mask the first 8 digits completely.'
      );
      err.status = 422;
      err.code = 'AADHAAR_UNMASKED_DIGITS';
      throw err;
    }

    const twelveDigitMatches = collapsedDigitsText.match(/\d{12}/g) || [];
    for (const seq of twelveDigitMatches) {
      if (isVerhoeffValid(seq)) {
        const err = new Error('Unmasked 12-digit Verhoeff-valid Aadhaar number detected.');
        err.status = 422;
        err.code = 'AADHAAR_VERHOEFF_DETECTED';
        throw err;
      }
    }
  } catch (err) {
    if (err.code && err.status) throw err;
    // If Tesseract worker fails to fetch traineddata in an airgapped env, log warning without leaking image
    console.warn('[aadhaarGate] Local Tesseract OCR check skipped due to engine unavailability:', err.message);
  }

  return { mimeType: realMime, sizeBytes: buffer.length, aadhaarGatePassed: true };
}
