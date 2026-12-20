const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '');

export function getToken() {
  return sessionStorage.getItem('crewpay_token') || '';
}

export function setToken(token) {
  if (token) {
    sessionStorage.setItem('crewpay_token', token);
  } else {
    sessionStorage.removeItem('crewpay_token');
  }
}

export async function apiFetch(path, options = {}) {
  const token = getToken();
  const headers = new Headers(options.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const method = (options.method || 'GET').toUpperCase();
  if (['POST', 'PUT', 'PATCH'].includes(method) && !headers.has('Idempotency-Key') && !options.skipIdempotency) {
    headers.set('Idempotency-Key', crypto.randomUUID());
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const resp = await fetch(`${API_BASE}${path}`, {
    ...options,
    method,
    headers,
    body: options.body && !(options.body instanceof FormData) && typeof options.body !== 'string'
      ? JSON.stringify(options.body)
      : options.body,
  });

  const contentType = resp.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await resp.json() : null;

  if (!resp.ok) {
    const err = new Error(data?.error?.message || `Request failed (${resp.status})`);
    err.status = resp.status;
    err.code = data?.error?.code || 'HTTP_ERROR';
    err.details = data?.error?.details;
    throw err;
  }
  return data;
}

export async function fetchSignedDocumentUrl(docId) {
  const { signedUrl } = await apiFetch(`/documents/${docId}/signed-url`);
  // signedUrl is `/api/documents/stream/<token>` (already prefixed with /api)
  const cleanUrl = signedUrl.startsWith('/api')
    ? `${API_BASE}${signedUrl.slice(4)}`
    : `${API_BASE}${signedUrl}`;
  const resp = await fetch(cleanUrl);
  if (!resp.ok) {
    throw new Error('Failed to load document preview');
  }
  const blob = await resp.blob();
  return URL.createObjectURL(blob);
}

export async function downloadPayslipPdf(rowId, type, filename) {
  const token = getToken();
  const resp = await fetch(`${API_BASE}/worker/payslips/${rowId}/pdf?type=${encodeURIComponent(type)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    const data = await resp.json().catch(() => ({}));
    throw new Error(data?.error?.message || 'Failed to download PDF');
  }
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
