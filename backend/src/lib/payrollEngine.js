import { parse } from 'csv-parse/sync';

export function getMonthDays(monthStr) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthStr || '')) {
    const err = new Error('month must be in YYYY-MM format');
    err.status = 422;
    err.code = 'INVALID_MONTH';
    throw err;
  }
  const [year, month] = monthStr.split('-').map(Number);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const periodEnd = `${monthStr}-${String(days).padStart(2, '0')}`;
  return { year, month, monthDays: days, periodEnd };
}

function toMoney(val) {
  const num = Number(val);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : NaN;
}

export async function loadStatutoryContext(client, periodEnd, stateCode) {
  const pfRes = await client.query(
    `SELECT * FROM statutory_pf_rules
     WHERE effective_from <= $1::date AND (effective_to IS NULL OR effective_to >= $1::date)
     ORDER BY effective_from DESC LIMIT 1`,
    [periodEnd]
  );
  const esicRes = await client.query(
    `SELECT * FROM statutory_esic_rules
     WHERE effective_from <= $1::date AND (effective_to IS NULL OR effective_to >= $1::date)
     ORDER BY effective_from DESC LIMIT 1`,
    [periodEnd]
  );
  const ptRes = await client.query(
    `SELECT * FROM statutory_pt_slabs
     WHERE state_code = $1 AND effective_from <= $2::date AND (effective_to IS NULL OR effective_to >= $2::date)
     ORDER BY min_gross_inr ASC`,
    [stateCode, periodEnd]
  );
  const mwRes = await client.query(
    `SELECT * FROM minimum_wage_rates
     WHERE state_code = $1 AND effective_from <= $2::date AND (effective_to IS NULL OR effective_to >= $2::date)`,
    [stateCode, periodEnd]
  );

  return {
    pfRule: pfRes.rows[0] || {
      rule_code: 'PF_DEFAULT',
      wage_ceiling_inr: 25000,
      employee_rate: 0.12,
      employer_epf_rate: 0.0367,
      employer_eps_rate: 0.0833,
      eps_wage_ceiling_inr: 15000,
    },
    esicRule: esicRes.rows[0] || {
      rule_code: 'ESIC_DEFAULT',
      gross_ceiling_inr: 21000,
      employee_rate: 0.0075,
      employer_rate: 0.0325,
    },
    ptSlabs: ptRes.rows,
    minWages: mwRes.rows,
  };
}

export function lookupPtTax(ptSlabs, gross) {
  for (const slab of ptSlabs) {
    const min = Number(slab.min_gross_inr);
    const max = slab.max_gross_inr === null ? Infinity : Number(slab.max_gross_inr);
    if (gross >= min && gross <= max) {
      return Number(slab.tax_amount_inr);
    }
  }
  return 0;
}

export function parseAndValidateSalaryCsv(csvBuffer) {
  const records = parse(csvBuffer, {
    columns: (headers) => headers.map((h) => String(h).trim().toLowerCase()),
    skip_empty_lines: true,
    trim: true,
  });
  if (!records.length) {
    const err = new Error('Uploaded Salary_Sheet.csv is empty.');
    err.status = 422;
    err.code = 'EMPTY_SALARY_SHEET';
    throw err;
  }
  const required = ['emp_code', 'paid_days', 'basic', 'hra', 'other_earnings', 'overtime_pay', 'gross'];
  const presentCols = Object.keys(records[0]);
  const missing = required.filter((col) => !presentCols.includes(col));
  if (missing.length) {
    const err = new Error(`Salary_Sheet.csv missing required columns: ${missing.join(', ')}`);
    err.status = 422;
    err.code = 'INVALID_SHEET_SCHEMA';
    err.details = { missing };
    throw err;
  }
  return records;
}

