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

function sourceDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value)) return null;
  const day = value.slice(0, 10);
  const parsed = Date.parse(day);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().startsWith(day) ? day : null;
}

function evidenceFrom(brief) {
  const digest = brief?.collector_evidence;
  if (!digest) return null;
  const rows = (items, key) => (Array.isArray(items) ? items : []).slice(0, 8).map(item => ({
    first_collected_at: String(item.first_collected_at || '').slice(0, 10),
    date: sourceDay(key === 'title' ? item.pub_date : item.date),
    title: String(item[key] || '').slice(0, 240),
    url: String(item.url || '').slice(0, 2048),
    observation_id: String(item.observation_id || '').slice(0, 60),
    flag_id: String(item.flag_id || '').slice(0, 80)
  })).filter(item => /^https:\/\//i.test(item.url) && item.title);
  return { collected_at: digest.collected_at, headlines: rows(digest.headlines, 'title'),
    obligations: rows(digest.obligations, 'program'), priced_count: digest.priced_count,
    vendor_count: digest.vendor_count, reference_count: digest.reference_count };
}

const changes = new Set(['new', 'changed', 'escalated', 'deescalated', 'contradicted', 'resolved']);
const rank = ['critical', 'high', 'warning', 'info', 'prediction', 'unknown'];

function signal(f) {
  const published = sourceDay(f.source_published_at);
  return {
    id: String(f.id || '').slice(0, 100), severity: severity(f),
    title: String(f.title || '').slice(0, 220), detail: String(f.detail || '').slice(0, 400),
    change_kind: f.change_kind || 'baseline',
    date: published || sourceDay(f.first_seen),
    date_basis: published ? 'Published' : 'First indexed',
    changed_at: f.changed_at?.slice(0, 10) || null,
  };
}

function priority(a, b) {
  return rank.indexOf(a.severity) - rank.indexOf(b.severity)
    || (b.date || '').localeCompare(a.date || '') || a.id.localeCompare(b.id);
}

// A repeat crawl never promotes a standing flag through a linked headline.
// Unflagged records need an original receipt in this UTC edition.
function additions(evidence, edition, developments) {
  const ids = new Set(developments.map(f => f.id).filter(Boolean));
  const include = r => r.flag_id ? ids.has(r.flag_id)
    : Boolean(edition && r.first_collected_at === edition && r.date && r.date <= edition);
  return {
    headlines: (evidence?.headlines || []).filter(include),
    obligations: (evidence?.obligations || []).filter(include),
  };
}

// The browser preview and the authorized report must use the same calculation.
export function reportInputs(flags, brief) {
  if (!Array.isArray(flags)) throw new Error('Flag feed unavailable');
  const evidence = evidenceFrom(brief);
  const counts = { total: flags.length, critical: 0, warning: 0, high: 0, info: 0, prediction: 0, unknown: 0 };
  for (const flag of flags) counts[severity(flag)]++;
  const current = flags.filter(f => f.evidence_window !== 'background');
  const entityScores = scoreEntities(current);
  const edition = brief?.date || brief?.generated_at?.slice(0, 10);
  const developments = [], standingWatch = [];
  for (const flag of current) {
    const row = signal(flag);
    const material = changes.has(row.change_kind) && (!edition || !row.changed_at || row.changed_at === edition);
    (material ? developments : standingWatch).push(row);
  }
  developments.sort(priority);
  standingWatch.sort(priority);
  const newEvidence = additions(evidence, edition, developments);
  const critical = [...developments, ...standingWatch].filter(f => f.severity === 'critical').slice(0, 5);
  return {evidence, counts, current, entityScores, critical, developments, standingWatch, newEvidence, edition};
}
