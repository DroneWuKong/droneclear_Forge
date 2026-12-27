const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const ask = require('../forge-source/ask-pie-retrieval.js');
const normal = require('../forge-source/intel-normalization.js');

// Same limits and integrity contract as the Worker reader. Only the stored
// representation changes; consumers receive the original UTF-8 JSON bytes.
function readCompressedPagesJSON(inputDir, gzipName, metadataName) {
  const metadataPath = path.join(inputDir, metadataName);
  if (fs.statSync(metadataPath).size > 1024) throw new Error('Pages JSON manifest exceeds its transport limit');
  const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
  if (!metadata || metadata.schema !== 'kv-json-gzip-v1' || metadata.encoding !== 'gzip'
      || !Number.isSafeInteger(metadata.uncompressed_bytes) || metadata.uncompressed_bytes < 1
      || metadata.uncompressed_bytes > 64*1024*1024 || !/^[a-f0-9]{64}$/.test(metadata.sha256 || '')) {
    throw new Error('Invalid Pages JSON transport manifest');
  }
  const gzipPath = path.join(inputDir, gzipName);
  if (fs.statSync(gzipPath).size > 25*1024*1024) throw new Error('Stored Pages JSON exceeds its transport limit');
  const raw = zlib.gunzipSync(fs.readFileSync(gzipPath), {maxOutputLength:metadata.uncompressed_bytes});
  if (raw.length !== metadata.uncompressed_bytes || crypto.createHash('sha256').update(raw).digest('hex') !== metadata.sha256) {
    throw new Error('Pages JSON transport integrity check failed');
  }
  // Buffer-to-string by default replaces malformed UTF-8; use strict decoding.
  new TextDecoder('utf-8', {fatal:true}).decode(raw);
  return raw;
}

