import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { apiFetch } from '../lib/api.js';
import { SignedDocViewer } from '../components/SignedDocViewer.jsx';

export function SupervisorPortalPage() {
  const { site } = useAuth();
  const [tab, setTab] = useState('queue'); // 'queue' | 'attendance'
  const [showAddForm, setShowAddForm] = useState(false);
  const [addForm, setAddForm] = useState({
    name: '',
    phone: '',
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
  const [attMonth, setAttMonth] = useState('2026-12');
  const [attMonthDays, setAttMonthDays] = useState(31);
  const [attRows, setAttRows] = useState([]);

  const [workers, setWorkers] = useState([]);
  const [totalWorkers, setTotalWorkers] = useState(0);
  const [selectedId, setSelectedId] = useState('');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const pageSize = 25;
  const [checklist, setChecklist] = useState({ aadhaar: false, pan: false, bank: false, photo: false });
  const [remarks, setRemarks] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  async function loadWorkers(nextOffset = offset, nextStatus = filterStatus, nextQuery = searchQuery) {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        limit: String(pageSize),
        offset: String(nextOffset),
        status: nextStatus,
        q: nextQuery,
      });
      const data = await apiFetch(`/supervisor/workers?${qs.toString()}`);
      setWorkers(data.workers || []);
      setTotalWorkers(data.total || 0);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadWorkers(offset, filterStatus, searchQuery);
  }, [offset, filterStatus]);

  const filtered = workers;
  const selected = workers.find((w) => w.user_id === selectedId) || null;

  async function handleReview(decision) {
    if (!selected) return;
    setError('');
    setMsg('');
    setBusy(true);
    try {
      await apiFetch(`/supervisor/workers/${selected.user_id}/review`, {
        method: 'POST',
        body: { decision, remarks, physicalChecklist: checklist },
      });
      setMsg(`Worker ${selected.name} marked ${decision}.`);
      setRemarks('');
      setChecklist({ aadhaar: false, pan: false, bank: false, photo: false });
      await loadWorkers();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleJoining(userId, status) {
    setError('');
    setMsg('');
    setBusy(true);
    try {
      const res = await apiFetch(`/supervisor/workers/${userId}/joining`, {
        method: 'POST',
        body: { status },
      });
      setMsg(
        status === 'JOINED'
          ? `Worker marked JOINED! Assigned Employee Code: ${res.worker.employee_code}`
          : 'Worker marked NO_SHOW.'
      );
      await loadWorkers();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function loadAttendance(month = attMonth) {
    setError('');
    try {
      const data = await apiFetch(`/supervisor/attendance?month=${encodeURIComponent(month)}`);
      setAttMonthDays(data.monthDays || 31);
      setAttRows(data.workers || []);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    if (tab === 'attendance') {
      loadAttendance(attMonth);
    }
  }, [tab, attMonth]);

  async function handleAddWorker(e) {
    e.preventDefault();
    setError('');
    setMsg('');
    setBusy(true);
    try {
      const res = await apiFetch('/supervisor/workers', {
        method: 'POST',
        body: addForm,
      });
      setMsg(`Worker ${res.worker.name} (${res.worker.phone}) added in DRAFT status for your site.`);
      setShowAddForm(false);
      setAddForm({
        name: '',
        phone: '',
        dob: '',
        gender: 'M',
        city: '',
        state: site?.state_code || 'KA',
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
      await loadWorkers(0, 'ALL', '');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAttendance() {
    setError('');
    setMsg('');
    setBusy(true);
    try {
      const res = await apiFetch('/supervisor/attendance', {
        method: 'POST',
        body: { month: attMonth, records: attRows },
      });
      setMsg(`Saved attendance for ${res.savedCount} worker(s) for ${res.month}.`);
      await loadAttendance(attMonth);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function updateAttField(idx, field, value) {
    setAttRows((prev) => prev.map((r, i) => (i === idx ? { ...r, [field]: value } : r)));
  }

  return (
    <div className="container">
      {error && <div className="alert alert-error">{error}</div>}
      {msg && <div className="alert alert-success">{msg}</div>}

      <div className="tab-bar">
        <button type="button" className={`tab-btn ${tab === 'queue' ? 'active' : ''}`} onClick={() => setTab('queue')}>
          1. Onboarding Queue &amp; Add Worker
        </button>
        <button type="button" className={`tab-btn ${tab === 'attendance' ? 'active' : ''}`} onClick={() => setTab('attendance')}>
          2. Monthly Site Attendance
        </button>
      </div>

      {tab === 'queue' && (
      <>
      <div className="panel">
        <div className="panel-header-navy">
          <span>SITE SUPERVISOR PORTAL — {site ? `${site.site_code} (${site.site_name})` : 'Assigned Site'} ({totalWorkers})</span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" className="header-btn" onClick={() => setShowAddForm((v) => !v)}>
              {showAddForm ? 'Close Add Form' : '+ Add Worker'}
            </button>
            <button type="button" className="header-btn" onClick={() => loadWorkers(offset, filterStatus, searchQuery)}>
              Refresh Queue
            </button>
          </div>
        </div>
        <div className="panel-body">
          {showAddForm && (
            <form onSubmit={handleAddWorker} style={{ border: '1px solid #cbd5e1', padding: '14px', marginBottom: '16px', background: '#f8fafc' }}>
              <h4 style={{ marginTop: 0 }}>Supervisor Assisted Onboarding — Add Worker / नया कर्मचारी जोड़ें</h4>
              <div className="form-grid">
                <div className="form-field">
                  <label>Full Name *</label>
                  <input value={addForm.name} onChange={(e) => setAddForm({ ...addForm, name: e.target.value })} required />
                </div>
                <div className="form-field">
                  <label>Mobile Number (10 digits) *</label>
                  <input type="tel" placeholder="9876543210" value={addForm.phone} onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })} required />
                </div>
                <div className="form-field">
                  <label>Date of Birth</label>
                  <input type="date" value={addForm.dob} onChange={(e) => setAddForm({ ...addForm, dob: e.target.value })} />
                </div>
                <div className="form-field">
                  <label>Gender</label>
                  <select value={addForm.gender} onChange={(e) => setAddForm({ ...addForm, gender: e.target.value })}>
                    <option value="M">Male</option>
                    <option value="F">Female</option>
                    <option value="O">Other</option>
                  </select>
                </div>
                <div className="form-field">
                  <label>City</label>
                  <input value={addForm.city} onChange={(e) => setAddForm({ ...addForm, city: e.target.value })} />
                </div>
                <div className="form-field">
                  <label>State</label>
                  <input value={addForm.state} onChange={(e) => setAddForm({ ...addForm, state: e.target.value })} />
                </div>
                <div className="form-field">
                  <label>Emergency Contact</label>
                  <input value={addForm.emergency_contact} onChange={(e) => setAddForm({ ...addForm, emergency_contact: e.target.value })} />
                </div>
                <div className="form-field">
                  <label>Skill Category</label>
                  <select value={addForm.skill_category} onChange={(e) => setAddForm({ ...addForm, skill_category: e.target.value })}>
                    <option value="UNSKILLED">Unskilled</option>
                    <option value="SEMI_SKILLED">Semi-Skilled</option>
                    <option value="SKILLED">Skilled</option>
                    <option value="HIGHLY_SKILLED">Highly Skilled</option>
                  </select>
                </div>
                <div className="form-field">
                  <label>Aadhaar Number (12 digits, optional)</label>
                  <input maxLength={12} value={addForm.aadhaar_number} onChange={(e) => setAddForm({ ...addForm, aadhaar_number: e.target.value.replace(/\D/g, '') })} />
                </div>
                <div className="form-field">
                  <label>PAN Number (optional)</label>
                  <input maxLength={10} value={addForm.pan_number} onChange={(e) => setAddForm({ ...addForm, pan_number: e.target.value.toUpperCase() })} />
                </div>
                <div className="form-field">
                  <label>Bank Account No. (optional)</label>
                  <input maxLength={18} value={addForm.bank_account_number} onChange={(e) => setAddForm({ ...addForm, bank_account_number: e.target.value.replace(/\D/g, '') })} />
                </div>
                <div className="form-field">
                  <label>IFSC Code (optional)</label>
                  <input maxLength={11} value={addForm.ifsc_code} onChange={(e) => setAddForm({ ...addForm, ifsc_code: e.target.value.toUpperCase() })} />
                </div>
                <div className="form-field">
                  <label>UAN Number (12 digits, optional)</label>
                  <input maxLength={12} value={addForm.uan_number} onChange={(e) => setAddForm({ ...addForm, uan_number: e.target.value.replace(/\D/g, '') })} />
                </div>
                <div className="form-field">
                  <label>Monthly Wage (₹, optional)</label>
                  <input type="number" min="0" value={addForm.monthly_wage_inr} onChange={(e) => setAddForm({ ...addForm, monthly_wage_inr: e.target.value })} />
                </div>
              </div>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={addForm.is_apprentice}
                  onChange={(e) => setAddForm({ ...addForm, is_apprentice: e.target.checked })}
                />
                <span>Register as NAPS / NATS Apprentice</span>
              </label>
              <button type="submit" className="btn btn-success" disabled={busy}>
                {busy ? 'Creating...' : 'Create Worker Profile (DRAFT)'}
              </button>
            </form>
          )}
          <div style={{ display: 'flex', gap: '8px', marginBottom: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
            {['ALL', 'SUBMITTED', 'HR_APPROVED', 'JOINED', 'SENT_BACK'].map((st) => (
              <button
                key={st}
                type="button"
                className={`btn ${filterStatus === st ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => { setOffset(0); setFilterStatus(st); }}
              >
                {st}
              </button>
            ))}
            <form
              onSubmit={(e) => { e.preventDefault(); setOffset(0); loadWorkers(0, filterStatus, searchQuery); }}
              style={{ display: 'flex', gap: '6px', marginLeft: 'auto' }}
            >
              <input
                type="text"
                placeholder="Search name / phone / emp code"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ padding: '6px 8px', border: '1px solid #cbd5e1', borderRadius: '2px' }}
              />
              <button type="submit" className="btn btn-secondary">Search</button>
            </form>
          </div>

          {loading ? (
            <div>Loading site workers...</div>
          ) : (
            <div className="table-wrap">
              <table className="portal-table">
                <thead>
                  <tr>
                    <th>Worker Name</th>
                    <th>Mobile</th>
                    <th>Type / Contract</th>
                    <th>Employee Code</th>
                    <th>Status</th>
                    <th>Send-Backs</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="muted">No workers found at your site for this filter.</td>
                    </tr>
                  ) : (
                    filtered.map((w) => (
                      <tr key={w.user_id}>
                        <td><strong>{w.name}</strong><div className="muted">{w.city}, {w.state}</div></td>
                        <td className="mono">{w.phone}</td>
                        <td>
                          {w.is_apprentice ? 'NAPS/NATS' : 'Regular'}
                          {w.is_apprentice && (
                            <div className="muted mono">
                              Contract: {w.naps_nats_contract_no || 'PENDING HR'}
                            </div>
                          )}
                        </td>
                        <td className="mono">{w.employee_code || '—'}</td>
                        <td><span className="badge">{w.status}</span></td>
                        <td>{w.send_back_count} / 2</td>
                        <td style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => {
                              setSelectedId(w.user_id);
                              setChecklist({ aadhaar: false, pan: false, bank: false, photo: false });
                              setRemarks('');
                            }}
                          >
                            Inspect
                          </button>
                          {w.status === 'HR_APPROVED' && (
                            <>
                              <button
                                type="button"
                                className="btn btn-success"
                                disabled={busy}
                                onClick={() => handleJoining(w.user_id, 'JOINED')}
                              >
                                Mark Joined
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger"
                                disabled={busy}
                                onClick={() => handleJoining(w.user_id, 'NO_SHOW')}
                              >
                                No-Show
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px' }}>
            <span className="muted">
              Showing {workers.length ? offset + 1 : 0}–{offset + workers.length} of {totalWorkers}
            </span>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - pageSize))}
              >
                ← Prev
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={offset + pageSize >= totalWorkers}
                onClick={() => setOffset(offset + pageSize)}
              >
                Next →
              </button>
            </div>
          </div>
        </div>
      </div>

      {selected && (
        <div className="panel">
          <div className="panel-header">
            <span>INSPECTING WORKER: {selected.name} ({selected.status})</span>
            <button type="button" className="btn btn-secondary" onClick={() => setSelectedId('')}>
              Close
            </button>
          </div>
          <div className="panel-body">
            <div className="form-grid" style={{ marginBottom: '12px' }}>
              <div><span className="muted">DOB:</span> <strong>{selected.dob ? String(selected.dob).slice(0, 10) : '—'}</strong></div>
              <div><span className="muted">Aadhaar Last 4:</span> <strong className="mono">{selected.aadhaar_last4 || '—'}</strong></div>
              <div><span className="muted">PAN:</span> <strong className="mono">{selected.pan_masked || '—'}</strong></div>
              <div><span className="muted">Bank / IFSC:</span> <strong className="mono">XXXX{selected.bank_account_last4 || '----'} / {selected.ifsc_code || '—'}</strong></div>
              <div><span className="muted">UAN Last 4:</span> <strong className="mono">{selected.uan_last4 || '—'}</strong></div>
              <div><span className="muted">Monthly Wage Rate:</span> <strong className="mono">{selected.monthly_wage_inr ? `₹${selected.monthly_wage_inr}` : 'Min Wage Default'}</strong></div>
            </div>

            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '14px' }}>
              {(selected.documents || []).map((doc) => (
                <SignedDocViewer key={doc.id} docId={doc.id} label={doc.doc_type} />
              ))}
            </div>

            {selected.status === 'SUBMITTED' && (
              <div style={{ border: '1px solid #cbd5e1', padding: '12px', background: '#f8fafc' }}>
                <strong>Physical-Original Verification Checklist (On-Site)</strong>
                <div className="form-grid" style={{ marginTop: '8px' }}>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={checklist.photo}
                      onChange={(e) => setChecklist({ ...checklist, photo: e.target.checked })}
                    />
                    <span>Physical Worker &amp; Photo Match</span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={checklist.aadhaar}
                      onChange={(e) => setChecklist({ ...checklist, aadhaar: e.target.checked })}
                    />
                    <span>Original Aadhaar Checked</span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={checklist.pan}
                      onChange={(e) => setChecklist({ ...checklist, pan: e.target.checked })}
                    />
                    <span>Original PAN Checked</span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={checklist.bank}
                      onChange={(e) => setChecklist({ ...checklist, bank: e.target.checked })}
                    />
                    <span>Original Bank Passbook Checked</span>
                  </label>
                </div>

                <div className="form-field">
                  <label>Supervisor Remarks (required for Send Back / Reject)</label>
                  <input
                    type="text"
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="Enter verification note or correction reason"
                  />
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-success" disabled={busy} onClick={() => handleReview('APPROVE')}>
                    Approve for HR
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy || selected.send_back_count >= 2}
                    onClick={() => handleReview('SEND_BACK')}
                  >
                    Send Back ({selected.send_back_count}/2 used)
                  </button>
                  <button type="button" className="btn btn-danger" disabled={busy} onClick={() => handleReview('REJECT')}>
                    Reject Application
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      </>
      )}

      {tab === 'attendance' && (
        <div className="panel">
          <div className="panel-header-navy">
            <span>MONTHLY SITE ATTENDANCE — {site ? site.site_code : ''} ({attMonth}, max {attMonthDays} days)</span>
            <button type="button" className="header-btn" onClick={() => loadAttendance(attMonth)}>Refresh</button>
          </div>
          <div className="panel-body">
            <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: '12px' }}>
              <div className="form-field" style={{ marginBottom: 0 }}>
                <label>Month (YYYY-MM)</label>
                <input type="text" value={attMonth} onChange={(e) => setAttMonth(e.target.value)} style={{ width: '130px' }} />
              </div>
              <button type="button" className="btn btn-primary" onClick={() => loadAttendance(attMonth)}>Load Month</button>
              {attRows.length > 0 && (
                <button type="button" className="btn btn-success" disabled={busy} onClick={handleSaveAttendance}>
                  {busy ? 'Saving...' : 'Save Site Attendance'}
                </button>
              )}
            </div>

            {attRows.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                No JOINED workers with employee codes at this site yet. Mark HR-approved workers as Joined first.
              </p>
            ) : (
              <div className="table-wrap">
                <table className="portal-table">
                  <thead>
                    <tr>
                      <th>Emp Code</th>
                      <th>Worker Name</th>
                      <th>Skill</th>
                      <th>Paid Days (0–{attMonthDays})</th>
                      <th>OT Hours</th>
                      <th>Other Earnings (₹)</th>
                      <th>Other Deductions (₹)</th>
                      <th>Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {attRows.map((row, idx) => (
                      <tr key={row.worker_user_id}>
                        <td className="mono">{row.employee_code}</td>
                        <td><strong>{row.name}</strong></td>
                        <td>{row.skill_category}</td>
                        <td>
                          <input
                            type="number"
                            min="0"
                            max={attMonthDays}
                            step="0.5"
                            value={row.paid_days}
                            onChange={(e) => updateAttField(idx, 'paid_days', e.target.value)}
                            style={{ width: '75px' }}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            value={row.overtime_hours}
                            onChange={(e) => updateAttField(idx, 'overtime_hours', e.target.value)}
                            style={{ width: '75px' }}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={row.other_earnings}
                            onChange={(e) => updateAttField(idx, 'other_earnings', e.target.value)}
                            style={{ width: '90px' }}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={row.other_deductions}
                            onChange={(e) => updateAttField(idx, 'other_deductions', e.target.value)}
                            style={{ width: '90px' }}
                          />
                        </td>
                        <td>
                          <input
                            type="text"
                            value={row.notes}
                            onChange={(e) => updateAttField(idx, 'notes', e.target.value)}
                            placeholder="Optional note"
                            style={{ width: '130px' }}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
