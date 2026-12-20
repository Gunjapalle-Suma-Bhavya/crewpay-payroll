import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api.js';
import { SignedDocViewer } from '../components/SignedDocViewer.jsx';

export function HrPortalPage() {
  const [tab, setTab] = useState('verification'); // 'verification' | 'payroll' | 'recon' | 'audit'
  const [sites, setSites] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [totalWorkers, setTotalWorkers] = useState(0);
  const [workerFilterStatus, setWorkerFilterStatus] = useState('ALL');
  const [workerSearch, setWorkerSearch] = useState('');
  const [workerOffset, setWorkerOffset] = useState(0);
  const pageSize = 25;
  const [selectedUserId, setSelectedUserId] = useState('');
  const [contractInput, setContractInput] = useState('');
  const [joiningDate, setJoiningDate] = useState('');
  const [hrRemarks, setHrRemarks] = useState('');

  // Payroll upload & validation state
  const [payrollMode, setPayrollMode] = useState('attendance'); // 'attendance' | 'csv'
  const [paySiteId, setPaySiteId] = useState('');
  const [payMonth, setPayMonth] = useState('2026-12');
  const [runId, setRunId] = useState('PAY-BLR01-2026-12');
  const [salaryFile, setSalaryFile] = useState(null);
  const [validationReport, setValidationReport] = useState(null);
  const [autoCalcReport, setAutoCalcReport] = useState(null);
  const [overrides, setOverrides] = useState({});
  const [runs, setRuns] = useState([]);

  // Reconciliation state
  const [reconRunId, setReconRunId] = useState('');
  const [reconRows, setReconRows] = useState([]);
  const [reconFile, setReconFile] = useState(null);

  // Audit logs
  const [auditLogs, setAuditLogs] = useState([]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  async function loadInitial(nextOffset = workerOffset, nextStatus = workerFilterStatus, nextQuery = workerSearch) {
    setError('');
    try {
      const qs = new URLSearchParams({
        limit: String(pageSize),
        offset: String(nextOffset),
        status: nextStatus,
        q: nextQuery,
      });
      const [sRes, wRes, rRes] = await Promise.all([
        apiFetch('/hr/sites'),
        apiFetch(`/hr/workers?${qs.toString()}`),
        apiFetch('/hr/payroll/runs'),
      ]);
      setSites(sRes.sites || []);
      setWorkers(wRes.workers || []);
      setTotalWorkers(wRes.total || 0);
      setRuns(rRes.runs || []);
      if (!paySiteId && sRes.sites?.length) setPaySiteId(sRes.sites[0].id);
      if (!reconRunId && rRes.runs?.length) setReconRunId(rRes.runs[0].run_id);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    loadInitial(workerOffset, workerFilterStatus, workerSearch);
  }, [workerOffset, workerFilterStatus]);

  useEffect(() => {
    if (tab === 'audit') {
      apiFetch('/hr/audit-logs')
        .then((d) => setAuditLogs(d.logs || []))
        .catch((err) => setError(err.message));
    }
  }, [tab]);

  useEffect(() => {
    if (tab === 'recon' && reconRunId) {
      apiFetch(`/hr/payroll/runs/${reconRunId}/rows`)
        .then((d) => setReconRows(d.rows || []))
        .catch((err) => setError(err.message));
    }
  }, [tab, reconRunId]);

  const selectedWorker = workers.find((w) => w.user_id === selectedUserId) || null;

  async function handleVerifyDoc(docId, status) {
    setError('');
    setMsg('');
    try {
      await apiFetch(`/hr/documents/${docId}/verify`, {
        method: 'PATCH',
        body: { status, remarks: status === 'REJECTED' ? 'Rejected by HR' : 'Verified by HR' },
      });
      setMsg(`Document marked ${status}.`);
      await loadInitial();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleSaveContract() {
    if (!selectedWorker) return;
    setError('');
    setMsg('');
    try {
      await apiFetch(`/hr/workers/${selectedWorker.user_id}/contract`, {
        method: 'PATCH',
        body: { naps_nats_contract_no: contractInput },
      });
      setMsg('NAPS/NATS government contract number saved.');
      await loadInitial();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleHrDecision(decision) {
    if (!selectedWorker) return;
    setError('');
    setMsg('');
    setBusy(true);
    try {
      await apiFetch(`/hr/workers/${selectedWorker.user_id}/verify`, {
        method: 'POST',
        body: {
          decision,
          expected_joining_date: joiningDate || undefined,
          remarks: hrRemarks,
        },
      });
      setMsg(`Worker HR verification updated: ${decision}.`);
      await loadInitial();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleValidateSheet(e) {
    e.preventDefault();
    if (!salaryFile) {
      setError('Select a Salary_Sheet.csv file first.');
      return;
    }
    setError('');
    setMsg('');
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', salaryFile);
      fd.append('month', payMonth);
      fd.append('site_id', paySiteId);
      fd.append('overrides', JSON.stringify(overrides));
      const data = await apiFetch('/hr/payroll/validate', {
        method: 'POST',
        body: fd,
        skipIdempotency: true,
      });
      setValidationReport(data.validation);
      setMsg(
        data.validation.errorCount === 0
          ? `All ${data.validation.totalRows} rows passed statutory validation.`
          : `${data.validation.errorCount} row(s) flagged with errors. Review table below.`
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishPayroll() {
    if (!salaryFile) return;
    setError('');
    setMsg('');
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', salaryFile);
      fd.append('run_id', runId);
      fd.append('month', payMonth);
      fd.append('site_id', paySiteId);
      fd.append('overrides', JSON.stringify(overrides));
      const data = await apiFetch('/hr/payroll/publish', {
        method: 'POST',
        body: fd,
        skipIdempotency: true,
      });
      setMsg(`Payroll run ${data.run.run_id} published! (${data.run.total_workers} workers, Net ₹${data.run.total_net})`);
      setReconRunId(data.run.run_id);
      await loadInitial();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleCalculateFromAttendance() {
    if (!paySiteId || !payMonth) return;
    setError('');
    setMsg('');
    setBusy(true);
    try {
      const data = await apiFetch('/hr/payroll/calculate-from-attendance', {
        method: 'POST',
        body: { site_id: paySiteId, month: payMonth, overrides },
      });
      setAutoCalcReport(data.calculation);
      setMsg(
        data.calculation.totalRows === 0
          ? 'No attendance records saved yet for this site & month. Ask the Site Supervisor to save attendance first.'
          : `Calculated ${data.calculation.totalRows} worker(s) from attendance (Gross ₹${data.calculation.totalGross}, Net ₹${data.calculation.totalNet}).`
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishFromAttendance() {
    if (!paySiteId || !payMonth || !runId) return;
    setError('');
    setMsg('');
    setBusy(true);
    try {
      const data = await apiFetch('/hr/payroll/publish-from-attendance', {
        method: 'POST',
        body: { run_id: runId, site_id: paySiteId, month: payMonth, overrides },
      });
      setMsg(`Calculated payroll run ${data.run.run_id} published! (${data.run.total_workers} workers, Net ₹${data.run.total_net})`);
      setReconRunId(data.run.run_id);
      await loadInitial();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleReconcile(e) {
    e.preventDefault();
    if (!reconRunId || !reconFile) {
      setError('Select a published run_id and bank transfer CSV.');
      return;
    }
    setError('');
    setMsg('');
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', reconFile);
      const data = await apiFetch(`/hr/payroll/${reconRunId}/reconcile`, {
        method: 'POST',
        body: fd,
        skipIdempotency: true,
      });
      setMsg(`Reconciled ${data.updatedCount} row(s). Unmatched: ${data.unmatched.length}`);
      const rData = await apiFetch(`/hr/payroll/runs/${reconRunId}/rows`);
      setReconRows(rData.rows || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container">
      {error && <div className="alert alert-error">{error}</div>}
      {msg && <div className="alert alert-success">{msg}</div>}

      <div className="tab-bar">
        <button type="button" className={`tab-btn ${tab === 'verification' ? 'active' : ''}`} onClick={() => setTab('verification')}>
          1. Worker Verification &amp; NAPS/NATS
        </button>
        <button type="button" className={`tab-btn ${tab === 'payroll' ? 'active' : ''}`} onClick={() => setTab('payroll')}>
          2. Payroll &amp; Attendance Calculation
        </button>
        <button type="button" className={`tab-btn ${tab === 'recon' ? 'active' : ''}`} onClick={() => setTab('recon')}>
          3. Bank Transfer Reconciliation
        </button>
        <button type="button" className={`tab-btn ${tab === 'audit' ? 'active' : ''}`} onClick={() => setTab('audit')}>
          4. Append-Only Audit Logs
        </button>
      </div>

      {/* TAB 1: WORKER VERIFICATION & NAPS/NATS */}
      {tab === 'verification' && (
        <>
          <div className="panel">
            <div className="panel-header-navy">
              <span>HR WORKER VERIFICATION QUEUE ({totalWorkers})</span>
              <button type="button" className="header-btn" onClick={() => loadInitial(workerOffset, workerFilterStatus, workerSearch)}>Refresh</button>
            </div>
            <div className="panel-body">
              <div style={{ display: 'flex', gap: '8px', marginBottom: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
                {['ALL', 'SUBMITTED', 'SUPERVISOR_APPROVED', 'HR_APPROVED', 'JOINED'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    className={`btn ${workerFilterStatus === st ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => { setWorkerOffset(0); setWorkerFilterStatus(st); }}
                  >
                    {st}
                  </button>
                ))}
                <form
                  onSubmit={(e) => { e.preventDefault(); setWorkerOffset(0); loadInitial(0, workerFilterStatus, workerSearch); }}
                  style={{ display: 'flex', gap: '6px', marginLeft: 'auto' }}
                >
                  <input
                    type="text"
                    placeholder="Search name / phone / emp code"
                    value={workerSearch}
                    onChange={(e) => setWorkerSearch(e.target.value)}
                    style={{ padding: '6px 8px', border: '1px solid #cbd5e1', borderRadius: '2px' }}
                  />
                  <button type="submit" className="btn btn-secondary">Search</button>
                </form>
              </div>
              <div className="table-wrap">
                <table className="portal-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Site</th>
                      <th>Apprentice / Contract</th>
                      <th>Emp Code</th>
                      <th>Status</th>
                      <th>Docs Verified</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {workers.map((w) => {
                      const verifiedCount = (w.documents || []).filter((d) => d.status === 'VERIFIED').length;
                      return (
                        <tr key={w.user_id}>
                          <td><strong>{w.name}</strong><div className="muted mono">{w.phone}</div></td>
                          <td className="mono">{w.site_code || '—'}</td>
                          <td>
                            {w.is_apprentice ? 'NAPS/NATS' : 'Regular'}
                            {w.is_apprentice && (
                              <div className="mono muted">{w.naps_nats_contract_no || 'MISSING CONTRACT'}</div>
                            )}
                          </td>
                          <td className="mono">{w.employee_code || '—'}</td>
                          <td><span className="badge">{w.status}</span></td>
                          <td>{verifiedCount} / {(w.documents || []).length}</td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-primary"
                              onClick={() => {
                                setSelectedUserId(w.user_id);
                                setContractInput(w.naps_nats_contract_no || '');
                                setJoiningDate(w.expected_joining_date ? String(w.expected_joining_date).slice(0, 10) : '');
                                setHrRemarks(w.hr_remarks || '');
                              }}
                            >
                              Open File
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px' }}>
                <span className="muted">
                  Showing {workers.length ? workerOffset + 1 : 0}–{workerOffset + workers.length} of {totalWorkers}
                </span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={workerOffset === 0}
                    onClick={() => setWorkerOffset(Math.max(0, workerOffset - pageSize))}
                  >
                    ← Prev
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={workerOffset + pageSize >= totalWorkers}
                    onClick={() => setWorkerOffset(workerOffset + pageSize)}
                  >
                    Next →
                  </button>
                </div>
              </div>
            </div>
          </div>

          {selectedWorker && (
            <div className="panel">
              <div className="panel-header">
                <span>HR FILE REVIEW — {selectedWorker.name} ({selectedWorker.status})</span>
                <button type="button" className="btn btn-secondary" onClick={() => setSelectedUserId('')}>Close</button>
              </div>
              <div className="panel-body">
                <div className="form-grid" style={{ marginBottom: '12px' }}>
                  <div><span className="muted">Aadhaar Last 4:</span> <strong className="mono">{selectedWorker.aadhaar_last4 || '—'}</strong></div>
                  <div><span className="muted">PAN:</span> <strong className="mono">{selectedWorker.pan_masked || '—'}</strong></div>
                  <div><span className="muted">Bank / IFSC:</span> <strong className="mono">XXXX{selectedWorker.bank_account_last4 || '----'} / {selectedWorker.ifsc_code || '—'}</strong></div>
                  <div><span className="muted">UAN Last 4:</span> <strong className="mono">{selectedWorker.uan_last4 || '—'}</strong></div>
                  <div><span className="muted">Monthly Wage:</span> <strong className="mono">{selectedWorker.monthly_wage_inr ? `₹${selectedWorker.monthly_wage_inr}` : 'Min Wage Default'}</strong></div>
                </div>
                <h4>1. Document Verification</h4>
                <div className="table-wrap" style={{ marginBottom: '14px' }}>
                  <table className="portal-table">
                    <thead>
                      <tr>
                        <th>Document</th>
                        <th>Status</th>
                        <th>Preview</th>
                        <th>HR Decision</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(selectedWorker.documents || []).map((doc) => (
                        <tr key={doc.id}>
                          <td>
                            <strong>{doc.doc_type}</strong>
                            {['EDUCATION_CERT', 'PAST_JOB_PROOF'].includes(doc.doc_type) && (
                              <span className="badge" style={{ marginLeft: '6px' }}>Optional</span>
                            )}
                          </td>
                          <td><span className={`badge ${doc.status === 'VERIFIED' ? 'badge-success' : doc.status === 'REJECTED' ? 'badge-danger' : ''}`}>{doc.status}</span></td>
                          <td><SignedDocViewer docId={doc.id} label={doc.doc_type} /></td>
                          <td style={{ display: 'flex', gap: '6px' }}>
                            <button type="button" className="btn btn-success" onClick={() => handleVerifyDoc(doc.id, 'VERIFIED')}>Verify</button>
                            <button type="button" className="btn btn-danger" onClick={() => handleVerifyDoc(doc.id, 'REJECTED')}>Reject</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {selectedWorker.is_apprentice && (
                  <div style={{ border: '1px solid #cbd5e1', padding: '12px', marginBottom: '14px', background: '#fffbeb' }}>
                    <strong>NAPS / NATS Apprentice Government Contract Gate</strong>
                    <div style={{ display: 'flex', gap: '10px', marginTop: '8px', flexWrap: 'wrap' }}>
                      <input
                        type="text"
                        placeholder="e.g. NAPS-2026-KA-884120"
                        value={contractInput}
                        onChange={(e) => setContractInput(e.target.value)}
                        style={{ padding: '7px 10px', border: '1px solid #cbd5e1', minWidth: '240px' }}
                      />
                      <button type="button" className="btn btn-primary" onClick={handleSaveContract}>
                        Save Contract Number
                      </button>
                    </div>
                  </div>
                )}

                <div className="form-grid">
                  <div className="form-field">
                    <label>Expected Joining Date</label>
                    <input type="date" value={joiningDate} onChange={(e) => setJoiningDate(e.target.value)} />
                  </div>
                  <div className="form-field">
                    <label>HR Remarks</label>
                    <input type="text" value={hrRemarks} onChange={(e) => setHrRemarks(e.target.value)} />
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-success" disabled={busy} onClick={() => handleHrDecision('APPROVE')}>
                    Approve Worker (HR_APPROVED)
                  </button>
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => handleHrDecision('SEND_BACK')}>
                    Send Back to Worker
                  </button>
                  <button type="button" className="btn btn-danger" disabled={busy} onClick={() => handleHrDecision('REJECT')}>
                    Reject
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* TAB 2: PAYROLL AUTO-CALCULATION, CSV VALIDATION & PUBLISH */}
      {tab === 'payroll' && (
        <div className="panel">
          <div className="panel-header-navy">PAYROLL: AUTO-CALCULATE FROM ATTENDANCE OR UPLOAD SALARY CSV</div>
          <div className="panel-body">
            <div className="tab-bar" style={{ marginBottom: '14px' }}>
              <button
                type="button"
                className={`tab-btn ${payrollMode === 'attendance' ? 'active' : ''}`}
                onClick={() => setPayrollMode('attendance')}
              >
                Auto-Calculate from Attendance
              </button>
              <button
                type="button"
                className={`tab-btn ${payrollMode === 'csv' ? 'active' : ''}`}
                onClick={() => setPayrollMode('csv')}
              >
                Upload &amp; Validate Salary_Sheet.csv
              </button>
            </div>

            <div className="form-grid">
              <div className="form-field">
                <label>Site</label>
                <select value={paySiteId} onChange={(e) => setPaySiteId(e.target.value)} required>
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>{s.site_code} — {s.site_name} ({s.state_code})</option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label>Payroll Month (YYYY-MM)</label>
                <input type="text" value={payMonth} onChange={(e) => setPayMonth(e.target.value)} required />
              </div>
              <div className="form-field">
                <label>Unique Run ID (Idempotent Publish Key)</label>
                <input type="text" value={runId} onChange={(e) => setRunId(e.target.value)} required />
              </div>
            </div>

            {payrollMode === 'attendance' ? (
              <div>
                <p className="muted" style={{ marginTop: 0 }}>
                  Computes Basic (80%), HRA (20%), Overtime (2× hourly rate), EPF (effective-dated rule), ESIC (≤₹21,000),
                  state PT slabs, and minimum wage compliance directly from site attendance records.
                </p>
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={handleCalculateFromAttendance}>
                    {busy ? 'Calculating...' : 'Calculate Salary from Attendance'}
                  </button>
                  {autoCalcReport && autoCalcReport.totalRows > 0 && autoCalcReport.errorCount === 0 && (
                    <button type="button" className="btn btn-success" disabled={busy} onClick={handlePublishFromAttendance}>
                      Publish Calculated Run ({runId})
                    </button>
                  )}
                </div>

                {autoCalcReport && (
                  <div style={{ marginTop: '16px' }}>
                    <div className="alert alert-warn">
                      <strong>Statutory Rule:</strong> {autoCalcReport.pfRuleCode} (PF Ceiling: ₹{autoCalcReport.pfCeilingInr}) |
                      ESIC Ceiling: ₹{autoCalcReport.esicCeilingInr} | Valid: {autoCalcReport.validCount}/{autoCalcReport.totalRows} |
                      Total Gross: ₹{autoCalcReport.totalGross} | Total Net: ₹{autoCalcReport.totalNet}
                    </div>
                    <div className="table-wrap">
                      <table className="portal-table">
                        <thead>
                          <tr>
                            <th>Emp Code</th>
                            <th>Worker</th>
                            <th>Days / OT Hrs</th>
                            <th>Basic / HRA / OT</th>
                            <th>Gross</th>
                            <th>EPF</th>
                            <th>ESIC</th>
                            <th>PT</th>
                            <th>Net Pay</th>
                            <th>Min Wage</th>
                          </tr>
                        </thead>
                        <tbody>
                          {autoCalcReport.rows.map((r) => (
                            <tr key={r.emp_code}>
                              <td className="mono">{r.emp_code}</td>
                              <td>{r.worker_name}<div className="muted">{r.skill_category}</div></td>
                              <td className="mono">{r.paid_days}d / {r.overtime_hours}h</td>
                              <td className="mono">{r.basic} / {r.hra} / {r.overtime_pay}</td>
                              <td className="mono">{r.gross}</td>
                              <td className="mono">{r.epf}</td>
                              <td className="mono">{r.esic}</td>
                              <td className="mono">{r.pt}</td>
                              <td className="mono"><strong>{r.net_pay}</strong></td>
                              <td>
                                <span className={`badge ${r.min_wage_compliant ? 'badge-success' : 'badge-danger'}`}>
                                  {r.min_wage_compliant ? 'OK' : `SHORTFALL (<₹${r.required_min_wage})`}
                                </span>
                                {r.issues.length > 0 && <div style={{ color: '#b91c1c', fontSize: '12px' }}>{r.issues.join('; ')}</div>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div>
                <p className="muted" style={{ marginTop: 0 }}>
                  CSV columns: <code className="mono">emp_code,paid_days,basic,hra,other_earnings,overtime_pay,gross,other_deductions</code>{' '}
                  (optional verification columns: <code className="mono">epf,esic,pt</code>).
                </p>
                <form onSubmit={handleValidateSheet}>
                  <div className="form-field" style={{ maxWidth: '380px' }}>
                    <label>Salary_Sheet.csv</label>
                    <input type="file" accept=".csv,text/csv" onChange={(e) => setSalaryFile(e.target.files?.[0] || null)} required />
                  </div>
                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                    <button type="submit" className="btn btn-primary" disabled={busy}>
                      {busy ? 'Validating...' : 'Validate Salary Sheet (Dry-Run)'}
                    </button>
                    {validationReport && validationReport.errorCount === 0 && (
                      <button type="button" className="btn btn-success" disabled={busy} onClick={handlePublishPayroll}>
                        Publish Payroll Run ({runId})
                      </button>
                    )}
                  </div>
                </form>

                {validationReport && (
                  <div style={{ marginTop: '16px' }}>
                    <div className="alert alert-warn">
                      <strong>Statutory Rule Applied:</strong> {validationReport.pfRuleCode} (PF Ceiling: ₹{validationReport.pfCeilingInr}) | ESIC Ceiling: ₹{validationReport.esicCeilingInr} | Valid Rows: {validationReport.validCount}/{validationReport.totalRows} | Total Gross: ₹{validationReport.totalGross} | Total Net: ₹{validationReport.totalNet}
                    </div>

                    <div className="table-wrap">
                      <table className="portal-table">
                        <thead>
                          <tr>
                            <th>Row</th>
                            <th>Emp Code</th>
                            <th>Days</th>
                            <th>Gross</th>
                            <th>EPF</th>
                            <th>ESIC</th>
                            <th>PT</th>
                            <th>Net Pay</th>
                            <th>Min Wage</th>
                            <th>Issues / HR Override</th>
                          </tr>
                        </thead>
                        <tbody>
                          {validationReport.rows.map((r) => (
                            <tr key={r.row}>
                              <td>{r.row}</td>
                              <td className="mono">{r.emp_code}</td>
                              <td>{r.paid_days}</td>
                              <td className="mono">{r.gross}</td>
                              <td className="mono">{r.epf}</td>
                              <td className="mono">{r.esic}</td>
                              <td className="mono">{r.pt}</td>
                              <td className="mono"><strong>{r.net_pay}</strong></td>
                              <td>
                                <span className={`badge ${r.min_wage_compliant ? 'badge-success' : 'badge-danger'}`}>
                                  {r.min_wage_compliant ? 'OK' : `SHORTFALL (<₹${r.required_min_wage})`}
                                </span>
                              </td>
                              <td>
                                {r.issues.length > 0 && (
                                  <div style={{ color: '#b91c1c', fontSize: '12px' }}>{r.issues.join('; ')}</div>
                                )}
                                {!r.min_wage_compliant && (
                                  <input
                                    type="text"
                                    placeholder="HR Min-Wage Override Reason"
                                    value={overrides[r.emp_code] || ''}
                                    onChange={(e) => setOverrides({ ...overrides, [r.emp_code]: e.target.value })}
                                    style={{ marginTop: '4px', padding: '4px 6px', width: '100%', border: '1px solid #cbd5e1' }}
                                  />
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: BANK RECONCILIATION */}
      {tab === 'recon' && (
        <div className="panel">
          <div className="panel-header-navy">BANK TRANSFER RECONCILIATION</div>
          <div className="panel-body">
            <p className="muted" style={{ marginTop: 0 }}>
              CSV columns: <code className="mono">emp_code,bank_status,utr_number,credited_amount,remarks</code>{' '}
              (allowed <code className="mono">bank_status</code>: Credited, Partly credited, Returned, Pending).
            </p>
            <form onSubmit={handleReconcile} style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: '16px' }}>
              <div className="form-field" style={{ marginBottom: 0 }}>
                <label>Published Payroll Run</label>
                <select value={reconRunId} onChange={(e) => setReconRunId(e.target.value)}>
                  <option value="">-- Select Run --</option>
                  {runs.map((r) => (
                    <option key={r.run_id} value={r.run_id}>
                      {r.run_id} ({r.month} • {r.total_workers} workers)
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field" style={{ marginBottom: 0 }}>
                <label>Bank Transfer CSV</label>
                <input type="file" accept=".csv,text/csv" onChange={(e) => setReconFile(e.target.files?.[0] || null)} required />
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Apply Bank Reconciliation
              </button>
            </form>

            <div className="table-wrap">
              <table className="portal-table">
                <thead>
                  <tr>
                    <th>Emp Code</th>
                    <th>Worker</th>
                    <th>Net Pay (₹)</th>
                    <th>Payout Status</th>
                    <th>UTR Number</th>
                    <th>Credited (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  {reconRows.map((row) => (
                    <tr key={row.id}>
                      <td className="mono">{row.emp_code}</td>
                      <td>{row.worker_name}</td>
                      <td className="mono">{Number(row.net_pay).toFixed(2)}</td>
                      <td>
                        <span className={`badge ${row.status === 'Credited' ? 'badge-success' : row.status === 'Returned' ? 'badge-danger' : 'badge-warn'}`}>
                          {row.status}
                        </span>
                      </td>
                      <td className="mono">{row.utr_number || '—'}</td>
                      <td className="mono">{row.credited_amount !== null ? Number(row.credited_amount).toFixed(2) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: APPEND-ONLY AUDIT LOGS */}
      {tab === 'audit' && (
        <div className="panel">
          <div className="panel-header-navy">IMMUTABLE APPEND-ONLY AUDIT LOGS</div>
          <div className="panel-body">
            <div className="table-wrap">
              <table className="portal-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Timestamp</th>
                    <th>Actor Role</th>
                    <th>Entity</th>
                    <th>Action</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="mono">{log.id}</td>
                      <td className="mono">{new Date(log.created_at).toLocaleString()}</td>
                      <td><span className="badge">{log.actor_role || 'SYSTEM'}</span></td>
                      <td className="mono">{log.entity_type}:{log.entity_id}</td>
                      <td><strong>{log.action}</strong></td>
                      <td className="mono" style={{ fontSize: '11px' }}>{JSON.stringify(log.details)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