function buildResearchIndex(inputDir, options = {}) {
  const inputs = {};
  const publicationFile=['publication_inputs.json','static/publication_inputs.json'].map(name=>path.join(inputDir,name)).find(name=>fs.existsSync(name));
  const publication=publicationFile ? JSON.parse(fs.readFileSync(publicationFile,'utf8')) : null;
  if (publication && (publication.schema_version !== 1 || !publication.inputs)) throw new Error('Publication input manifest is incompatible');
  function originFor(name, sha256) {
    const destination=name+'.json';
    const row=Object.values(publication?.inputs || {}).find(row=>(row.destinations || []).includes(destination));
    if (!row) return {origin:'untracked_local_input',revision_verified:false,upstream_ref:null};
    const expected=row.status==='selected_input' ? row.sha256 : row.fallback_artifacts?.[destination]?.sha256;
    const projection=row.projections?.[destination];
    const matchesDirect=expected===sha256;
    const prefixTransform=projection?.transform === 'intel-article-body-prefix-2000-v1'
      || (name === 'intel_articles' && projection?.transform === 'intel-article-body-prefix-0-v1'
        && projection?.transport === 'gzip-v1' && projection?.body_prefix_chars === 0);
    const matchesProjection=row.status==='selected_input' && projection?.source_sha256===expected && projection?.sha256===sha256 && prefixTransform;
    if (!matchesDirect && !matchesProjection) return {origin:'unreconciled_artifact',revision_verified:false,upstream_ref:null};
    return {origin:row.origin || (row.status==='selected_input'?'explicit_directory':'retained_local_fallback'),revision_verified:row.revision_verified === true,upstream_ref:row.revision_verified === true ? row.upstream_ref : null};
  }
  function read(name, alternatives = []) {
    const candidates = [name + '.json', 'static/' + name + '.json', ...alternatives];
    let relative = candidates.find(candidate => fs.existsSync(path.join(inputDir, candidate)));
    let bytes;
    // The presence of a transport manifest commits the build to the current
    // compressed publication. Do not silently use an older plain fallback.
    if (name === 'intel_articles' && fs.existsSync(path.join(inputDir, 'intel_articles.metadata.json'))) {
      relative = 'intel_articles.json.gzip';
      bytes = readCompressedPagesJSON(inputDir, relative, 'intel_articles.metadata.json');
    } else {
      if (!relative) { inputs[name] = {status:'unavailable'}; return null; }
      bytes = fs.readFileSync(path.join(inputDir, relative));
    }
    try {
      let value = JSON.parse(bytes);
      if (value && value.data !== undefined) value = value.data;
      inputs[name] = {status:'available', path:relative, sha256:crypto.createHash('sha256').update(bytes).digest('hex'), bytes:bytes.length, generated_at:value?.meta?.generated_at || value?.meta?.last_updated || value?.generated_at || (Array.isArray(value) && value.length && value.every(row => row.last_verified_at && row.last_verified_at===value[0].last_verified_at) ? value[0].last_verified_at : null)};
      Object.assign(inputs[name],originFor(name,inputs[name].sha256));
      return value;
    } catch { inputs[name] = {status:'invalid', path:relative}; return null; }
  }
  const articles = read('intel_articles');
  const flags = read('flags') || read('pie_flags');
  const actors = read('actor_fingerprints');
  const ttps = read('ttp_counter_gap');
  const events = read('article_event_clusters');
  const entities = read('entity_graph');
  const predictions = read('predictions') || read('pie_predictions');
  const references = read('forge_intel');
  const suppliers = read('supplier_profiles'), supplierOffers = read('supplier_offers'), supplierChanges = read('supplier_changes');
  let records = [
    ...ask.buildCorpus({articles, flags, actors, ttps, events}),
    ...ask.supplierRecords(suppliers, supplierOffers, supplierChanges),
    ...ask.genericRecords(entities, 'entity', 'entities'),
    ...ask.genericRecords(predictions, 'prediction', 'predictions'),
    ...ask.genericRecords(normal.defenseRecords(references).concat(normal.commercialRecords(references)), 'reference', 'records')
  ].map(ask.compactRecord);
  const rawRecordCount=records.length;
  const exactRows=new Set();
  records=records.filter(record=>{const key=JSON.stringify(record);if(exactRows.has(key))return false;exactRows.add(key);return true;});
  const counts = {};
  const seen = new Set(), duplicateIds = new Set();
  for (const row of records) {
    counts[row.type] = (counts[row.type] || 0) + 1;
    const key = ask.recordKey(row);
    if (seen.has(key)) duplicateIds.add(key);
    seen.add(key);
  }
  const datasetByType={article:'intel_articles',flag:inputs.flags?.status==='available'?'flags':'pie_flags',actor:'actor_fingerprints',ttp:'ttp_counter_gap',entity:'entity_graph',prediction:inputs.predictions?.status==='available'?'predictions':'pie_predictions',reference:'forge_intel'};
  const semantics={};
  Object.assign(datasetByType,{supplier:'supplier_profiles',supplier_offer:'supplier_offers',supplier_change:'supplier_changes'});
  for (const [name,input] of Object.entries(inputs)) {
    const age=Date.parse(options.generatedAt || new Date().toISOString())-Date.parse(input.generated_at || '');
    input.evidence_status=!Number.isFinite(age)?'unversioned':age>72*3600000?'historical snapshot':age < -24*3600000?'invalid future source date':'recent artifact';
  }
  for (const record of records) {
    semantics[record.type]=record.semantics;
    // Repeated type/source metadata belongs in the manifest, not every index row.
    delete record.titleText; delete record.summaryText; delete record.semantics;
  }
  const inputRevision = crypto.createHash('sha256').update(JSON.stringify(Object.fromEntries(Object.entries(inputs).map(([key,{evidence_status,...input}])=>[key,input])))).digest('hex');
  const available=Object.values(inputs).filter(input=>input.status==='available');
  const refs=[...new Set(available.map(input=>input.upstream_ref).filter(Boolean))];
  const allPinned=available.length>0 && available.every(input=>input.revision_verified===true) && refs.length===1;
  const origins=new Set(available.map(input=>input.origin));
  const consistency=allPinned?'pinned_selected_input':origins.has('unreconciled_artifact') || origins.size>1 ? 'mixed_sources' : origins.has('explicit_directory') ? 'explicit_directory' : 'local_snapshot';
  return {schema_version:1, meta:{generated_at:options.generatedAt || new Date().toISOString(), generator:'tools/build_research_index.cjs', raw_record_count:rawRecordCount, exact_duplicate_rows_removed:rawRecordCount-records.length, input_revision:inputRevision, publication_revision:allPinned ? refs[0] : null, requested_publication_revision:options.revision || null, publication_consistency:consistency, inputs, dataset_by_type:datasetByType, record_semantics:semantics, availability:Object.values(inputs).some(input => input.status !== 'available') ? 'partial' : 'available', duplicate_record_ids:[...duplicateIds], caveat:'Bounded search of this publication snapshot. Generated time is not evidence recency. Source labels are not independent corroboration; missing records are not absence.'}, counts, records};
}
const RESEARCH_LIMITS = Object.freeze({encoded:25*1024*1024, decoded:64*1024*1024});

