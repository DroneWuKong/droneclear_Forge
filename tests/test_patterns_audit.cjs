const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const page = name => fs.readFileSync(__dirname + '/../forge-source/' + name + '.html', 'utf8');

test('snapshots preserve zero, distinguish missing counts and retain searchable narratives', () => {
  const source = page('brief-archive');
  const {buildEntries} = vm.runInNewContext(source.slice(source.indexOf('function briefBlob'), source.indexOf('function renderRail')) + '\n({buildEntries})');
  const rows = buildEntries(null, {days:[
    {date:'2026-12-24', critical:3, warning:0, flag_ids:['a']},
    {date:'2026-12-25', critical:3, signal_summary:{critical:0, warning:2, total_flags:4}, flag_ids:['b'], lead_story:{body:'Retained narrative'}}
  ]});
  assert.match(rows[1].sub, /3 crit.*0 warn.*Unknown flags/);
  assert.match(rows[0].sub, /0 crit.*2 warn.*4 flags/);
  assert.match(rows[0].blob, /retained narrative/);
  assert.deepEqual([...rows[0].delta.removed], ['a']);
  assert.match(source, /Not observed in this snapshot/);
});

test('severity counts resolve one explicit or fallback bucket per record', () => {
  const source = page('patterns');
  const container = {querySelectorAll:()=>[]};
  const context = {document:{getElementById:()=>container}, hiddenSeverities:new Set(),
    FLAG_META:{sample:{sev:'critical'}}, FLAGS:[{flag_type:'sample',severity:'warning'},{flag_type:'sample'},{}]};
  vm.runInNewContext(source.slice(source.indexOf('function flagSeverity('), source.indexOf('// Update header badge', source.indexOf('function flagSeverity('))) + '}\nrenderFilters();', context);
  for (const label of ['Warning','Critical','Info']) assert.ok(container.innerHTML.includes(label+' (1)'));
});

test('public data links do not interpolate access codes or tokens', () => {
  assert.doesNotMatch(page('patterns'), /[?&](?:token|access_code)=/i);
});