export async function validatePayrollSheetRows(client, { csvBuffer, month, siteId, overrides = {} }) {
  const { monthDays, periodEnd } = getMonthDays(month);
  const rawRows = parseAndValidateSalaryCsv(csvBuffer);

  const siteRes = await client.query(`SELECT id, site_code, state_code, zone FROM sites WHERE id = $1`, [siteId]);
  if (!siteRes.rows.length) {
    const err = new Error('Selected site_id does not exist');
    err.status = 422;
    err.code = 'SITE_NOT_FOUND';
    throw err;
  }
  const site = siteRes.rows[0];
  const statutory = await loadStatutoryContext(client, periodEnd, site.state_code);

  const empCodes = rawRows.map((r) => String(r.emp_code || '').trim()).filter(Boolean);
  const workersRes = await client.query(
    `SELECT wp.user_id, wp.employee_code, wp.skill_category, wp.status, wp.site_id, u.name
     FROM worker_profiles wp
     JOIN users u ON u.id = wp.user_id
     WHERE wp.employee_code = ANY($1::text[])`,
    [empCodes]
  );
  const workerMap = new Map(workersRes.rows.map((w) => [w.employee_code, w]));

  const validatedRows = [];
  const errors = [];
  const seenEmpCodes = new Set();

  for (let i = 0; i < rawRows.length; i += 1) {
    const rowNum = i + 2; // 1-indexed + header
    const r = rawRows[i];
    const empCode = String(r.emp_code || '').trim();
    const rowErrors = [];

    if (!empCode) {
      rowErrors.push('Missing emp_code');
    } else if (seenEmpCodes.has(empCode)) {
      rowErrors.push(`Duplicate emp_code ${empCode} in CSV`);
    }
    seenEmpCodes.add(empCode);

    const worker = workerMap.get(empCode);
    if (!worker) {
      rowErrors.push(`Unknown employee_code ${empCode}`);
    } else if (worker.site_id !== site.id) {
      rowErrors.push(`Worker ${empCode} belongs to a different site`);
    } else if (worker.status !== 'JOINED') {
      rowErrors.push(`Worker ${empCode} status is ${worker.status} (must be JOINED)`);
    }

    const paidDays = toMoney(r.paid_days);
    const basic = toMoney(r.basic);
    const hra = toMoney(r.hra || 0);
    const otherEarnings = toMoney(r.other_earnings || 0);
    const overtimePay = toMoney(r.overtime_pay || 0);
    const gross = toMoney(r.gross);
    const otherDeductions = toMoney(r.other_deductions || 0);

    if (!Number.isFinite(paidDays) || paidDays < 0 || paidDays > monthDays) {
      rowErrors.push(`paid_days (${r.paid_days}) must be between 0 and ${monthDays}`);
    }
    if ([basic, hra, otherEarnings, overtimePay, gross, otherDeductions].some((n) => !Number.isFinite(n) || n < 0)) {
      rowErrors.push('Numeric earnings/deductions contain invalid or negative values');
    }

    const earningsSum = toMoney(basic + hra + otherEarnings + overtimePay);
    if (Number.isFinite(gross) && Math.abs(gross - earningsSum) > 1.0) {
      rowErrors.push(`gross (${gross}) does not equal sum of earnings (${earningsSum})`);
    }

    // Statutory EPF
    const pfCeiling = Number(statutory.pfRule.wage_ceiling_inr);
    const pfWage = Math.min(basic, pfCeiling);
    const calcEpf = Math.round(pfWage * Number(statutory.pfRule.employee_rate));
    const epsWage = Math.min(basic, Number(statutory.pfRule.eps_wage_ceiling_inr));
    const calcEpsEr = Math.round(epsWage * Number(statutory.pfRule.employer_eps_rate));
    const calcEpfEr = Math.round(pfWage * Number(statutory.pfRule.employee_rate)) - calcEpsEr;

    // If CSV provides epf column, verify it matches statutory calc within ₹2 rounding
    if (r.epf !== undefined && r.epf !== '') {
      const sheetEpf = toMoney(r.epf);
      if (Math.abs(sheetEpf - calcEpf) > 2) {
        rowErrors.push(`Sheet EPF (${sheetEpf}) mismatches statutory EPF (${calcEpf}) under ${statutory.pfRule.rule_code}`);
      }
    }

    // Statutory ESIC (gross <= 21000, rounded UP)
    const esicCeiling = Number(statutory.esicRule.gross_ceiling_inr);
    const esicApplicable = gross <= esicCeiling && gross > 0;
    const calcEsic = esicApplicable ? Math.ceil(gross * Number(statutory.esicRule.employee_rate)) : 0;
    const calcEsicEr = esicApplicable ? Math.ceil(gross * Number(statutory.esicRule.employer_rate)) : 0;

    if (r.esic !== undefined && r.esic !== '') {
      const sheetEsic = toMoney(r.esic);
      if (Math.abs(sheetEsic - calcEsic) > 1) {
        rowErrors.push(`Sheet ESIC (${sheetEsic}) mismatches statutory ESIC (${calcEsic})`);
      }
    }

    // Statutory PT
    const calcPt = lookupPtTax(statutory.ptSlabs, gross);
    if (r.pt !== undefined && r.pt !== '') {
      const sheetPt = toMoney(r.pt);
      if (Math.abs(sheetPt - calcPt) > 1) {
        rowErrors.push(`Sheet PT (${sheetPt}) mismatches state ${site.state_code} PT slab (${calcPt})`);
      }
    }

    // Minimum Wage Compliance
    const skillCat = worker?.skill_category || 'UNSKILLED';
    const mwRate = statutory.minWages.find((m) => m.skill_category === skillCat && m.zone === site.zone);
    let minWageCompliant = true;
    let requiredMinForDays = 0;
    if (mwRate && paidDays > 0) {
      requiredMinForDays = toMoney(Number(mwRate.daily_rate_inr) * paidDays);
      if (gross + 1 < requiredMinForDays) {
        minWageCompliant = false;
      }
    }
    const overrideNote = overrides[empCode] ? String(overrides[empCode]).trim() : null;
    if (!minWageCompliant && !overrideNote) {
      rowErrors.push(
        `Minimum wage shortfall for ${skillCat}: gross ₹${gross} < required ₹${requiredMinForDays} (provide HR override reason)`
      );
    }

    const netPay = toMoney(gross - (calcEpf + calcEsic + calcPt + otherDeductions));
    if (netPay < 0) {
      rowErrors.push(`Computed net_pay (₹${netPay}) cannot be negative`);
    }

    if (rowErrors.length > 0) {
      errors.push({ row: rowNum, emp_code: empCode || `ROW_${rowNum}`, issues: rowErrors });
    }

    validatedRows.push({
      row: rowNum,
      emp_code: empCode,
      worker_user_id: worker?.user_id || null,
      worker_name: worker?.name || String(r.worker_name || empCode),
      paid_days: paidDays,
      basic,
      hra,
      other_earnings: otherEarnings,
      overtime_pay: overtimePay,
      gross,
      epf: calcEpf,
      epf_employer: calcEpfEr + calcEpsEr,
      esic: calcEsic,
      esic_employer: calcEsicEr,
      pt: calcPt,
      other_deductions: otherDeductions,
      net_pay: netPay,
      min_wage_compliant: minWageCompliant,
      min_wage_override_note: overrideNote,
      required_min_wage: requiredMinForDays,
      valid: rowErrors.length === 0,
      issues: rowErrors,
    });
  }

  return {
    site,
    month,
    monthDays,
    periodEnd,
    pfRuleCode: statutory.pfRule.rule_code,
    pfCeilingInr: Number(statutory.pfRule.wage_ceiling_inr),
    esicCeilingInr: Number(statutory.esicRule.gross_ceiling_inr),
    totalRows: validatedRows.length,
    errorCount: errors.length,
    validCount: validatedRows.length - errors.length,
    totalGross: toMoney(validatedRows.reduce((s, r) => s + (Number.isFinite(r.gross) ? r.gross : 0), 0)),
    totalNet: toMoney(validatedRows.reduce((s, r) => s + (Number.isFinite(r.net_pay) ? r.net_pay : 0), 0)),
    errors,
    rows: validatedRows,
  };
}

