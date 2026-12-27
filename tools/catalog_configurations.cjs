// Old builds retain their original IDs. A listing can specify one documented
// assembly while the other configurations keep their own values and evidence.
// Never copy a family offer or compatibility to an alternative configuration.
// A single default in the feed must not masquerade as a family specification.
function clearDefaults(parent, fields, tag) {
  for (const obj of [parent, parent.schema_data, parent.compatibility]) {
    if (!obj) continue;
    for (const field of fields) delete obj[field];
    for (const k of ['_compat_soft','_compat_hard']) {
      if (Array.isArray(obj[k])) obj[k] = obj[k].filter(f => !fields.includes(f));
    }
  }
  if (Array.isArray(parent.tags)) parent.tags = parent.tags.filter(t => !tag.test(t));
}

function clearSizeDefaults(parent) {
  clearDefaults(parent, ['size_class','prop_size_min_in','prop_size_max_in',
    'wheelbase_mm','frame_size_in','arm_configuration'], /^\d+(?:\.\d+)?in$/i);
}

function configurations(parent, entry, reviewed_on, category) {
  const group = entry.configurations;
  if (!group) return [];
  const {model, basis, options} = group;
  if (!model || !basis || !Array.isArray(options) || options.length < 2)
    throw Error('Invalid configurations for ' + parent.pid);
  const references = group.references || [];
  const validUrl = s => /^https:\/\/[^/]+\/[^\s?#]+$/.test(s);
  if (!references.every(validUrl)) throw Error('Invalid reference for ' + parent.pid);
  if (references.length) parent.catalog_references = references;
  // A mixed family needs a verified retail kit or an explicit payload
  // specification that matches the reviewed scanner and camera together.
  const mass = entry.weight_g.value;
  const listed = group.listed_option;
  if (listed != null || (mass != null && options.some(o => o.weight_g !== mass))) {
    const match = options.find(o => o.id === listed);
    const codes = parent.catalog_identifiers;
    const expected = entry.identifiers?.expected;
    const cameraPayload = listed === 'CAM' && parent.payload_system === true &&
      codes?.model === model && parent.name === model && codes.reference === entry.identifiers?.reference &&
      parent.scanner_model && parent.scanner_model === expected?.scanner_model &&
      parent.camera_model && parent.camera_model === expected.camera_model &&
      parent.camera_type === 'RGB' && parent.camera_type === expected.camera_type &&
      parent.camera_mp > 0 && parent.camera_mp === expected.camera_mp;
    if ((!(codes?.sku && codes.gtin) && !cameraPayload) ||
        !match || mass == null || match.weight_g !== mass || parent.weight_g !== mass) {
      throw Error('Invalid listed configuration for ' + parent.pid);
    }
  }
  const hasCurrent = options.some(o => o.amps != null);
  const hasLength = options.some(o => o.length_mm != null);
  const hasWindings = options.some(o => o.kv != null);
  const hasSizes = options.some(o => o.inches != null);
  const mountPatterns = entry.identifiers?.overrides?.fc_mounting_patterns_mm;
  const children = options.map(option => {
    const {id, label, weight_g, kv, inches, amps, length_mm} = option;
    const source = option.source || entry.weight_g.source;
    const pid = parent.pid + '-' + id;
    const positive = n => Number.isFinite(n) && n > 0;
    if (typeof id !== 'string' || !/^[A-Z0-9-]+$/.test(id) || !label || !validUrl(source) ||
        (hasCurrent && !positive(amps)) || (hasLength && !positive(length_mm)) ||
        (weight_g !== null && !positive(weight_g)) ||
        (hasWindings && !positive(kv)) || (hasSizes && !positive(inches)) ||
        (option.price_usd != null && !positive(option.price_usd)))
      throw Error('Invalid catalog option ' + pid);
    // A carrier or module can have a different maker from its processor.
    const manufacturer = option.manufacturer ?? parent.manufacturer;
    if (option.manufacturer != null && (!parent.catalog_identifiers?.model ||
        typeof manufacturer !== 'string' || !manufacturer.trim() ||
        !option.source || !references.includes(option.source)))
      throw Error('Unverified configuration manufacturer for ' + pid);
    const note = weight_g === null ? 'No verified mass for this configuration.' : basis;
    const evidence = {reviewed_on, weight_g:{
      source, note, reviewed_on, ...(references.length ? {references} : {}), status:weight_g === null ? 'no_value' : 'supported'
    }};
    // A newer upstream offer must also supersede the old per-option prices.
    const price = parent.catalog_review?.price_usd?.status === 'no_offer'
      ? option.price_usd ?? null : null;
    if (price !== null) evidence.price_usd = {
      source:entry.price_usd.source, note:'Listed USD offer for this option.', reviewed_on, status:'supported'
    };
    return {
      pid, name:model+' — '+label, category:parent.category || category, manufacturer,
      link:source,
      ...(parent.catalog_hardware && {catalog_hardware:parent.catalog_hardware}),
      ...(parent.hardware_revision ? {hardware_revision:parent.hardware_revision} : {}),
      catalog_variant:{parent:parent.pid, label}, catalog_review:evidence,
      weight_g, schema_data:{weight_g}, price_usd:price, approx_price:price,
      ...(kv ? {kv, kv_rating:kv} : {}),
      ...(amps ? {continuous_current_a:amps, continuous_current_per_motor_a:amps} : {}),
      ...(length_mm ? {length_mm} : {}),
      // Only carry a mount pattern that was checked for this complete size range.
      ...(inches && mountPatterns && {
        fc_mounting_patterns_mm:[...mountPatterns],
        compatibility:{fc_mounting_patterns_mm:[...mountPatterns]}
      }),
      ...(inches ? {frame_size_in:inches, size_class:inches+'_inch'} : {})
    };
  });
  parent.variant_ids = children.map(c => c.pid);
  if (hasWindings) clearDefaults(parent, ['kv','kv_rating'], /^\d+\s*kv$/i);
  if (hasSizes) clearSizeDefaults(parent);
  if (hasCurrent) clearDefaults(parent, ['continuous_current_a','continuous_current_per_motor_a'], /^\d+a$/i);
  if (hasLength) clearDefaults(parent, ['length_mm'], /^\d+mm$/i);
  return children;
}

// A second category page for the same kit can carry a single imported fallback.
// Preserve the saved ID and its own offer, but reuse the reviewed choices.
function attachFrameAlias(parent, alias, row) {
  if (!alias || !parent?.variant_ids?.length || parent.catalog_review?.weight_g?.status !== 'variant' ||
      parent.category !== 'frames' || alias.category !== parent.category ||
      !parent.image_file || !parent.description || !parent.catalog_identifiers?.sku ||
      !parent.link?.includes('/5-quad-frames/') || !Number.isFinite(row.prior_g) ||
      !['name','description','manufacturer','image_file'].every(k => parent[k] === alias[k]) ||
      row.link !== alias.link || row.link !== parent.link?.replace('/5-quad-frames/', '/6-quad-frames/') ||
      alias.sku || alias.gtin || alias.mpn || alias.part_number || alias.catalog_identifiers ||
      alias.catalog_same_product || parent.catalog_same_product ||
      alias.catalog_conflicts || alias.catalog_review || alias.variant_ids ||
      parent.catalog_review.weight_g.prior[1] !== row.prior_g ||
      alias.weight_g !== row.prior_g || alias.schema_data?.weight_g !== row.prior_g ||
      (alias.weight_kg != null && alias.weight_kg !== row.prior_g / 1000)) return;
  const {reviewed_on, weight_g} = parent.catalog_review;
  alias.catalog_review = {reviewed_on,weight_g:{...weight_g,prior:[row.prior_g]}};
  alias.weight_g = alias.schema_data.weight_g = null;
  if (alias.weight_kg != null) alias.weight_kg = null;
  clearSizeDefaults(alias);
  const mounts = parent.fc_mounting_patterns_mm;
  if (mounts) {
    alias.fc_mounting_patterns_mm = [...mounts];
    if (alias.compatibility) alias.compatibility.fc_mounting_patterns_mm = [...mounts];
  }
  alias.variant_ids = [...parent.variant_ids];
  alias.catalog_same_product = {pid:parent.pid};
  parent.catalog_same_product = {pid:alias.pid};
}

module.exports = configurations;
module.exports.attachFrameAlias = attachFrameAlias;
