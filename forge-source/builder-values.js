/* Builder values and exports: keep quoted/range prices distinct from known amounts. */
(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./catalog-screening.js') : root.CatalogScreening);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.ForgeBuilderValues = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (screening) {
  'use strict';
  function finiteAmount(value) {
    if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
    if (typeof value !== 'string') return null;
    const text = value.trim();
    if (!/^(?:\$\s*|USD\s*)?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text)) return null;
    const amount = Number(text.replace(/^(?:\$\s*|USD\s*)/, '').replace(/,/g, ''));
    return Number.isFinite(amount) && amount >= 0 ? amount : null;
  }
  function price(part) {
    const raw = part?.approx_price;
    const amount = finiteAmount(raw);
    const listed = finiteAmount(part?.price_usd);
    const conflict = part?.catalog_conflicts?.price_usd ||
      (listed != null && amount != null && amount !== listed ? [listed, amount] : null);
    if (conflict) return {amount:null, note:'Price conflict ($' + conflict.join(' vs $') + ')'};
    // A quote or range takes precedence over a derived lower bound.
    if (typeof raw === 'string' && raw.trim() && amount == null) return {amount:null, note:raw.trim()};
    const value = amount ?? listed;
    return {amount:value, note:value == null ? 'Price unavailable' : ''};
  }
  function grams(raw) {
    if (typeof raw === 'string' && !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw.trim())) return null;
    return finiteAmount(raw);
  }
  function weightConflict(part) {
    const a = grams(part?.weight_g), b = grams(part?.schema_data?.weight_g);
    return part?.catalog_conflicts?.weight_g || (a != null && b != null && a !== b ? [a,b] : null);
  }
  function weight(part) {
    return weightConflict(part) ? null : grams(part?.weight_g) ?? grams(part?.schema_data?.weight_g);
  }
  function weightNote(part) {
    const conflict = weightConflict(part);
    const evidence = part?.catalog_review?.weight_g;
    if (!conflict && evidence?.scope === 'software') return 'Software only. Include the host hardware separately.';
    if (!conflict && evidence?.scope === 'included') return 'Integrated radio. Use the host assembly weight.';
    if (!conflict && evidence?.status === 'supported' && weight(part) != null) {
      // Keep unit and assembly scope with the value when exporting a build.
      return evidence.note || '';
    }
    if (evidence?.status === 'variant' && part.variant_ids?.length) return 'Select a configuration for weight.';
    if (conflict && evidence) {
      if (evidence.status === 'listing_mismatch') return evidence.note;
      if (part.catalog_hardware?.kind === 'generic') return 'Firmware profile. Choose a physical board for weight.';
      if (part.catalog_hardware?.kind === 'integrated') return 'Integrated radio. Use the host assembly weight.';
      if (part.catalog_review.weight_g.status === 'software') return 'Software. Use the host hardware weight.';
    }
    return conflict ? 'Weight conflict (' + conflict.join(' g vs ') + ' g)' : weight(part) == null ? 'Weight unavailable' : '';
  }
  function normalize(part) {
    const a = finiteAmount(part.price_usd), b = finiteAmount(part.approx_price);
    const conflicts = {...part.catalog_conflicts};
    if (a != null && b != null && a !== b) conflicts.price_usd = [a,b];
    const weights = weightConflict(part);
    if (weights) conflicts.weight_g = weights;
    if (Object.keys(conflicts).length) part.catalog_conflicts = conflicts;
    part.price_usd = price(part).amount;
    if (conflicts.price_usd || part.price_usd != null) part.approx_price = part.price_usd;
    part.weight_g = weight(part);
    if (part.schema_data && typeof part.schema_data === 'object' && 'weight_g' in part.schema_data) {
      part.schema_data.weight_g = part.weight_g;
    }
    return part;
  }
  function rows(build, parts) {
    const byPid = new Map();
    for (const part of parts) if (part.pid && !byPid.has(part.pid)) byPid.set(part.pid, part);
    const items = build.map(item => {
      const part = byPid.get(item.pid);
      const value = price(part);
      return { assessment:screening?.assess(part), pid: item.pid, name: part?.name || item.name || item.pid, cat: part?._cat || item.cat || '', qty:Number.isInteger(item.qty)&&item.qty>0?item.qty:1, price: value.amount, priceNote: value.note, weight: weight(part), weightNote:weightNote(part) };
    });
    return matchHosts(items, pid=>byPid.get(pid));
  }
  function matchHosts(items, getPart) {
    const available = new Map();
    for (const row of items) {
      if (row.weight != null)
        available.set(row.pid, (available.get(row.pid) || 0) + row.qty);
    }
    for (const row of items) {
      const review = getPart(row.pid)?.catalog_review?.weight_g;
      delete row.includedIn;
      if (row.weight != null || review?.scope !== 'included' || !review.hosts?.length) continue;
      let missing = row.qty;
      const used = [];
      for (const host of review.hosts) {
        const qty = Math.min(available.get(host) || 0, missing);
        if (!qty) continue;
        available.set(host, available.get(host) - qty);
        used.push(host);
        missing -= qty;
        if (!missing) break;
      }
      if (!missing) {
        row.includedIn = used;
        row.weightNote = 'Integrated radio. Included in ' + used.join(', ') + '.';
      } else {
        row.weightNote = 'Integrated radio. Check host assembly quantity for ' + review.hosts.join(' or ') + '.';
      }
    }
    return items;
  }
  function totals(items) {
    return items.reduce((total, item) => {
      if (item.price == null) total.unknownPrices++; else total.price += item.price * (item.qty || 1);
      if (item.weight != null) total.weight += item.weight * (item.qty || 1);
      else if (!item.includedIn?.length) total.unknownWeights++;
      return total;
    }, { price: 0, weight: 0, unknownPrices: 0, unknownWeights: 0 });
  }
  function csvCell(value) {
    let text = String(value ?? '');
    if (/^[\s\u0000-\u001f]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }
  function csv(items) {
    const total = totals(items);
    // Match the catalog's milligram precision without adding thousands separators.
    const grams = total.weight.toLocaleString('en-US', {
      useGrouping: false, minimumFractionDigits: 1, maximumFractionDigits: 3
    });
    const cells = [
      ['PID', 'Name', 'Category', 'Price_USD', 'Weight_g', 'Price_Notes', 'Weight_Notes', 'Quantity'],
      ...items.map(item => [item.pid, item.name, item.cat, item.price, item.weight, item.priceNote, item.weightNote || (item.weight == null ? 'Weight unavailable' : ''), item.qty || 1]),
      ['', '', total.unknownPrices || total.unknownWeights ? 'KNOWN TOTAL' : 'TOTAL', total.price.toFixed(2), grams, total.unknownPrices ? `${total.unknownPrices} part prices excluded` : '', total.unknownWeights ? `${total.unknownWeights} part weights excluded` : '', ''],
    ];
    if (items.some(row=>row.assessment)) {
      cells[0].push('NDAA_screening','Assessment_source','Scope','Configuration','Reviewed_at','Needed');
      items.forEach(({assessment:a},i)=>cells[i+1].push(a?.label||'Unknown',a?.source,a?.scope,a?.configuration,a?.date,a?.missing.join(', ')));
      cells.at(-1).push('','','','','','');
    }
    return cells.map(row => row.map(csvCell).join(',')).join('\r\n');
  }
  function encode(pids) {
    const bytes = new TextEncoder().encode(JSON.stringify(pids));
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function decode(encoded) {
    try {
      const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
      const binary = atob(normalized + '='.repeat((4 - normalized.length % 4) % 4));
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, char => char.charCodeAt(0))); }
      catch { text = binary; } // Existing Latin-1 links used raw btoa(JSON.stringify(...)).
      const pids = JSON.parse(text);
      return Array.isArray(pids) && pids.every(pid => typeof pid === 'string') ? pids : null;
    } catch { return null; }
  }
  function encodeItems(items) {
    // Use the existing UTF-8 transport; legacy arrays of IDs remain accepted.
    return encode({schema_version:2,items:items.map(item=>({pid:item.pid,qty:item.qty||1}))});
  }
  function decodeItems(encoded) {
    try {
      const normalized=encoded.replace(/-/g,'+').replace(/_/g,'/');
      const binary=atob(normalized+'='.repeat((4-normalized.length%4)%4));
      let raw;try{raw=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(binary,c=>c.charCodeAt(0)));}catch{raw=binary;}
      const value=JSON.parse(raw);
      const items=Array.isArray(value)?value.map(pid=>({pid,qty:1})):value?.schema_version===2?value.items:null;
      if(!Array.isArray(items)||items.length>1000||items.some(i=>!i||typeof i.pid!=='string'||!i.pid||i.pid.length>240||!Number.isInteger(i.qty)||i.qty<1||i.qty>999)||new Set(items.map(i=>i.pid)).size!==items.length)return null;
      return items;
    }catch{return null;}
  }
  function currentBuildModel(saved, encoded) {
    let rows=Array.isArray(saved)?saved.filter(row=>row && typeof row.pid==='string'):[];
    const shared=encoded ? decode(encoded) : null;
    if(shared)rows=shared.map(pid=>({pid,cat:'selected_parts'}));
    const seen=new Set(), relations=Object.create(null);
    for(const row of rows){if(seen.has(row.pid))continue;seen.add(row.pid);const slot=typeof row.cat==='string'?row.cat:'selected_parts';(relations[slot] ||= []).push(row.pid);}
    return {pid:'__current_build__',name:'My current build',relations};
  }
  return { csvCell, encodeItems, decodeItems, currentBuildModel, finiteAmount, price, weight, weightNote, normalize, rows, matchHosts, totals, csv, encode, decode };
});
