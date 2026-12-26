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
