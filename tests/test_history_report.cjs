const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../forge-source/patterns.html'), 'utf8');
test('History download includes both metric schemas and only in-period evidence', async () => {
  const start=source.indexOf('async function generateReport()');
  let report;
  const ctx = {
    _historyData:[], _trendsData:null, _predArchive:[], _historyRange:7, AbortSignal,
    getFilteredHistory:()=>[{date:'2026-12-20',total_parts:4800,intel_velocity_7d:280},
      {date:'2026-12-26',parts_total:4900,intel_velocity:290}],
    fetch:async()=>({ok:true,json:async()=>({data:{collector_evidence:{
      collected_at:'2026-12-26T12:00:00Z',priced_count:25,vendor_count:2,reference_count:10,
      headlines:[{title:'Drone contest',pub_date:'2026-12-23',observation_id:'OBS-1',url:'https://example.org/news'}],
      obligations:[{program:'Old award',date:'2026-10-01',url:'https://example.org/award'}]
    }}})}),
    URL:class extends URL {static createObjectURL(blob){report=blob;return 'blob:example';}},
    Blob,setTimeout(){},document:{createElement:()=>({style:{},click(){}}),body:{appendChild(){}}}
  };
  vm.runInNewContext(source.slice(start,source.indexOf('\n}',start)+2),ctx);
  await ctx.generateReport();
  const md=await report.text();
  assert.match(md,/Parts in DB \| 4,?800 \| 4,?900 \| \+100/);
  assert.match(md,/Intel Velocity \| 280\.0\/day \| 290\.0\/day/);
  assert.match(md,/Drone contest.*OBS-1/);
  assert.match(md,/25 priced records/);
  assert.doesNotMatch(md,/Old award/);
});
