// Recorded catalog flags are evidence inputs, never whole-configuration approval.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CatalogScreening = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function flag(record, key) {
    const values = [record && record[key], record && record.compliance && record.compliance[key]]
      .filter(value => typeof value === 'boolean');
    if (!values.length || values.some(value => value !== values[0])) return null;
    return values[0];
  }
  function tier(record) {
    const ndaa = flag(record, 'ndaa_compliant');
    if (ndaa === null) return 'unknown';
    if (ndaa === false) return 'orange';
    return flag(record, 'blue_uas') === true ? 'green' : 'yellow';
  }
  function evidence(record) {
    const p = record || {};
    const source = [p.source_url, p.doc_url, p.link, p.verification && p.verification.source_url]
      .find(value => typeof value === 'string' && /^https?:\/\//i.test(value)) || null;
    const stamp = p.last_verified_at || (p.verification && p.verification.audited_at);
    const time = typeof stamp === 'string' && stamp.trim() ? Date.parse(stamp) : NaN;
    return { source, verifiedAt: Number.isFinite(time) ? new Date(time).toISOString() : null };
  }
  function summarize(pids, components) {
    const records = new Map();
    for (const rows of Object.values(components || {})) {
      if (!Array.isArray(rows)) continue;
      for (const record of rows) if (record && record.pid) records.set(record.pid, record);
    }
    const unique = [...new Set(pids || [])];
    const rows = unique.map(pid => {
      const record = records.get(pid);
      return { pid, record: record || null, ndaa: flag(record, 'ndaa_compliant'), ...evidence(record) };
    });
    return {
      rows,
      recordedTrue: rows.filter(row => row.ndaa === true).length,
      recordedFalse: rows.filter(row => row.ndaa === false).length,
      unknown: rows.filter(row => row.ndaa === null).length,
      missing: rows.filter(row => !row.record).length,
    };
  }
  // Assess only the dedicated record. A product URL is never a substitute.
  function assess(record, now = Date.now()) {
    const p = record || {};
    const e = p.ndaa_evidence || {};
    const text = v => typeof v === 'string' ? v.trim() : '';
    let source = '';
    try {
      const url = new URL(text(e.source_url));
      if (/^https?:$/.test(url.protocol) && !url.username && !url.password) source=url.href;
    } catch {}
    const scope=text(e.scope), configuration=text(e.configuration), date=text(e.reviewed_at);
    const missing=[];
    if (!source) missing.push('assessment source URL');
    if (!scope) missing.push('assessment scope');
    if (!configuration) missing.push('exact configuration');
    if (!/^\d{4}-\d\d-\d\d(?:T|$)/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date.slice(0,10)).toISOString().slice(0,10)!==date.slice(0,10) || Date.parse(date)>now)
      missing.push('valid review date');
    const value=flag(p,'ndaa_compliant');
    const conflict=p.ndaa_conflict===true || (typeof p.ndaa_compliant==='boolean' &&
      typeof p.compliance?.ndaa_compliant==='boolean' && value===null);
    if (conflict) missing.push('resolve conflicting determinations');
    else if (value===null) missing.push('documented determination');
    const status=text(p.ndaa_evidence_status);
    if (status.startsWith('unknown')) missing.push('review of undocumented assessment');
    if (e.pid && e.pid!==p.pid || e.revision && e.revision!==(p.hardware_revision??p.revision) ||
        e.variant && e.variant!==p.catalog_variant?.label ||
        ['out_of_scope','invalid','conflict'].includes(status))
      missing.push('assessment for this exact part and revision');
    const result=missing.length ? null : value;
    const label=result===null?'Unknown':result?'Recorded yes':'Recorded no';
    const summary=['NDAA '+label, 'Source '+(source||'missing'), 'Scope '+(scope||'missing'),
      'Configuration '+(configuration||'missing'), 'Reviewed '+(date||'missing'),
      missing.length?'Needed — '+missing.join(', '):''].filter(Boolean).join(' · ');
    return {result,label,source,scope,configuration,date,missing,conflict,summary};
  }
  return { assess, flag, tier, evidence, summarize };
});
