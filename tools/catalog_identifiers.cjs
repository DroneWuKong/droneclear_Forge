const {isDeepStrictEqual} = require('node:util');

// Keep retailer SKUs and barcode digits as strings. In particular, a leading zero
// is significant. A valid check digit alone is not product identification.
function validGtin(code) {
  if (typeof code !== 'string' || ![8,12,13,14].includes(code.length) ||
      !/^\d+$/.test(code) || /^(\d)\1+$/.test(code)) return false;
  return [...code].reverse().reduce((sum, d, i) => sum + Number(d) * (i%2 ? 3 : 1), 0)%10 === 0;
}

// Fields allowed in the reviewed corrections. A rectangular mount or a
// carrier interface cannot be represented by the square-spacing field.
const corrections = {
  frequency_ghz: [0.868,5.8],
  gain_dbi: [5,5.4],
  antenna_type: ['directional'],
  hub_type: ['standard'],
  cell_count_min: [null,1,3,4],
  imu: ['MPU6500','MPU6000','ICM42688P','ICM42688','BMI270'],
  is_aio: [false],
  esc_firmware: ['Bluejay','AM32'],
  esc_current_a: [45,55],
  cell_count_max: [null,1,6,8],
  mounting_pattern_mm: [null,20],
  mounting_hole_size: [null,'M3'],
  wheelbase_mm: [210,219,225,255.4,262.6],
  fc_mounting_patterns_mm: [[20],[20,25.5],[20,30.5]],
  motor_mount_hole_spacing_mm: [12],
  motor_mount_bolt_size: ['M2'],
  arm_configuration: ['deadcat'],
};

function applyCorrections(part, verified, expected, overrides) {
  const changes = Object.entries(overrides || {});
  // Check every field before mutating any of the three representations.
  for (const [key,value] of changes) {
    if (!verified || !expected.manufacturer || !Object.hasOwn(expected,key) ||
        !Object.hasOwn(corrections,key) || !corrections[key].some(valid=>isDeepStrictEqual(valid,value)))
      throw Error('Invalid catalog correction for ' + part.pid);
    if ([part.compatibility, part.schema_data].some(data =>
        data?.[key] != null && !isDeepStrictEqual(data[key],expected[key]) && !isDeepStrictEqual(data[key],value))) return false;
  }
  for (const [key,value] of changes) {
    for (const target of [part, part.schema_data, part.compatibility]) {
      if (!target || !Object.hasOwn(target,key)) continue;
      if (value === null) {
        delete target[key];
        for (const keys of ['_compat_hard','_compat_soft']) {
          if (Array.isArray(target[keys])) target[keys] = target[keys].filter(k=>k !== key);
        }
      } else {
        target[key] = Array.isArray(value) ? [...value] : value;
      }
    }
    // Battery envelopes in legacy stacks repeat the inferred cell limits in volts.
    // Only update values that still follow the original per-cell conversion.
    if (part.category === 'stacks' && value !== null && (key === 'cell_count_min' || key === 'cell_count_max')) {
      const min = key === 'cell_count_min';
      const volts = min ? 'voltage_min_v' : 'voltage_max_v';
      const rate = min ? 3 : 4.35;
      const limits = part.compatibility;
      if (limits?.[volts] === Number((expected[key] * rate).toFixed(2)))
        limits[volts] = Number((value * rate).toFixed(2));
    }
    if (key === 'hub_type' && Array.isArray(part.tags))
      part.tags = part.tags.filter(tag=>tag !== expected.hub_type.toLowerCase());
  }
  return true;
}

function identifyProduct(part, record) {
  const {expected, sku, listing, gtin, part_number, reference, model, board, drop_template} = record;
  const safe = url => {
    try {
      const u = new URL(url);
      return u.protocol === 'https:' && !u.username && !u.password && !u.hash &&
        (!u.search || (u.origin === 'https://www.mateksys.com' && /^\?portfolio=[a-z0-9-]+$/.test(u.search)));
    } catch { return false; }
  };
  if (!expected || !Object.hasOwn(expected,'manufacturer') || !(sku || part_number || model || board) ||
      (sku && (typeof sku !== 'string' || !/^[A-Z0-9-]+$/.test(sku) || !safe(listing) ||
        new URL(listing).origin !== 'https://www.getfpv.com' ||
        listing.split('/').pop() !== (part.link || part.url || '').split('/').pop())) ||
      (gtin != null && (!sku || !validGtin(gtin))) ||
      ((part_number || model) && !safe(reference)) || (board && !safe(board))) {
    throw Error('Invalid catalog identifiers for ' + part.pid);
  }
  if (!Object.entries(expected).every(([key,value]) => isDeepStrictEqual(part[key],value))) return false;
  // Never reuse evidence when the source starts supplying a different code.
  for (const [key,value] of Object.entries({sku,gtin,part_number,mpn:part_number})) {
    if (value && part[key] != null && String(part[key]) !== value) return false;
  }
  // Identify an archived frame without a SKU by its model, listing photo and description.
  // Reconciliation already checks the complete listing URL and title before calling this function.
  if (!sku && record.overrides && (part.sku || part.gtin || part.mpn || part.part_number)) return false;
  const matchedFrame = expected.category === 'frames' && model && part.name?.includes(model) &&
    expected.image_file && expected.description;
  if (record.overrides && !applyCorrections(part, sku || matchedFrame, expected, record.overrides)) return false;
  part.catalog_identifiers = {
    ...(sku && {sku,listing}), ...(gtin && {gtin}),
    ...(part_number && {part_number}), ...(model && {model}),
    ...(reference && {reference}), ...(board && {board})
  };
  // Remove imported placeholders only when they still match the known template.
  if (drop_template && /^(?:Motor by (?:iFlight|BrotherHobby|RCINPOWER|Tiger Motors)\. mm x mm stator\.\.$|The TBS Stardust SB5 Race edition takes frame engineering|Get HD footage and more with the Caddx Vista Special Combo!|The Lumenier ZIP 2407 (?:1700|1750|2550)kv Motor\.|FPV camera by Foxeer\. sensor\. ° FOV\.$)/.test(part.description))
    delete part.description;
  return true;
}
module.exports = {identifyProduct, validGtin};