export function parseBankTransferCsv(csvBuffer) {
  const records = parse(csvBuffer, {
    columns: (headers) => headers.map((h) => String(h).trim().toLowerCase()),
    skip_empty_lines: true,
    trim: true,
  });
  if (!records.length) {
    const err = new Error('Uploaded bank transfer CSV is empty.');
    err.status = 422;
    err.code = 'EMPTY_RECON_SHEET';
    throw err;
  }
  const required = ['emp_code', 'bank_status'];
  const present = Object.keys(records[0]);
  const missing = required.filter((c) => !present.includes(c));
  if (missing.length) {
    const err = new Error(`Bank transfer CSV missing columns: ${missing.join(', ')}`);
    err.status = 422;
    err.code = 'INVALID_RECON_SCHEMA';
    throw err;
  }
  return records;
}

/**
 * Automated attendance -> salary calculation engine.
 * Reads saved attendance_records (or provided entries) for a site + month and applies
 * effective-dated minimum wages, 80/20 basic/HRA split, 2x OT rate, EPF, ESIC, and PT.
 */
export async function calculateSalaryFromAttendance(client, { siteId, month, overrides = {}, entries = null }) {
  const { monthDays, periodEnd } = getMonthDays(month);

  const siteRes = await client.query(`SELECT id, site_code, site_name, state_code, zone FROM sites WHERE id = $1`, [
    siteId,
  ]);
  if (!siteRes.rows.length) {
    const err = new Error('Selected site_id does not exist');
    err.status = 422;
    err.code = 'SITE_NOT_FOUND';
    throw err;
  }
  const site = siteRes.rows[0];
  const statutory = await loadStatutoryContext(client, periodEnd, site.state_code);

  const workersRes = await client.query(
    `SELECT wp.user_id, wp.employee_code, wp.skill_category, wp.monthly_wage_inr, wp.status, u.name
     FROM worker_profiles wp
     JOIN users u ON u.id = wp.user_id
     WHERE wp.site_id = $1 AND wp.status = 'JOINED' AND wp.employee_code IS NOT NULL
     ORDER BY wp.employee_code`,
    [site.id]
  );

  let attRows;
  if (Array.isArray(entries) && entries.length > 0) {
    attRows = entries;
  } else {
    const attRes = await client.query(
      `SELECT worker_user_id, paid_days, overtime_hours, other_earnings, other_deductions, notes
       FROM attendance_records
       WHERE site_id = $1 AND month = $2`,
      [site.id, month]
    );
    attRows = attRes.rows;
  }

  const workerMap = new Map(workersRes.rows.map((w) => [w.user_id, w]));
  const calculatedRows = [];
  const errors = [];

  for (let i = 0; i < attRows.length; i += 1) {
    const entry = attRows[i];
    const worker = workerMap.get(entry.worker_user_id);
    if (!worker) {
      errors.push({
        row: i + 1,
        emp_code: entry.emp_code || entry.worker_user_id,
        issues: ['Worker is not JOINED at the selected site'],
      });
      continue;
    }

    const rowIssues = [];
    const paidDays = toMoney(entry.paid_days);
    const overtimeHours = toMoney(entry.overtime_hours || 0);
    const otherEarnings = toMoney(entry.other_earnings || 0);
    const otherDeductions = toMoney(entry.other_deductions || 0);

    if (!Number.isFinite(paidDays) || paidDays < 0 || paidDays > monthDays) {
      rowIssues.push(`paid_days (${entry.paid_days}) must be between 0 and ${monthDays}`);
    }
    if ([overtimeHours, otherEarnings, otherDeductions].some((n) => !Number.isFinite(n) || n < 0)) {
      rowIssues.push('Overtime hours, other earnings, and deductions must be non-negative numbers');
    }

    const mwRate = statutory.minWages.find(
      (m) => m.skill_category === worker.skill_category && m.zone === site.zone
    );
    const minDailyRate = mwRate ? Number(mwRate.daily_rate_inr) : 600;
    const minMonthlyRate = mwRate ? Number(mwRate.monthly_rate_inr) : minDailyRate * 26;

    const configuredMonthly =
      worker.monthly_wage_inr !== null && Number(worker.monthly_wage_inr) > 0
        ? Number(worker.monthly_wage_inr)
        : minMonthlyRate;

    // Pro-rate monthly wage on 26 working days standard (or monthDays if paidDays > 26)
    const denominator = paidDays > 26 ? monthDays : 26;
    const baseEarned = toMoney((configuredMonthly / denominator) * (Number.isFinite(paidDays) ? paidDays : 0));
    const basic = toMoney(baseEarned * 0.8);
    const hra = toMoney(baseEarned - basic);
    const hourlyRate = configuredMonthly / (26 * 8);
    const overtimePay = toMoney(
      (Number.isFinite(overtimeHours) ? overtimeHours : 0) * hourlyRate * 2
    );
    const gross = toMoney(
      basic + hra + (Number.isFinite(otherEarnings) ? otherEarnings : 0) + overtimePay
    );

    // Statutory EPF
    const pfCeiling = Number(statutory.pfRule.wage_ceiling_inr);
    const pfWage = Math.min(basic, pfCeiling);
    const calcEpf = Math.round(pfWage * Number(statutory.pfRule.employee_rate));
    const epsWage = Math.min(basic, Number(statutory.pfRule.eps_wage_ceiling_inr));
    const calcEpsEr = Math.round(epsWage * Number(statutory.pfRule.employer_eps_rate));
    const calcEpfEr = Math.round(pfWage * Number(statutory.pfRule.employee_rate)) - calcEpsEr;

    // Statutory ESIC (gross <= 21000, rounded UP)
    const esicCeiling = Number(statutory.esicRule.gross_ceiling_inr);
    const esicApplicable = gross <= esicCeiling && gross > 0;
    const calcEsic = esicApplicable ? Math.ceil(gross * Number(statutory.esicRule.employee_rate)) : 0;
    const calcEsicEr = esicApplicable ? Math.ceil(gross * Number(statutory.esicRule.employer_rate)) : 0;

    // Statutory PT
    const calcPt = lookupPtTax(statutory.ptSlabs, gross);

    // Minimum wage check
    const requiredMinForDays =
      mwRate && paidDays > 0 ? toMoney(Number(mwRate.daily_rate_inr) * paidDays) : 0;
    const minWageCompliant = !(mwRate && paidDays > 0 && gross + 1 < requiredMinForDays);
    const overrideNote = overrides[worker.employee_code] ? String(overrides[worker.employee_code]).trim() : null;
    if (!minWageCompliant && !overrideNote) {
      rowIssues.push(
        `Minimum wage shortfall for ${worker.skill_category}: gross ₹${gross} < required ₹${requiredMinForDays}`
      );
    }

    const netPay = toMoney(gross - (calcEpf + calcEsic + calcPt + (Number.isFinite(otherDeductions) ? otherDeductions : 0)));
    if (netPay < 0) {
      rowIssues.push(`Computed net_pay (₹${netPay}) cannot be negative`);
    }

    if (rowIssues.length > 0) {
      errors.push({ row: i + 1, emp_code: worker.employee_code, issues: rowIssues });
    }

    calculatedRows.push({
      row: i + 1,
      emp_code: worker.employee_code,
      worker_user_id: worker.user_id,
      worker_name: worker.name,
      skill_category: worker.skill_category,
      monthly_wage_rate: configuredMonthly,
      paid_days: paidDays,
      overtime_hours: overtimeHours,
      basic,
      hra,
      other_earnings: otherEarnings,
      overtime_pay: overtimePay,
      gross,
      epf: calcEpf,
      epf_employer: calcEpfEr + calcEpsEr,
      esic: calcEsic,
      esic_employer: calcEsicEr,
      pt: calcPt,
      other_deductions: otherDeductions,
      net_pay: netPay,
      min_wage_compliant: minWageCompliant,
      min_wage_override_note: overrideNote,
      required_min_wage: requiredMinForDays,
      valid: rowIssues.length === 0,
      issues: rowIssues,
    });
  }

  return {
    source: 'ATTENDANCE_AUTO_CALC',
    site,
    month,
    monthDays,
    periodEnd,
    pfRuleCode: statutory.pfRule.rule_code,
    pfCeilingInr: Number(statutory.pfRule.wage_ceiling_inr),
    esicCeilingInr: Number(statutory.esicRule.gross_ceiling_inr),
    totalRows: calculatedRows.length,
    errorCount: errors.length,
    validCount: calculatedRows.length - errors.length,
    totalGross: toMoney(calculatedRows.reduce((s, r) => s + (Number.isFinite(r.gross) ? r.gross : 0), 0)),
    totalNet: toMoney(calculatedRows.reduce((s, r) => s + (Number.isFinite(r.net_pay) ? r.net_pay : 0), 0)),
    errors,
    rows: calculatedRows,
  };
}
