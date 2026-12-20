import { useEffect, useState } from 'react';
import { fetchSignedDocumentUrl } from '../lib/api.js';

export function SignedDocViewer({ docId, label }) {
  const [open, setOpen] = useState(false);
  const [blobUrl, setBlobUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    return () => {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [blobUrl]);

  async function handleToggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (blobUrl) return;
    setLoading(true);
    setError('');
    try {
      const url = await fetchSignedDocumentUrl(docId);
      setBlobUrl(url);
    } catch (err) {
      setError(err.message || 'Could not load signed document');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <button type="button" className="btn btn-secondary" onClick={handleToggle}>
        {open ? `Hide ${label}` : `View ${label} (Signed)`}
      </button>
      {open && (
        <div style={{ marginTop: '8px', border: '1px solid #cbd5e1', padding: '6px', background: '#ffffff' }}>
          {loading && <div className="muted">Fetching short-lived decrypted preview...</div>}
          {error && <div className="alert alert-error">{error}</div>}
          {blobUrl && (
            <img
              src={blobUrl}
              alt={label}
              style={{ maxWidth: '320px', maxHeight: '220px', display: 'block', border: '1px solid #cbd5e1' }}
            />
          )}
        </div>
      )}
    </div>
  );
}
