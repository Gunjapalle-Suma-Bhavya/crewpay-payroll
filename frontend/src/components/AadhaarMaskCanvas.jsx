import { useEffect, useRef, useState } from 'react';

const MIN_BYTES = 20 * 1024;
const MAX_BYTES = 100 * 1024;

function canvasToBlob(canvas, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
  });
}

export async function compressCanvasTo20to100KB(sourceCanvas) {
  let width = sourceCanvas.width;
  let height = sourceCanvas.height;

  // Cap max dimension for basic Android upload speed
  const maxDim = 1000;
  if (width > maxDim || height > maxDim) {
    const scale = maxDim / Math.max(width, height);
    width = Math.round(width * scale);
    height = Math.round(height * scale);
  }

  for (let scaleAttempt = 0; scaleAttempt < 4; scaleAttempt += 1) {
    const work = document.createElement('canvas');
    work.width = width;
    work.height = height;
    const ctx = work.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(sourceCanvas, 0, 0, width, height);

    for (let q = 0.88; q >= 0.3; q -= 0.08) {
      const blob = await canvasToBlob(work, q);
      if (blob && blob.size >= MIN_BYTES && blob.size <= MAX_BYTES) {
        return blob;
      }
      if (blob && blob.size < MIN_BYTES) {
        // Upscale quality slightly if already below 20 KB
        const highBlob = await canvasToBlob(work, 0.98);
        if (highBlob && highBlob.size >= MIN_BYTES && highBlob.size <= MAX_BYTES) {
          return highBlob;
        }
        break;
      }
    }

    width = Math.max(320, Math.round(width * 0.78));
    height = Math.max(220, Math.round(height * 0.78));
  }

  // Final attempt at 0.6 quality
  const finalWork = document.createElement('canvas');
  finalWork.width = width;
  finalWork.height = height;
  finalWork.getContext('2d').drawImage(sourceCanvas, 0, 0, width, height);
  return canvasToBlob(finalWork, 0.6);
}

