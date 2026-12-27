const KNOWN_ENTITIES = [
  { key: 'SkyRover',  name: 'SkyRover / Knowact' },
  { key: 'Knowact',   name: 'SkyRover / Knowact' },
  { key: 'Cogito',    name: 'Cogito Tech / SPECTA' },
  { key: 'SPECTA',    name: 'Cogito Tech / SPECTA' },
  { key: 'Autel',     name: 'Autel Robotics' },
  { key: 'Anzu',      name: 'Anzu Robotics' },
];

function severity(flag) {
  const value = String(flag.severity || flag.level || '').trim().toLowerCase();
  return ['critical', 'warning', 'high', 'info', 'prediction'].includes(value) ? value : 'unknown';
}

function scoreEntities(flags) {
  const map = new Map();
  for (const flag of flags) {
    const text = [flag.title, flag.detail].join(' ').toLowerCase();
    const matched = new Set();
    for (const { key, name } of KNOWN_ENTITIES) {
      if (!text.includes(key.toLowerCase()) || matched.has(name)) continue;
      matched.add(name);
      const counts = map.get(name) || { name, critical: 0, high: 0, warning: 0, info: 0, prediction: 0, unknown: 0 };
      counts[severity(flag)]++;
      map.set(name, counts);
    }
  }
  return [...map.values()];
}

function evidenceFrom(brief) {
  const digest = brief?.collector_evidence;
  if (!digest) return null;
  const rows = (items, key) => (Array.isArray(items) ? items : []).slice(0, 8).map(item => ({
    date: String(item.pub_date || item.date || '').slice(0, 10),
    title: String(item[key] || '').slice(0, 240),
    url: String(item.url || '').slice(0, 2048),
    observation_id: String(item.observation_id || '').slice(0, 60),
    flag_id: String(item.flag_id || '').slice(0, 80)
  })).filter(item => /^https:\/\//i.test(item.url) && item.title);
  return { collected_at: digest.collected_at, headlines: rows(digest.headlines, 'title'),
    obligations: rows(digest.obligations, 'program'), priced_count: digest.priced_count,
    vendor_count: digest.vendor_count, reference_count: digest.reference_count };
}

// The browser preview and the authorized report must use the same calculation.
export function reportInputs(flags, brief) {
  if (!Array.isArray(flags)) throw new Error('Flag feed unavailable');
  const evidence = evidenceFrom(brief);
  const counts = { total: flags.length, critical: 0, warning: 0, high: 0, info: 0, prediction: 0, unknown: 0 };
  for (const flag of flags) counts[severity(flag)]++;
  const current = flags.filter(f => f.evidence_window !== 'background');
  const entityScores = scoreEntities(current);
  const critical = current.filter(f => severity(f) === 'critical').slice(0, 5)
    .map(f => ({title: String(f.title || '').slice(0, 220), detail: String(f.detail || '').slice(0, 600),
      date: f.evidence_date || f.source_published_at || null}));

  return {evidence, counts, current, entityScores, critical};
}
