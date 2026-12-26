const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const patterns = fs.readFileSync('forge-source/patterns.html', 'utf8');
const intel = fs.readFileSync('forge-source/intel.html', 'utf8');
function section(source, start, end) {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a,b);
}
const notice = {
  source: 'sam', posted_date: '2026-12-23', type: 'Solicitation',
  title: 'Open <notice>', award_id: 'REF-001', deadline: '2099-01-01T15:00:00-05:00',
  url: 'https://sam.gov/workspace/contract/opp/abc/view'
};
const data = {
  meta: {source_modes:{sam_gov:'cached'}},
  solicitations: [
    {source:'sbir', title:'Different source', type:'award'},
    notice,
    {...notice, title:'Awarded', type:'Award Notice', url:'https://sam.gov.example.org/'},
    {...notice, title:'Expired', deadline:'2000-12-25T15:00:00Z', url:'javascript:alert(1)'},
    {...notice, title:'Cancelled', status:'cancelled', url:'https://sam.gov@other.example/'},
    {...notice, title:'Unspecified time', deadline:'2099-01-01', url:''}
  ]
};

test('Patterns renders notices independently of unavailable awards and links only to SAM.gov', ()=>{
  const panel = {};
  const context = vm.createContext({URL, data, document:{getElementById:id=>id==='sam-notices'?panel:null}});
  vm.runInContext(section(patterns,'function esc(s)','function safeUrl(') +
    section(patterns,'function samNoticeUrl(', 'function renderProcurement(') +
    'renderSamNotices(data);',context);
  assert.match(panel.innerHTML,/SAM.gov notices \(5\) · cached/);
  assert.match(panel.innerHTML,/Open &lt;notice&gt;/);
  assert.match(panel.innerHTML,/Posted 2026-12-23/);
  assert.equal(panel.innerHTML.split('Response due').length,2);
  assert.ok(panel.innerHTML.includes(notice.url));
  assert.doesNotMatch(panel.innerHTML,/javascript:|other.example|example.org|Different source/);
  assert.match(patterns,/cols: \['source','title','type','agency','award_id','posted_date','deadline','url'/);
  vm.runInContext('renderSamNotices(null)',context);
  assert.match(panel.textContent,/unavailable/);
});

test('Intel deep link renders SAM rows after a delayed response and filters open deadlines', async ()=>{
  const ids=['sol-list','sol-count','sol-stats','sol-source-filters','sol-type-filters','sol-search'];
  const elements=Object.fromEntries(ids.map(id=>[id,{}]));
  let resolve;
  const response = new Promise(done=>{resolve=done;});
  const tab={dataset:{tab:'solicitations'},click(){vm.runInContext('renderSolicitations()',context);}};
  elements['panel-solicitations']={classList:{contains:()=>true}};
  const context=vm.createContext({
    URL,URLSearchParams,location:{search:'?tab=solicitations&source=sam'},
    fetch:()=>response,document:{querySelectorAll:()=>[tab],getElementById:id=>elements[id]},
  });
  vm.runInContext('let SOL_DATA;'+section(intel,'function esc(s)','function safeUrl(')+
    section(intel,'let solSrcFilter=', 'function fmtUpdated('),context);
  assert.match(elements['sol-stats'].textContent,/Loading/);
  resolve({ok:true,json:async()=>({data})});
  await new Promise(done=>setImmediate(done));
  const html=elements['sol-list'].innerHTML;
  assert.match(html,/Open &lt;notice&gt;/);
  assert.match(html,/Dec 23, 2026/);
  assert.ok(html.includes(notice.url));
  assert.doesNotMatch(html,/javascript:|other.example|example.org|Different source/);
  assert.match(elements['sol-stats'].innerHTML,/1<\/b> open deadlines/);
  vm.runInContext("solTypeFilter='open';renderSolicitations()",context);
  assert.match(elements['sol-list'].innerHTML,/Response due/);
  assert.doesNotMatch(elements['sol-list'].innerHTML,/Expired|Awarded|Cancelled|Unspecified time/);
});