export async function compressRegularImageFile(file) {
  const imgUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = imgUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    const blob = await compressCanvasTo20to100KB(canvas);
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' });
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

export function AadhaarMaskCanvas({ onMaskedFileReady, disabled }) {
  const canvasRef = useRef(null);
  const [imgObj, setImgObj] = useState(null);
  const [digitsBox, setDigitsBox] = useState({ x: 22, y: 66, w: 38, h: 12 }); // % coordinates
  const [qrBox, setQrBox] = useState({ x: 64, y: 24, w: 30, h: 52 });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function handleFilePick(e) {
    setError('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type)) {
      setError('Only JPEG or PNG Aadhaar image allowed.');
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setImgObj(img);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      setError('Could not load selected image.');
      URL.revokeObjectURL(url);
    };
    img.src = url;
  }

  useEffect(() => {
    if (!imgObj || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const maxW = 540;
    const scale = Math.min(1, maxW / imgObj.naturalWidth);
    canvas.width = Math.round(imgObj.naturalWidth * scale);
    canvas.height = Math.round(imgObj.naturalHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(imgObj, 0, 0, canvas.width, canvas.height);

    // Draw solid black mask over first 8 digits and QR code
    ctx.fillStyle = '#000000';
    ctx.fillRect(
      (digitsBox.x / 100) * canvas.width,
      (digitsBox.y / 100) * canvas.height,
      (digitsBox.w / 100) * canvas.width,
      (digitsBox.h / 100) * canvas.height
    );
    ctx.fillRect(
      (qrBox.x / 100) * canvas.width,
      (qrBox.y / 100) * canvas.height,
      (qrBox.w / 100) * canvas.width,
      (qrBox.h / 100) * canvas.height
    );

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText('8 DIGITS MASKED', (digitsBox.x / 100) * canvas.width + 4, (digitsBox.y / 100) * canvas.height + 14);
    ctx.fillText('QR MASKED', (qrBox.x / 100) * canvas.width + 6, (qrBox.y / 100) * canvas.height + 16);
  }, [imgObj, digitsBox, qrBox]);

  async function handleConfirmMaskAndUpload() {
    if (!imgObj) return;
    setBusy(true);
    setError('');
    try {
      // Render at full scaled resolution with clean solid black masks (no overlay text)
      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = imgObj.naturalWidth;
      exportCanvas.height = imgObj.naturalHeight;
      const ctx = exportCanvas.getContext('2d');
      ctx.drawImage(imgObj, 0, 0);
      ctx.fillStyle = '#000000';
      ctx.fillRect(
        (digitsBox.x / 100) * exportCanvas.width,
        (digitsBox.y / 100) * exportCanvas.height,
        (digitsBox.w / 100) * exportCanvas.width,
        (digitsBox.h / 100) * exportCanvas.height
      );
      ctx.fillRect(
        (qrBox.x / 100) * exportCanvas.width,
        (qrBox.y / 100) * exportCanvas.height,
        (qrBox.w / 100) * exportCanvas.width,
        (qrBox.h / 100) * exportCanvas.height
      );

      const blob = await compressCanvasTo20to100KB(exportCanvas);
      const maskedFile = new File([blob], 'aadhaar-masked.jpg', { type: 'image/jpeg' });
      await onMaskedFileReady(maskedFile);
      setImgObj(null);
    } catch (err) {
      setError(err.message || 'Masking upload failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ border: '1px solid #cbd5e1', padding: '10px', background: '#f8fafc', marginTop: '6px' }}>
      <div className="muted" style={{ marginBottom: '8px' }}>
        <strong>On-Device Aadhaar Masking / आधार मास्किंग:</strong> Cover the <strong>first 8 digits</strong> AND the{' '}
        <strong>QR code</strong> completely before upload. Output auto-compresses to 20–100 KB JPEG.
      </div>
      <input type="file" accept="image/jpeg,image/png" onChange={handleFilePick} disabled={disabled || busy} />
      {error && <div className="alert alert-error" style={{ marginTop: '8px' }}>{error}</div>}

      {imgObj && (
        <div style={{ marginTop: '10px' }}>
          <canvas
            ref={canvasRef}
            style={{ maxWidth: '100%', border: '1px solid #1e3a5f', display: 'block', marginBottom: '10px' }}
          />
          <div className="form-grid">
            <div style={{ border: '1px solid #cbd5e1', padding: '8px', background: '#ffffff' }}>
              <strong style={{ fontSize: '12px' }}>Mask 1: First 8 Digits (%)</strong>
              <div className="form-grid" style={{ marginTop: '6px', gap: '6px' }}>
                <label className="muted">
                  X ({digitsBox.x}%)
                  <input
                    type="range"
                    min="0"
                    max="85"
                    value={digitsBox.x}
                    onChange={(e) => setDigitsBox({ ...digitsBox, x: Number(e.target.value) })}
                  />
                </label>
                <label className="muted">
                  Y ({digitsBox.y}%)
                  <input
                    type="range"
                    min="0"
                    max="90"
                    value={digitsBox.y}
                    onChange={(e) => setDigitsBox({ ...digitsBox, y: Number(e.target.value) })}
                  />
                </label>
                <label className="muted">
                  Width ({digitsBox.w}%)
                  <input
                    type="range"
                    min="10"
                    max="70"
                    value={digitsBox.w}
                    onChange={(e) => setDigitsBox({ ...digitsBox, w: Number(e.target.value) })}
                  />
                </label>
                <label className="muted">
                  Height ({digitsBox.h}%)
                  <input
                    type="range"
                    min="6"
                    max="40"
                    value={digitsBox.h}
                    onChange={(e) => setDigitsBox({ ...digitsBox, h: Number(e.target.value) })}
                  />
                </label>
              </div>
            </div>

            <div style={{ border: '1px solid #cbd5e1', padding: '8px', background: '#ffffff' }}>
              <strong style={{ fontSize: '12px' }}>Mask 2: QR Code (%)</strong>
              <div className="form-grid" style={{ marginTop: '6px', gap: '6px' }}>
                <label className="muted">
                  X ({qrBox.x}%)
                  <input
                    type="range"
                    min="0"
                    max="85"
                    value={qrBox.x}
                    onChange={(e) => setQrBox({ ...qrBox, x: Number(e.target.value) })}
                  />
                </label>
                <label className="muted">
                  Y ({qrBox.y}%)
                  <input
                    type="range"
                    min="0"
                    max="85"
                    value={qrBox.y}
                    onChange={(e) => setQrBox({ ...qrBox, y: Number(e.target.value) })}
                  />
                </label>
                <label className="muted">
                  Width ({qrBox.w}%)
                  <input
                    type="range"
                    min="10"
                    max="60"
                    value={qrBox.w}
                    onChange={(e) => setQrBox({ ...qrBox, w: Number(e.target.value) })}
                  />
                </label>
                <label className="muted">
                  Height ({qrBox.h}%)
                  <input
                    type="range"
                    min="10"
                    max="70"
                    value={qrBox.h}
                    onChange={(e) => setQrBox({ ...qrBox, h: Number(e.target.value) })}
                  />
                </label>
              </div>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: '10px' }}
            disabled={busy || disabled}
            onClick={handleConfirmMaskAndUpload}
          >
            {busy ? 'Masking & Uploading...' : 'Apply Black Mask & Upload Masked Aadhaar'}
          </button>
        </div>
      )}
    </div>
  );
}
