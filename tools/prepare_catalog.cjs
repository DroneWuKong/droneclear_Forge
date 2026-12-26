// Operates only on the builder's staged input, never the upstream database.
const fs = require('node:fs');
const values = require('../forge-source/builder-values.js');
const screening = require('../forge-source/catalog-screening.js');

// Historical identities checked against the corresponding product pages.
// No inferred compatibility, availability, price, compliance or weight.
const receivers = [
  ['RCV-1000', 'iFlight ELRS Nano 2.4GHz Receiver + 160mm Antenna', 'iflight-elrs-nano-2-4ghz-receiver-160mm-antenna'],
  ['RCV-1008', 'iFlight ELRS True Diversity 2.4GHz Receiver + 2x160mm Antenna', 'iflight-elrs-true-diversity-2-4ghz-receiver-2x160mm-antenna'],
];

function screen(row) {
  const evidence = row.ndaa_evidence;
  const usable = evidence && /^https?:\/\//i.test(evidence.source_url || '') &&
    ['scope','configuration'].every(k => typeof evidence[k] === 'string' && evidence[k].trim()) &&
    typeof evidence.reviewed_at === 'string' && Number.isFinite(Date.parse(evidence.reviewed_at)) &&
    Date.parse(evidence.reviewed_at) <= Date.now() && !String(row.ndaa_evidence_status).startsWith('unknown');
  const flag = usable ? screening.flag(row,'ndaa_compliant') : null;
  row.ndaa_compliant = flag;
  if (row.compliance && typeof row.compliance === 'object') {
    row.compliance.ndaa_compliant = flag;
    if (flag == null && /ndaa|§\s*848|section 848/i.test(row.compliance.note || '')) delete row.compliance.note;
  }
  if (flag == null) delete row.ndaa_note;
}

const reviews = require('./reviewed_catalog.json');

// Source observations only resolve the exact conflict that was reviewed.
// A changed identity, pair of values or upstream correction wins on the next build.
function applyReview(p) {
  const r = reviews.parts[p.pid];
  if (!r || r.name !== p.name || !p.catalog_conflicts) return;
  const evidence = {reviewed_on:reviews.reviewed_on};
  for (const field of ['weight_g','price_usd']) {
    const prior = r['prior_'+field];
    if (!prior || JSON.stringify(prior) !== JSON.stringify(p.catalog_conflicts[field])) continue;
    const mass = field === 'weight_g';
    const url = mass ? r.source : r.offer_source;
    const amount = r[field];
    if (!/^https:\/\//.test(url) || (amount !== null && (!Number.isFinite(amount) || amount <= 0))) {
      throw Error('Invalid reviewed evidence for '+p.pid);
    }
    evidence[field] = {prior, source:url, note:mass ? r.basis : r.price_note || 'Historical listed offer in USD'};
    if (amount == null) continue;
    p[field] = amount;
    if (mass) (p.schema_data ??= {}).weight_g = amount;
    else p.approx_price = amount;
    delete p.catalog_conflicts[field];
  }
  if (!Object.keys(p.catalog_conflicts).length) delete p.catalog_conflicts;
  if (evidence.weight_g || evidence.price_usd) p.catalog_review = evidence;
}

function prepare(db) {
  const ids = new Set();
  const components = db.components;
  // This upstream list is a directory of manufacturers, never a component category.
  if (components.uas_nexus_syndicate?.every(p => p.id && !p.pid && p.type?.includes('manufacturer'))) {
    db.industry ??= {};
    db.industry.uas_nexus_syndicate = components.uas_nexus_syndicate;
    delete components.uas_nexus_syndicate;
  }
  const models = db.drone_models || [];
  const required = new Set(models.flatMap(m => Object.values(m.relations || {}).flat())
    .filter(Boolean).map(ref => typeof ref === 'string' ? ref : ref.pid));
  for (const [pid,name,slug] of receivers) {
    if (!required.has(pid) || components.receivers?.some(p => p.pid === pid)) continue;
    (components.receivers ??= []).push({pid, name, category:'receivers', manufacturer:'iFlight',
      link:'https://www.getfpv.com/radios/receivers/'+slug+'.html',
      description:'Historical model reference. Verify the current listing and configuration before purchase.'});
  }
  let prices = 0, weights = 0;
  for (const [category,items] of Object.entries(components)) {
    if (!Array.isArray(items)) throw Error('Invalid component category '+category);
    for (const p of items) {
      if (typeof p?.pid !== 'string' || !p.pid.trim() || ids.has(p.pid) ||
          typeof p.name !== 'string' || !p.name.trim()) throw Error('Invalid or duplicate part in '+category+': '+p?.pid);
      ids.add(p.pid);
      values.normalize(p);
      applyReview(p);
      screen(p);
      if (p.catalog_conflicts?.price_usd) prices++;
      if (p.catalog_conflicts?.weight_g) weights++;
    }
  }
  for (const pid of required) if (!ids.has(pid)) throw Error('Unresolved model component '+pid);
  for (const m of [...models,...(db.industry?.platforms || [])]) screen(m);
  return {parts:ids.size, prices, weights};
}
if (require.main === module) {
  const path = process.argv[2];
  const db = JSON.parse(fs.readFileSync(path,'utf8'));
  console.log('Catalog parts and excluded conflicts',prepare(db));
  fs.writeFileSync(path,JSON.stringify(db));
}
module.exports = {prepare, screen};
