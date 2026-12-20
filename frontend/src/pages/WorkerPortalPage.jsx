import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { apiFetch, downloadPayslipPdf } from '../lib/api.js';
import { AadhaarMaskCanvas, compressRegularImageFile } from '../components/AadhaarMaskCanvas.jsx';
import { SignedDocViewer } from '../components/SignedDocViewer.jsx';

const WORKER_STEPS = [
  { id: 1, label: '1. Part-I Profile & PIN' },
  { id: 2, label: '2. Part-II Documents' },
  { id: 3, label: '3. Application History' },
  { id: 4, label: '4. Part-III Payslips & PF' },
];

export function WorkerPortalPage() {
  const { user, t, setUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawStep = Number(searchParams.get('step') || 1);
  const activeStep = rawStep >= 1 && rawStep <= 4 ? rawStep : 1;

  function goToStep(stepNum) {
    const clamped = Math.min(4, Math.max(1, stepNum));
    setSearchParams({ step: String(clamped) });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const [sites, setSites] = useState([]);
  const [profile, setProfile] = useState(null);
  const [documents, setDocuments] = useState([]);
  const [applications, setApplications] = useState([]);
  const [payslips, setPayslips] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  // Reapply state (document reuse across applications)
  const [reapplyForm, setReapplyForm] = useState({
    site_id: '',
    skill_category: 'UNSKILLED',
    is_apprentice: false,
  });

  // Part-I Form state
  const [form, setForm] = useState({
    name: '',
    site_id: '',
    dob: '',
    gender: 'M',
    city: '',
    state: 'KA',
    emergency_contact: '',
    skill_category: 'UNSKILLED',
    is_apprentice: false,
    aadhaar_number: '',
    pan_number: '',
    bank_account_number: '',
    ifsc_code: '',
    uan_number: '',
    monthly_wage_inr: '',
  });

  const [newPin, setNewPin] = useState('');

  async function loadAll() {
    setLoading(true);
    setError('');
    try {
      const [sitesRes, profRes, slipsRes, appsRes] = await Promise.all([
        apiFetch('/worker/sites'),
        apiFetch('/worker/profile'),
        apiFetch('/worker/payslips'),
        apiFetch('/worker/applications'),
      ]);
      setSites(sitesRes.sites || []);
      setDocuments(profRes.documents || []);
      setPayslips(slipsRes.payslips || []);
      setApplications(appsRes.applications || []);

      const wp = profRes.profile;
      setProfile(wp);
      if (wp) {
        setForm((prev) => ({
          ...prev,
          name: profRes.user?.name || '',
          site_id: wp.site_id || sitesRes.sites?.[0]?.id || '',
          dob: wp.dob ? String(wp.dob).slice(0, 10) : '',
          gender: wp.gender || 'M',
          city: wp.city || '',
          state: wp.state || 'KA',
          emergency_contact: wp.emergency_contact || '',
          skill_category: wp.skill_category || 'UNSKILLED',
          is_apprentice: Boolean(wp.is_apprentice),
          ifsc_code: wp.ifsc_code || '',
          monthly_wage_inr: wp.monthly_wage_inr !== null && wp.monthly_wage_inr !== undefined ? String(wp.monthly_wage_inr) : '',
          aadhaar_number: '',
          pan_number: '',
          bank_account_number: '',
          uan_number: '',
        }));
        setReapplyForm({
          site_id: sitesRes.sites?.[0]?.id || wp.site_id || '',
          skill_category: wp.skill_category || 'UNSKILLED',
          is_apprentice: Boolean(wp.is_apprentice),
        });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  const canEdit = !profile || ['DRAFT', 'SENT_BACK'].includes(profile.status);
  const docByType = Object.fromEntries(documents.map((d) => [d.doc_type, d]));

  async function handleSavePart1(e) {
    e.preventDefault();
    setError('');
    setMsg('');
    setBusy(true);
    try {
      await apiFetch('/worker/profile', {
        method: 'PUT',
        body: form,
      });
      setMsg('Part-I profile saved to database.');
      await loadAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function uploadDocumentFile(docType, file) {
    setError('');
    setMsg('');
    setBusy(true);
    try {
      const processed = docType === 'AADHAAR_MASKED' ? file : await compressRegularImageFile(file);
      const fd = new FormData();
      fd.append('doc_type', docType);
      fd.append('file', processed);
      await apiFetch('/worker/documents', {
        method: 'POST',
        body: fd,
        skipIdempotency: true,
      });
      setMsg(`${docType} uploaded (${Math.round(processed.size / 1024)} KB) and encrypted.`);
      await loadAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitApplication() {
    setError('');
    setMsg('');
    setBusy(true);
    try {
      await apiFetch('/worker/submit', { method: 'POST', body: {} });
      setMsg('Application submitted to Site Supervisor.');
      await loadAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleReapply(e) {
    e.preventDefault();
    setError('');
    setMsg('');
    setBusy(true);
    try {
      const res = await apiFetch('/worker/applications/reapply', {
        method: 'POST',
        body: reapplyForm,
      });
      setMsg(
        `New application started! Reused ${res.reusedDocCount} encrypted document(s) from your vault.`
      );
      await loadAll();
      goToStep(1);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handlePinSetup(e) {
    e.preventDefault();
    setError('');
    setMsg('');
    try {
      await apiFetch('/auth/pin/setup', { method: 'POST', body: { pin: newPin } });
      setNewPin('');
      setUser({ ...user, has_pin: true });
      setMsg('4-digit login PIN saved. You can use PIN login next time without SMS OTP.');
    } catch (err) {
      setError(err.message);
    }
  }

  if (loading) {
    return (
      <div className="container">
        <div className="panel"><div className="panel-body">Loading Worker Portal...</div></div>
      </div>
    );
  }

  return (
    <div className="container">
      {error && <div className="alert alert-error">{error}</div>}
      {msg && <div className="alert alert-success">{msg}</div>}

      {/* Status Summary Banner */}
      <div className="panel">
        <div className="panel-header-navy">
          <span>APPLICATION STATUS / आवेदन स्थिति</span>
          <span className="badge">{profile?.status || 'DRAFT'}</span>
        </div>
        <div className="panel-body">
          <div className="form-grid">
            <div>
              <div className="muted">Employee Code / कर्मचारी कोड</div>
              <strong className="mono">{profile?.employee_code || 'Assigned on Joining'}</strong>
            </div>
            <div>
              <div className="muted">Send-Back Count</div>
              <strong>{profile?.send_back_count ?? 0} / 2</strong>
            </div>
            <div>
              <div className="muted">Worker Type</div>
              <strong>{profile?.is_apprentice ? 'NAPS/NATS Apprentice' : 'Regular Worker'}</strong>
            </div>
            <div>
              <div className="muted">Expected Joining Date</div>
              <strong>{profile?.expected_joining_date ? String(profile.expected_joining_date).slice(0, 10) : 'Pending HR'}</strong>
            </div>
          </div>

          {profile?.supervisor_remarks && (
            <div className="alert alert-warn" style={{ marginTop: '10px', marginBottom: 0 }}>
              <strong>Supervisor Remarks:</strong> {profile.supervisor_remarks}
            </div>
          )}
          {profile?.hr_remarks && (
            <div className="alert alert-warn" style={{ marginTop: '10px', marginBottom: 0 }}>
              <strong>HR Remarks:</strong> {profile.hr_remarks}
            </div>
          )}
        </div>
      </div>

      {/* Multi-Page Step Navigation Bar */}
      <div className="tab-bar" role="tablist" aria-label="Worker portal steps">
        {WORKER_STEPS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={activeStep === s.id}
            className={`tab-btn ${activeStep === s.id ? 'active' : ''}`}
            onClick={() => goToStep(s.id)}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* STEP 1: Part-I Profile & Optional 4-Digit PIN */}
      {activeStep === 1 && (
      <>
      {/* Optional 4-Digit PIN Setup */}
      <div className="panel">
        <div className="panel-header">
          <span>Optional 4-Digit Login PIN / वैकल्पिक 4-अंकीय पिन</span>
          <span className="badge">{user?.has_pin ? 'PIN CONFIGURED' : 'NOT SET'}</span>
        </div>
        <div className="panel-body">
          <form onSubmit={handlePinSetup} style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div className="form-field" style={{ marginBottom: 0 }}>
              <label>Set / Update 4-Digit PIN</label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                placeholder="4 digits"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn btn-secondary">
              Save 4-Digit PIN
            </button>
          </form>
        </div>
      </div>

      {/* Part-I Profile Form */}
      <div className="panel">
        <div className="panel-header">{t.part1Title}</div>
        <div className="panel-body">
          <form onSubmit={handleSavePart1}>
            <div className="form-grid">
              <div className="form-field">
                <label>Full Name / पूरा नाम *</label>
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  disabled={!canEdit}
                  required
                />
              </div>
              <div className="form-field">
                <label>Work Site / कार्य स्थल *</label>
                <select
                  value={form.site_id}
                  onChange={(e) => setForm({ ...form, site_id: e.target.value })}
                  disabled={!canEdit}
                  required
                >
                  <option value="">-- Select Site --</option>
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.site_code} — {s.site_name} ({s.state_code})
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label>Date of Birth / जन्म तिथि *</label>
                <input
                  type="date"
                  value={form.dob}
                  onChange={(e) => setForm({ ...form, dob: e.target.value })}
                  disabled={!canEdit}
                  required
                />
              </div>
              <div className="form-field">
                <label>Gender / लिंग *</label>
                <select
                  value={form.gender}
                  onChange={(e) => setForm({ ...form, gender: e.target.value })}
                  disabled={!canEdit}
                >
                  <option value="M">Male / पुरुष</option>
                  <option value="F">Female / महिला</option>
                  <option value="O">Other / अन्य</option>
                </select>
              </div>
              <div className="form-field">
                <label>City / शहर *</label>
                <input
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  disabled={!canEdit}
                  required
                />
              </div>
              <div className="form-field">
                <label>State / राज्य *</label>
                <input
                  value={form.state}
                  onChange={(e) => setForm({ ...form, state: e.target.value })}
                  disabled={!canEdit}
                  required
                />
              </div>
              <div className="form-field">
                <label>Emergency Contact / आपातकालीन मोबाइल *</label>
                <input
                  value={form.emergency_contact}
                  onChange={(e) => setForm({ ...form, emergency_contact: e.target.value })}
                  disabled={!canEdit}
                  required
                />
              </div>
              <div className="form-field">
                <label>Skill Category / कौशल श्रेणी</label>
                <select
                  value={form.skill_category}
                  onChange={(e) => setForm({ ...form, skill_category: e.target.value })}
                  disabled={!canEdit}
                >
                  <option value="UNSKILLED">Unskilled</option>
                  <option value="SEMI_SKILLED">Semi-Skilled</option>
                  <option value="SKILLED">Skilled</option>
                  <option value="HIGHLY_SKILLED">Highly Skilled</option>
                </select>
              </div>
              <div className="form-field">
                <label>
                  Aadhaar Number (Encrypted, Last4: {profile?.aadhaar_last4 || 'None'})
                </label>
                <input
                  type="text"
                  maxLength={12}
                  placeholder="12 digits (stored encrypted)"
                  value={form.aadhaar_number}
                  onChange={(e) => setForm({ ...form, aadhaar_number: e.target.value })}
                  disabled={!canEdit}
                />
              </div>
              <div className="form-field">
                <label>PAN Number ({profile?.pan_masked || 'None'})</label>
                <input
                  type="text"
                  maxLength={10}
                  placeholder="ABCDE1234F"
                  value={form.pan_number}
                  onChange={(e) => setForm({ ...form, pan_number: e.target.value.toUpperCase() })}
                  disabled={!canEdit}
                />
              </div>
              <div className="form-field">
                <label>Bank Account No. (Last4: {profile?.bank_account_last4 || 'None'})</label>
                <input
                  type="text"
                  maxLength={18}
                  placeholder="Account number"
                  value={form.bank_account_number}
                  onChange={(e) => setForm({ ...form, bank_account_number: e.target.value })}
                  disabled={!canEdit}
                />
              </div>
              <div className="form-field">
                <label>IFSC Code *</label>
                <input
                  type="text"
                  maxLength={11}
                  placeholder="SBIN0001234"
                  value={form.ifsc_code}
                  onChange={(e) => setForm({ ...form, ifsc_code: e.target.value.toUpperCase() })}
                  disabled={!canEdit}
                />
              </div>
              <div className="form-field">
                <label>UAN Number / यूएएन (Last4: {profile?.uan_last4 || 'None'})</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={12}
                  placeholder="12-digit EPF UAN (optional, encrypted)"
                  value={form.uan_number}
                  onChange={(e) => setForm({ ...form, uan_number: e.target.value.replace(/\D/g, '') })}
                  disabled={!canEdit}
                />
              </div>
              <div className="form-field">
                <label>Agreed Monthly Wage (₹, optional)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  placeholder="Defaults to state minimum wage"
                  value={form.monthly_wage_inr}
                  onChange={(e) => setForm({ ...form, monthly_wage_inr: e.target.value })}
                  disabled={!canEdit}
                />
              </div>
            </div>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={form.is_apprentice}
                onChange={(e) => setForm({ ...form, is_apprentice: e.target.checked })}
                disabled={!canEdit}
              />
              <span>Registering as NAPS / NATS Apprentice (requires HR government contract number before Joining)</span>
            </label>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginTop: '12px' }}>
              <div>
                {canEdit && (
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? 'Saving...' : t.savePart1}
                  </button>
                )}
              </div>
              <button type="button" className="btn btn-secondary" onClick={() => goToStep(2)}>
                Next: Part-II Documents →
              </button>
            </div>
          </form>
        </div>
      </div>
      </>
      )}

      {/* STEP 2: Part-II Document Uploads */}
      {activeStep === 2 && (
      <div className="panel">
        <div className="panel-header">{t.part2Title}</div>
        <div className="panel-body">
          <div className="table-wrap">
            <table className="portal-table">
              <thead>
                <tr>
                  <th>Document Type</th>
                  <th>Status</th>
                  <th>Size / Format</th>
                  <th>Upload / Mask</th>
                  <th>Signed Preview</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { key: 'PHOTO', label: 'Passport Photo / पासपोर्ट फोटो *', required: true },
                  { key: 'AADHAAR_MASKED', label: 'Masked Aadhaar (First 8 Digits & QR Covered) *', required: true },
                  { key: 'PAN', label: 'PAN Card / पैन कार्ड *', required: true },
                  { key: 'BANK_PASSBOOK', label: 'Bank Passbook / Cancelled Cheque *', required: true },
                  { key: 'EDUCATION_CERT', label: 'Education Certificate / शिक्षा प्रमाणपत्र (Optional)', required: false },
                  { key: 'PAST_JOB_PROOF', label: 'Past Job Proof / पूर्व कार्य प्रमाण (Optional)', required: false },
                ].map((item) => {
                  const doc = docByType[item.key];
                  return (
                    <tr key={item.key}>
                      <td><strong>{item.label}</strong></td>
                      <td>
                        <span className={`badge ${doc?.status === 'VERIFIED' ? 'badge-success' : doc?.status === 'REJECTED' ? 'badge-danger' : ''}`}>
                          {doc ? doc.status : 'NOT UPLOADED'}
                        </span>
                        {doc?.remarks && <div className="muted">{doc.remarks}</div>}
                      </td>
                      <td className="mono">
                        {doc ? `${Math.round(doc.size_bytes / 1024)} KB (${doc.mime_type})` : '—'}
                      </td>
                      <td>
                        {canEdit ? (
                          item.key === 'AADHAAR_MASKED' ? (
                            <AadhaarMaskCanvas
                              disabled={busy}
                              onMaskedFileReady={(f) => uploadDocumentFile('AADHAAR_MASKED', f)}
                            />
                          ) : (
                            <input
                              type="file"
                              accept="image/jpeg,image/png"
                              disabled={busy}
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) uploadDocumentFile(item.key, file);
                              }}
                            />
                          )
                        ) : (
                          <span className="muted">Locked during review</span>
                        )}
                      </td>
                      <td>
                        {doc ? <SignedDocViewer docId={doc.id} label={item.key} /> : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginTop: '14px' }}>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-secondary" onClick={() => goToStep(1)}>
                ← Previous: Part-I
              </button>
              {canEdit && (
                <button type="button" className="btn btn-success" disabled={busy} onClick={handleSubmitApplication}>
                  {t.submitApplication}
                </button>
              )}
            </div>
            <button type="button" className="btn btn-primary" onClick={() => goToStep(3)}>
              Next: Application History →
            </button>
          </div>
        </div>
      </div>
      )}

      {/* STEP 3: Applications History & Document Reuse */}
      {activeStep === 3 && (
      <div className="panel">
        <div className="panel-header">
          <span>Application History &amp; Document Reuse / आवेदन इतिहास</span>
          <span className="badge">{applications.length} TOTAL</span>
        </div>
        <div className="panel-body">
          {profile && ['JOINED', 'NO_SHOW', 'REJECTED'].includes(profile.status) && (
            <form onSubmit={handleReapply} style={{ border: '1px solid #cbd5e1', padding: '12px', marginBottom: '12px', background: '#f8fafc' }}>
              <strong>Apply for Another Site / Role (Reuses Your Uploaded Documents)</strong>
              <div className="form-grid" style={{ marginTop: '8px' }}>
                <div className="form-field">
                  <label>Target Site</label>
                  <select
                    value={reapplyForm.site_id}
                    onChange={(e) => setReapplyForm({ ...reapplyForm, site_id: e.target.value })}
                    required
                  >
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>{s.site_code} — {s.site_name} ({s.state_code})</option>
                    ))}
                  </select>
                </div>
                <div className="form-field">
                  <label>Skill Category</label>
                  <select
                    value={reapplyForm.skill_category}
                    onChange={(e) => setReapplyForm({ ...reapplyForm, skill_category: e.target.value })}
                  >
                    <option value="UNSKILLED">Unskilled</option>
                    <option value="SEMI_SKILLED">Semi-Skilled</option>
                    <option value="SKILLED">Skilled</option>
                    <option value="HIGHLY_SKILLED">Highly Skilled</option>
                  </select>
                </div>
              </div>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={reapplyForm.is_apprentice}
                  onChange={(e) => setReapplyForm({ ...reapplyForm, is_apprentice: e.target.checked })}
                />
                <span>Apply as NAPS / NATS Apprentice</span>
              </label>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Start New Application (Reuse {documents.length} Docs)
              </button>
            </form>
          )}

          {applications.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>Your submitted applications will appear here for document reuse on future jobs.</p>
          ) : (
            <div className="table-wrap">
              <table className="portal-table">
                <thead>
                  <tr>
                    <th>Site</th>
                    <th>Skill / Type</th>
                    <th>Status</th>
                    <th>Emp Code</th>
                    <th>Reused Docs</th>
                    <th>Date</th>
                  </tr>
                </thead>
                <tbody>
                  {applications.map((a) => (
                    <tr key={a.id}>
                      <td className="mono">{a.site_code} — {a.site_name}</td>
                      <td>{a.skill_category} {a.is_apprentice ? '(NAPS/NATS)' : ''}</td>
                      <td><span className="badge">{a.status}</span></td>
                      <td className="mono">{a.employee_code || '—'}</td>
                      <td>{Array.isArray(a.reused_doc_ids) ? a.reused_doc_ids.length : 0}</td>
                      <td className="mono">{new Date(a.created_at).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginTop: '14px' }}>
            <button type="button" className="btn btn-secondary" onClick={() => goToStep(2)}>
              ← Previous: Part-II
            </button>
            <button type="button" className="btn btn-primary" onClick={() => goToStep(4)}>
              Next: Payslips &amp; PF →
            </button>
          </div>
        </div>
      </div>
      )}

      {/* STEP 4: Part-III Payslips & PF Slips */}
      {activeStep === 4 && (
      <div className="panel">
        <div className="panel-header">{t.part3Title}</div>
        <div className="panel-body">
          {payslips.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              No published payslips yet. Once HR publishes a payroll run for your Employee Code, PDF slips appear here.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="portal-table">
                <thead>
                  <tr>
                    <th>Month</th>
                    <th>Run ID</th>
                    <th>Paid Days</th>
                    <th>Gross (₹)</th>
                    <th>EPF (₹)</th>
                    <th>ESIC (₹)</th>
                    <th>PT (₹)</th>
                    <th>Net Pay (₹)</th>
                    <th>Bank Status / UTR</th>
                    <th>PDF Downloads</th>
                  </tr>
                </thead>
                <tbody>
                  {payslips.map((p) => (
                    <tr key={p.id}>
                      <td className="mono">{p.month}</td>
                      <td className="mono">{p.run_id}</td>
                      <td>{p.paid_days}</td>
                      <td className="mono">{Number(p.gross).toFixed(2)}</td>
                      <td className="mono">{Number(p.epf).toFixed(2)}</td>
                      <td className="mono">{Number(p.esic).toFixed(2)}</td>
                      <td className="mono">{Number(p.pt).toFixed(2)}</td>
                      <td className="mono"><strong>{Number(p.net_pay).toFixed(2)}</strong></td>
                      <td>
                        <span className={`badge ${p.status === 'Credited' ? 'badge-success' : p.status === 'Returned' ? 'badge-danger' : 'badge-warn'}`}>
                          {p.status}
                        </span>
                        {p.utr_number && <div className="mono muted">UTR: {p.utr_number}</div>}
                      </td>
                      <td style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => downloadPayslipPdf(p.id, 'payslip', `${p.emp_code}-${p.month}-payslip.pdf`)}
                        >
                          Payslip PDF
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => downloadPayslipPdf(p.id, 'pf', `${p.emp_code}-${p.month}-pf-slip.pdf`)}
                        >
                          PF Slip PDF
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginTop: '14px' }}>
            <button type="button" className="btn btn-secondary" onClick={() => goToStep(3)}>
              ← Previous: Application History
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => goToStep(1)}>
              Back to Part-I Profile
            </button>
          </div>
        </div>
      </div>
      )}
    </div>
  );
}
