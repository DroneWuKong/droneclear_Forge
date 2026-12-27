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

const {identifyProduct} = require('./catalog_identifiers.cjs');
const identify = require('./catalog_hardware.cjs');
const configurations = require('./catalog_configurations.cjs');
const reconciliation = require('./catalog_reconciliation.json');

// One decision per field. Refuse stale observations independently, so a new
// offer cannot invalidate an unrelated weight correction (or vice versa).
const stalePhrases = new Map([
  ['PROP-0008', ' and 3.4 kg'],
  ['CC-1021', ' (42g complete with board, antenna, and power)'],
  ['COMP-0010', ' Approximately 8g and $70. Integrated in Raspberry Pi AI HAT+.'],
  ['COMP-0011', ' at approximately 8g'],
  ['COMP-0007', ' Approximately 25g module weight.'],
  ['SENS-0001', ' 447g,'],
  ['SENS-0004', ' at 1.55 kg'],
  ['SENS-0005', ' at 2 kg'],
  ['TCAM-0012', ' at only 300g'],
  ['TCAM-0013', ' at 5+ kg'],
  ['SENS-0023', ' 290g.'],
  ['MESH-5004', ' 4oz/110g core PCB.'],
  ['SENS-0012', ' at approximately 50g'],
  ['SENS-0013', ' at only 12g and 0.3W'],
  // Retail summaries reused across colors or propeller sizes.
  ['PRP-1395', 'A set of 4x Blue Gemfan 4x4.5 - Bullnose 3 Blade Propeller - Nylon Glass Fiber'],
  ['PRP-1396', 'A set of 4x Frey Blue Gemfan 4x4.5 - Bullnose Propeller - Nylon Glass Fiber'],
  ['PRP-1034', ', weighing only 2.3g each'],
  ['PRP-1227', ', and only weighs 1.7g each (3g with the included M5 adapters)'],
  ['FC-1296', ' 7.3g'],
  // These F40 listings reuse the 1600KV description across several windings.
  ['MTR-1206', ' - 1600kv'],
  ['MTR-1196', 'The Lumenier JB2407-11 1750KV Bardwell Motor. '],
  ['MTR-1200', ' mm x mm stator..'],
  ['MTR-1204', ' mm x mm stator..'],
  ['MTR-1253', ' - 1600KV'],
  ['MTR-1254', ' - 1600KV'],
  ['MTR-1265', ' - 1600KV'],
  ['MTR-1271', ' - 1600KV'],
]);

// A firmware profile can describe circuitry already on the board. A license
// describes no hardware at all. Neither case establishes a gram measurement.
function matchesScope(p, entry) {
  const scope = entry.scope;
  if (!scope) return true;
  const w = entry.weight_g;
  if (!w?.source || w.value !== null || !Array.isArray(entry.references) || !entry.references.length)
    throw Error('Incomplete assembly evidence for ' + p.pid);
  if (scope.kind === 'software' && w.status === 'software' &&
      scope.manufacturer && scope.category && scope.tag && !entry.hardware) {
    return p.manufacturer === scope.manufacturer && p.category === scope.category &&
      (p.form_factor ?? null) === (scope.form_factor ?? null) && Array.isArray(p.tags) && p.tags.includes(scope.tag);
  }
  if (scope.kind === 'included' && w.status === 'firmware' && entry.hardware?.kind === 'integrated') {
    const category = scope.category ?? 'receivers';
    // An archived board needs an immutable target addition and host documentation.
    // Never transfer a whole-board measurement based on an archived name alone.
    if (!entry.hardware.officialLine) {
      const {target, reference} = entry.hardware;
      const proof = target === 'oxbot.rx_2400.aio' && scope.board === 'OXBOTF43512AAIO' &&
        !scope.hosts && /^https:\/\/github\.com\/BUSHA\/targets\/commit\/[a-f0-9]{40}$/.test(reference) &&
        entry.references.includes(reference) && w.source.startsWith('https://wiki.oxbot.cn/');
      if (!proof) throw Error('Missing host evidence for ' + p.pid);
    }
    if (category === 'control_link_tx') {
      if (p.category !== category || scope.hosts) return false;
      const {target, model} = entry.hardware;
      if (target.includes('.tx_2400.')) return true;
      // Only the two documented Commando 8 revisions are installed 900 MHz radios.
      const layout = new Map([
        ['iflight.tx_900.plain', 'iFlight 900.json'],
        ['iflight.tx_900.v2', 'iFlight 900 V2.json']
      ]).get(target);
      return !!layout && p.layout_file === layout && p.freq_band_raw === '900' &&
        p.manufacturer === 'iFlight' && model === 'iFlight Commando 8' &&
        w.source === 'https://www.expresslrs.org/quick-start/transmitters/devices/';
    }
    return category === 'receivers' && p.category === category && entry.hardware.target.includes('.rx_');
  }
  throw Error('Invalid catalog weight scope for ' + p.pid);
}