function writeResearchIndex(index, output, limits = RESEARCH_LIMITS) {
  // Transport the complete existing search representation. No records or fields
  // are removed to fit the platform's per-asset limit.
  let raw = Buffer.from(JSON.stringify(index));
  let framing;
  if (raw.length > limits.decoded && index.schema_version === 1 && Array.isArray(index.records)) {
    // Keep a single valid JSON document for existing offline readers. Each
    // bounded batch can be parsed separately in the Pages Worker.
    const {records, ...header} = ask.packResearch(index);
    const blocks = [];
    for (let i=0; i<records.length; i+=64)
      blocks.push(JSON.stringify(records.slice(i,i+64)).slice(1,-1));
    const head = JSON.stringify({...header,records:[]}).slice(0,-2);
    raw = Buffer.from(head+'\n'+blocks.join(',\n')+'\n]}');
    framing = 'research-rows-v1';
  }
  if (raw.length > limits.decoded) throw new Error('Research index exceeds the 64 MiB decoded transport limit');
  const compressed = raw.length > limits.encoded ? zlib.gzipSync(raw, {level:6}) : null;
  if (compressed && compressed.length > limits.encoded) throw new Error('Compressed research index exceeds the Pages asset limit');
  const gzipPath = output + '.gzip';
  const metadataPath = output.replace(/\.json$/, '') + '.metadata.json';
  fs.mkdirSync(path.dirname(output), {recursive:true});
  if (compressed) {
    const metadata = {schema:'kv-json-gzip-v1', encoding:'gzip', uncompressed_bytes:raw.length,
      sha256:crypto.createHash('sha256').update(raw).digest('hex'), ...(framing && {framing})};
    fs.writeFileSync(gzipPath, compressed);
    fs.writeFileSync(metadataPath, JSON.stringify(metadata));
    fs.rmSync(output, {force:true});
  } else {
    fs.writeFileSync(output, raw);
    fs.rmSync(gzipPath, {force:true});
    fs.rmSync(metadataPath, {force:true});
  }
  return {output:compressed ? gzipPath : output, encoding:compressed ? 'gzip' : 'plain',
    bytes:(compressed || raw).length, uncompressed_bytes:raw.length};
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const value = key => args[args.indexOf(key) + 1];
  if (!args.includes('--input') || !args.includes('--output')) throw new Error('Usage: node tools/build_research_index.cjs --input build --output build/research_index.json [--revision revision]');
  const output = value('--output');
  const index = buildResearchIndex(value('--input'), {revision:args.includes('--revision') ? value('--revision') : null});
  const transport = writeResearchIndex(index, output);
  console.log(JSON.stringify({...transport, count:index.records.length, revision:index.meta.input_revision, availability:index.meta.availability}));
}
module.exports = {buildResearchIndex, writeResearchIndex, RESEARCH_LIMITS};
