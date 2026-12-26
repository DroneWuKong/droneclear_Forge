// The historical registry is the one matching the imported names and layouts.
// A product target identifies firmware, not necessarily a single PCB or SKU.
const archive = 'https://github.com/BUSHA/targets/blob/b02b14fce127a7555d259d1232af27017c3f4faa/targets.json';
const official = 'https://github.com/ExpressLRS/Targets/blob/04f001af256bb138afd1d28d42dcf92cb1f7d709/targets.json';
const labels = {
  generic: 'Generic or DIY profile',
  integrated: 'Integrated radio',
  shared: 'Shared target',
  repurposed: 'Receiver in transmitter mode',
  product: 'Documented product',
  directory: 'Equipment directory entry',
  target: 'Firmware target'
};

function identify(part, record) {
  const {kind, model, target, line, officialLine, expected, band, alias, reference} = record;
  if (!Object.hasOwn(labels,kind) || !model || !expected?.manufacturer ||
      (target && (!Number.isInteger(line) || line <= 0 || !expected.firmware)) ||
      (officialLine && (!target || !Number.isInteger(officialLine) || officialLine <= 0)) ||
      (reference && !/^https:\/\//.test(reference))) throw Error('Invalid hardware review '+part.pid);
  // Reusing the same name or a unified firmware build is not sufficient.
  if (!Object.entries(expected).every(([field,value]) => part[field] === value)) return false;
  part.catalog_hardware = {
    kind, model, label:labels[kind],
    ...(target && {target, registry:archive+'#L'+line}),
    ...(officialLine && {official:official+'#L'+officialLine}),
    ...(reference && {reference}), ...(alias && {alias})
  };
  if (band) {
    const [prior, priorGHz, corrected, ghz] = band;
    if (part.frequency === prior && (part.frequency_ghz ?? null) === priorGHz) {
      part.frequency = corrected;
      if (ghz == null) delete part.frequency_ghz;
      else part.frequency_ghz = ghz;
      if (Array.isArray(part.tags) && !corrected.includes('non-standard'))
        part.tags = part.tags.filter(t => t !== 'non_standard_freq');
    }
  }
  // Replace only the incomplete templates emitted by the legacy importer.
  if (/^(?:receiver by .+\. band\. antenna connector\.|Radio transmitter by .+\. protocol\. band\.|Video transmitter by.*\. mW output\. band\.|FPV goggles by .+\. display\. ° FOV\.)$/.test(part.description))
    part.description = labels[kind] + ' · ' + model;
  return true;
}
module.exports = identify;