function reconcile(p, additions) {
  const entry = reconciliation.parts[p.pid];
  if (!entry || !p.catalog_conflicts || entry.name !== p.name ||
      entry.listing !== (p.link || p.url || null)) return;
  for (const field of ['weight_g', 'price_usd']) {
    const decision = entry[field];
    if (!decision || !p.catalog_conflicts[field] ||
        JSON.stringify(decision.prior) !== JSON.stringify(p.catalog_conflicts[field])) continue;
    const {value, prior, source, note, status} = decision;
    if (!note || !status || (source !== null && !/^https:\/\//.test(source)) ||
        (value === null ? status === 'supported' :
          status !== 'supported' || !source || !Number.isFinite(value) || value <= 0)) {
      throw Error('Invalid catalog decision for ' + p.pid + ' ' + field);
    }
    if (field === 'weight_g' && !matchesScope(p, entry)) continue;
    if (field === 'weight_g' && entry.identifiers && !identifyProduct(p, entry.identifiers)) continue;
    if (field === 'weight_g' && entry.hardware && !identify(p, entry.hardware)) continue;
    const review = (p.catalog_review ??= {reviewed_on:reconciliation.reviewed_on});
    review[field] = {prior, source, note, status, reviewed_on:reconciliation.reviewed_on};
    if (field === 'weight_g') {
      // The propulsion feed repeats the first disputed observation in kg.
      // Keep the original grams in the review and publish a single mass.
      if (p.weight_kg === prior[0] / 1000) p.weight_kg = value === null ? null : value / 1000;
      if (decision.sample) p.catalog_sample_mass = true;
      if (decision.revision) p.hardware_revision = decision.revision;
      if (entry.references) {
        if (!entry.references.every(url => /^https:\/\/[^/]+\/[^\s?#]+$/.test(url)))
          throw Error('Invalid assembly reference for ' + p.pid);
        p.catalog_references = entry.references;
      }
      if (entry.configurations && !p.variant_ids) additions.push(p);
    }
    // Only remove the disputed phrase, and only while this exact review applies.
    if (field === 'weight_g' && stalePhrases.has(p.pid) && typeof p.description === 'string') {
      p.description = p.description.replace(stalePhrases.get(p.pid), '');
    }
    if (field === 'weight_g' && status === 'listing_mismatch' &&
        p.description === "The new T-Motor's update of the F55A Pro II, the MCU F3 is a much faster ESC with high performance for demanding racing events.") {
      // The seller used the same controller text for two aircraft listings.
      p.description = note;
    }
    if (field === 'weight_g' && entry.scope) {
      // Keep both observations on the published review. No separate item exists
      // to weigh, and a missing host still makes the build total incomplete.
      review[field].scope = entry.scope.kind;
      delete p.catalog_conflicts[field];
      continue;
    }
    if (value === null) continue;
    p[field] = value;
    if (field === 'weight_g') (p.schema_data ??= {}).weight_g = value;
    else p.approx_price = value;
    delete p.catalog_conflicts[field];
  }
  if (!Object.keys(p.catalog_conflicts).length) delete p.catalog_conflicts;
}

// These products also occur in the rangefinder directory, with older
// single values that the flat-vs-nested conflict check cannot detect.
const mirrors = require('./catalog_mirrors.json');
const mirroredProducts = new Map(Object.values(mirrors).map(row=>[row.primary,row]));
function reconcileMirror(p) {
  const mirror = mirrors[p.pid];
  const row = mirror || mirroredProducts.get(p.pid);
  if (!row || row.name !== p.name) return;
  const original = reconciliation.parts[row.primary];
  const listing = mirror ? row.listing : original.listing;
  if ((p.link || p.url) !== listing) return;
  const {source,value} = original.weight_g;
  if (mirror && !p.catalog_conflicts?.weight_g && p.weight_g === row.oldMass && value !== row.oldMass) {
    const prior = [row.oldMass];
    p.weight_g = value;
    (p.schema_data ??= {}).weight_g = value;
    (p.catalog_review ??= {reviewed_on:reconciliation.reviewed_on}).weight_g =
      {prior,source,status:'supported',note:original.weight_g.note};
    if (typeof p.description === 'string') {
      p.description = p.description.replace(new RegExp('\\b'+String(row.oldMass).replace('.', '\\.')+'g\\b'),value+'g');
    }
  }
  // The four main records without a price dispute shared a $995 default.
  const oldPrice = mirror ? row.oldPrice : original.price_usd ? null : 995;
  if (oldPrice !== null && !p.catalog_conflicts?.price_usd && p.price_usd === oldPrice &&
      p.approx_price === oldPrice && row.price !== oldPrice) {
    p.price_usd = p.approx_price = row.price;
    (p.catalog_review ??= {reviewed_on:reconciliation.reviewed_on}).price_usd =
      {prior:[oldPrice],source,status:'supported',note:'Manufacturer USD offer before tax'};
  }
  if (p.catalog_review?.weight_g?.source !== source) return;
  if (p.link === listing) p.link = source;
  if (p.url === listing) p.url = source;
  if (Array.isArray(p.links)) p.links = p.links.map(link=>link === listing ? source : link);
}

// Single retail products imported under two categories. Preserve both IDs so
// model relations and saved builds continue to resolve.
const repeatedOffers = [
  {
    sku:'21882', gtin:'608597254365', ids:['ANT-1022','VTX-1016'], observations:[[17,89.99],[17,50]], price:89.99,
    source:'https://www.getfpv.com/fpv/video-transmitters/5-8ghz/truerc-x-air-5-8ghz-mk-ii-antenna-stubby-combo-for-hdzero-vrx4-rhcp.html',
    note:'Listed USD price for the complete RHCP combo. Confirm availability before purchase.'
  },
  {
    sku:'6837', ids:['FC-1369','RCV-1139'], observations:[[35,18]], price:null,
    source:'https://www.getfpv.com/oversky',
    note:'FrSky board out of stock at review. The $4.99 sale and $19.99 list prices are excluded from totals.'
  }
];

// The retailer also lists these complete assemblies in other categories.
// A matching name alone must never transfer a measurement to another revision.
const assemblyAliases = [
  {primary:'STK-1075', alias:'VTX-1093', directory:'fpv/video-transmitters', oldGrams:7, requireImage:true},
  {primary:'STK-1075', alias:'ESC-1086', directory:'electronics/electronic-speed-controllers-esc/4-in-1-esc-s', oldGrams:11, requireImage:true},
  {primary:'FC-1073', alias:'VTX-1029', directory:'fpv/video-transmitters', oldGrams:3},
  {primary:'VTX-1071', alias:'RCV-1098', directory:'radios/receivers'}
];

function linkAssemblies(index) {
  for (const {primary,alias,directory,oldGrams,requireImage} of assemblyAliases) {
    const main=index.get(primary), other=index.get(alias);
    const review=main?.catalog_review?.weight_g;
    const codes=main?.catalog_identifiers;
    if (!other || !codes?.sku || review?.status !== 'supported' ||
        !main.description || main.description !== other.description ||
        main.name !== other.name || main.manufacturer !== other.manufacturer ||
        main.weight_g !== reconciliation.parts[primary].weight_g.value) continue;
    const link='https://www.getfpv.com/'+directory+'/'+codes.listing.split('/').pop();
    const {manufacturer} = reconciliation.parts[primary].identifiers.expected;
    if (requireImage && (!main.image_file || main.image_file !== other.image_file)) continue;
    if ((other.link || other.url) !== link || other.catalog_conflicts?.weight_g ||
        (other.imu && other.imu !== main.imu) ||
        !identifyProduct(other,{...codes,expected:{manufacturer}})) continue;
    if (oldGrams && !other.catalog_review?.weight_g &&
        other.weight_g === oldGrams && other.schema_data?.weight_g === oldGrams) {
      other.weight_g = other.schema_data.weight_g = main.weight_g;
      (other.catalog_review ??= {reviewed_on:review.reviewed_on}).weight_g =
        {...review,prior:[oldGrams]};
      if (main.catalog_sample_mass) other.catalog_sample_mass=true;
      if (main.catalog_references) other.catalog_references=[...main.catalog_references];
    }
    if (other.weight_g !== main.weight_g || other.schema_data?.weight_g !== main.weight_g) continue;
    main.catalog_same_product ??= {pid:alias};
    other.catalog_same_product = {pid:primary};
  }
}

// Category imports can repeat a disputed product with just one legacy reading.
// Check both IDs and the archived SKU before excluding that reading from totals.
const unverifiedListings = [
  ['FC-1296', 'ESC-1080', '14596', 'electronics/electronic-speed-controllers-esc/4-in-1-esc-s', 15],
  ['FC-1312', 'ESC-1101', '13178', 'electronics/electronic-speed-controllers-esc/4-in-1-esc-s', 13],
  ['FRM-1027', 'FRM-1355', '21678', 'multi-rotor-frames/6-quad-frames', 96],
  ['FRM-1029', 'FRM-1357', '21676', 'multi-rotor-frames/6-quad-frames', 108],
  ['FRM-1031', 'FRM-1358', '21679', 'multi-rotor-frames/6-quad-frames', 90],
  ['FRM-1034', 'FRM-1360', '21673', 'multi-rotor-frames/6-quad-frames', 100],
  ['FRM-1049', 'FRM-1383', '17597', 'multi-rotor-frames/6-quad-frames', 95],
  ['FRM-1059', 'FRM-1385', '15817', 'multi-rotor-frames/6-quad-frames', 101],
  ['FRM-1060', 'FRM-1386', '15819', 'multi-rotor-frames/6-quad-frames', 104],
  ['FRM-1073', 'FRM-1393', '10147', 'multi-rotor-frames/6-quad-frames', 96],
  ['FRM-1082', 'FRM-1400', '9390', 'multi-rotor-frames/6-quad-frames', 109],
  ['FRM-1281', 'FRM-1468', '11073', 'multi-rotor-frames/6-quad-frames', 92],
  ['FRM-1312', 'FRM-1480', '8865', 'multi-rotor-frames/6-quad-frames', 90],
  ['FC-1318', 'GPS-1060', '12067', 'electronics/flight-controllers/fc-with-gps', 12],
  ['FC-1336', 'GPS-1061', '10771', 'electronics/flight-controllers/fc-with-gps', 14],
  ['FC-1396', 'GPS-1072', '8185', 'electronics/flight-controllers/fc-with-gps', 1]
];

function reviewRepeatedWeights(index) {
  for (const [primary, alias, sku, directory, grams] of unverifiedListings) {
    const item = index.get(primary);
    const copy = index.get(alias);
    const codes = item?.catalog_identifiers;
    const evidence = item?.catalog_review?.weight_g;
    if (!copy || codes?.sku !== sku || !evidence || !item.catalog_conflicts?.weight_g ||
        item.weight_g != null || item.schema_data?.weight_g != null ||
        copy.catalog_review?.weight_g || copy.catalog_conflicts?.weight_g ||
        copy.catalog_identifiers || copy.catalog_same_product || copy.variant_ids ||
        copy.weight_g !== grams || copy.schema_data?.weight_g !== grams ||
        (copy.weight_kg != null && copy.weight_kg !== grams / 1000)) continue;
    // reconcile() has already removed known disputed grams from the primary text.
    const phrase = stalePhrases.get(primary);
    const description = phrase ? copy.description?.replace(phrase, '') : copy.description;
    const link = 'https://www.getfpv.com/' + directory + '/' + codes.listing.split('/').pop();
    if ((copy.link || copy.url) !== link || item.name !== copy.name ||
        item.manufacturer !== copy.manufacturer || !item.image_file || item.image_file !== copy.image_file ||
        !item.description || item.description !== description ||
        !identifyProduct(copy, {...codes, expected:{manufacturer:item.manufacturer}})) continue;
    copy.description = description;
    copy.weight_g = copy.schema_data.weight_g = null;
    if (copy.weight_kg != null) copy.weight_kg = null;
    copy.catalog_review ??= {reviewed_on:evidence.reviewed_on};
    copy.catalog_review.weight_g = {...evidence, prior:[grams], related_pid:primary};
    if (item.catalog_references) copy.catalog_references = [...item.catalog_references];
  }
}

function reconcileOffers(index) {
  reviewRepeatedWeights(index);
  linkAssemblies(index);
  for (const {sku,gtin,ids,observations,price,source,note} of repeatedOffers) {
    const pair = ids.map(id=>index.get(id));
    if (!pair.every(p=>p?.catalog_identifiers?.sku === sku &&
        p.catalog_identifiers.gtin === gtin &&
        p.catalog_identifiers.listing === pair[0].catalog_identifiers.listing &&
        p.name.trim() === pair[0].name.trim() && p.manufacturer === pair[0].manufacturer)) continue;
    pair.forEach((p,i)=>{ p.catalog_same_product = {pid:ids[1-i]}; });
    // Offline and production feeds differ. Production already has a reviewed
    // price on VTX-1016. Preserve its evidence, including the older conflicts.
    const prior = observations.find(row=>pair.every((p,i)=>
      p.price_usd === row[i] && p.approx_price === row[i]));
    if (!prior || pair.some(p=>p.catalog_conflicts?.price_usd ||
        (p.catalog_review?.price_usd && (p.catalog_review.price_usd.status !== 'supported' ||
          p.price_usd !== price)) ||
        (p.live_price && (price === null || p.live_price.source !== 'getfpv' ||
          p.live_price.available !== true || p.live_price.in_stock !== true ||
          p.live_price.unit_price_usd !== price)))) continue;
    for (const p of pair) {
      if (p.catalog_review.price_usd) continue;
      p.price_usd = p.approx_price = price;
      p.catalog_review.price_usd = {prior, source, note, reviewed_on:reconciliation.reviewed_on,
        status:price === null ? 'no_offer' : 'supported'};
    }
  }
}

// Only the two stock examples below specify both the motor family and winding.
// Match the original sentence fragment and seller SKU. A generic "low KV" or
// an edited build must keep the unselected family and its incomplete mass.
const exampleMotors = new Map([
  ["MDL-1008", {name:"CineMaster 7\" Cinema", parent:"MTR-1102", sku:"19483", description:"T-Motor VELOX V2808 cinematic motors at 1300KV"}],
  ["MDL-1010", {name:"Nomad Explorer 7\" Ultra LR", parent:"MTR-1048", sku:"14778", description:"EMAX ECO II 2807 1300KV"}],
]);

function selectExampleMotor(model, byId) {
  const match = exampleMotors.get(model.pid);
  const motors = model.relations?.motors;
  if (!match || model.name !== match.name || !Array.isArray(motors) || motors.length !== 1 ||
      motors[0]?.pid !== match.parent || motors[0].quantity !== 4 ||
      typeof model.description !== 'string' || !model.description.includes(match.description) ||
      model.description.match(/\b\d+(?:[.,]\d+)?\s*kv\b/gi)?.length !== 1) return;

  const family = byId.get(match.parent);
  if (family?.catalog_identifiers?.sku !== match.sku) return;
  const variant = byId.get(match.parent + '-K1300');
  if (variant?.catalog_variant?.parent !== family.pid || !family.variant_ids?.includes(variant.pid) ||
      variant.kv !== 1300 || variant.catalog_review?.weight_g?.status !== 'supported' ||
      values.weight(variant) === null) return;
  motors[0] = {...motors[0], pid:variant.pid};
}

function prepare(db) {
  const ids = new Map();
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
    const additions = [];
    for (const p of items) {
      if (typeof p?.pid !== 'string' || !p.pid.trim() || ids.has(p.pid) ||
          typeof p.name !== 'string' || !p.name.trim()) throw Error('Invalid or duplicate part in '+category+': '+p?.pid);
      ids.set(p.pid,p);
      values.normalize(p);
      applyReview(p);
      reconcile(p, additions);
      reconcileMirror(p);
      screen(p);
      if (p.catalog_conflicts?.price_usd) prices++;
      if (p.catalog_conflicts?.weight_g) weights++;
    }
    for (const parent of additions) {
      const entry = reconciliation.parts[parent.pid];
      for (const child of configurations(parent, entry, reconciliation.reviewed_on, category)) {
        if (ids.has(child.pid)) throw Error('Duplicate variant ID '+child.pid);
        screen(child);
        ids.set(child.pid,child);
        items.push(child);
      }
    }
  }
  // Only associate host IDs that are still the exact reviewed board listing.
  // Missing or replaced hosts must keep the incomplete build warning.
  for (const [pid, entry] of Object.entries(reconciliation.parts)) {
    if (!entry.scope?.hosts) continue;
    const record = ids.get(pid)?.catalog_review?.weight_g;
    if (record?.scope !== 'included') continue;
    record.hosts = entry.scope.hosts.filter(host => {
      const item = ids.get(host.pid);
      return item && item.name === host.name && (item.link || item.url) === host.listing &&
        item.category === (host.category ?? 'flight_controllers') &&
        item.manufacturer === entry.hardware.expected.manufacturer &&
        item.catalog_review?.weight_g?.status === 'supported' && values.weight(item) != null;
    }).map(host => host.pid);
  }
  for (const [pid, record] of Object.entries(reconciliation.parts)) {
    if (record.frame_alias) configurations.attachFrameAlias(ids.get(pid), ids.get(record.frame_alias.pid), record.frame_alias);
  }
  reconcileOffers(ids);
  for (const model of models) selectExampleMotor(model, ids);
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
