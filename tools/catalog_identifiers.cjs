// Keep retailer SKUs and barcode digits as strings. In particular, a leading zero
// is significant. A valid check digit alone is not product identification.
function validGtin(code) {
  if (typeof code !== 'string' || ![8,12,13,14].includes(code.length) ||
      !/^\d+$/.test(code) || /^(\d)\1+$/.test(code)) return false;
  return [...code].reverse().reduce((sum, d, i) => sum + Number(d) * (i%2 ? 3 : 1), 0)%10 === 0;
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
  if (!Object.entries(expected).every(([key,value]) => part[key] === value)) return false;
  // Never reuse evidence when the source starts supplying a different code.
  for (const [key,value] of Object.entries({sku,gtin,part_number,mpn:part_number})) {
    if (value && part[key] != null && String(part[key]) !== value) return false;
  }
  part.catalog_identifiers = {
    ...(sku && {sku,listing}), ...(gtin && {gtin}),
    ...(part_number && {part_number}), ...(model && {model}),
    ...(reference && {reference}), ...(board && {board})
  };
  // A few imported child SKUs carry the parent bundle's description.
  if (drop_template && /^(?:Motor by (?:BrotherHobby|RCINPOWER|Tiger Motors)\. mm x mm stator\.\.$|The TBS Stardust SB5 Race edition takes frame engineering|Get HD footage and more with the Caddx Vista Special Combo!|The Lumenier ZIP 2407 (?:1700|1750|2550)kv Motor\.|FPV camera by Foxeer\. sensor\. ° FOV\.$)/.test(part.description))
    delete part.description;
  return true;
}
module.exports = {identifyProduct, validGtin};
