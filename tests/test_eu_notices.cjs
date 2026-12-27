const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const patterns = fs.readFileSync('forge-source/patterns.html','utf8');
const intel = fs.readFileSync('forge-source/intel.html','utf8');

function section(page, start, end) {
  const a = page.indexOf(start);
  const b = page.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return page.slice(a,b);
}

const ted = {
  source:'ted', source_label:'TED', notice_id:'100-2026', country:'DEU',
  title:'Drohnen <training>', agency:'Stadt Köln', type:'Tender',
  stage:'tender', deadline:'2099-01-01T10:00:00+01:00', posted_date:'2026-12-26',
  url:'https://ted.europa.eu/en/notice/-/detail/100-2026',
  also_listed:[
    {source:'doev',source_label:'DÖV',url:'https://oeffentlichevergabe.de/ui/notices/example',notice_id:'other-id'},
    {source:'boamp',url:'https://boamp.fr@fake.test/'}
  ]
};
const boamp = {
  ...ted, source:'boamp', source_label:'BOAMP', notice_id:'26-123', country:'FRA',
  title:'Achat de drones',agency:'Ville de Paris',stage:'participation',type:'Participation',
  url:'https://www.boamp.fr/pages/avis/?q=idweb:26-123',also_listed:[]
};
const data = {
  meta:{source_modes:{ted:'live',boamp:'cached',doev:'unavailable'}},
  solicitations:[
    ted,boamp,
    {...ted,stage:'review',title:'Mixed lots',url:'https://ted.europa.eu.fake.test/'},
    {...ted,status:'closed',title:'Closed',url:'http://ted.europa.eu/'},
    {...ted,deadline:'2010-01-01T10:00:00Z',title:'Expired',url:'javascript:alert(1)'},
    {...ted,deadline:'2099-01-01',title:'Missing offset',url:'https://bad@ted.europa.eu/'},
    {source:'sam',title:'US notice'}
  ]
};

function contextFor(page, ids, extras={}) {
  const elements=Object.fromEntries(ids.map(id=>[id,{value:'',style:{},options:[]}]));
  const context=vm.createContext({URL,URLSearchParams,data,document:{getElementById:id=>elements[id]},...extras});
  vm.runInContext(section(page,'function esc(s)','function safeUrl('),context);
  return {context,elements};
}

function checkCards(html) {
  assert.match(html,/Drohnen &lt;training&gt;/);
  assert.match(html,/Stadt Köln/);
  assert.match(html,/Germany/);
  assert.match(html,/France/);
  assert.match(html,/Participation request due/);
  assert.match(html,/Tender due/);
  assert.match(html,/Check lot deadlines/);
  assert.ok(html.includes(ted.url) && html.includes(boamp.url) && html.includes(ted.also_listed[0].url));
  assert.doesNotMatch(html,/fake.test|bad@|javascript:|http:\/\/ted|US notice/);
}

test('Intel EU deep link, country, translated and local search, second listing and open deadlines',async()=>{
  const {context,elements}=contextFor(intel,['sol-eu-country','sol-eu-filter','sol-search','sol-source-filters',
    'sol-type-filters','sol-list','sol-stats','panel-solicitations'],{
    location:{search:'?tab=solicitations&source=eu'},
    fetch:async()=>({ok:true,json:async()=>({data})}),
  });
  elements['panel-solicitations'].classList={contains:()=>true};
  let selected=false;
  context.document.querySelectorAll=()=>[{dataset:{tab:'solicitations'},click(){selected=true;}}];
  vm.runInContext('let SOL_DATA;'+section(intel,'let solSrcFilter=', 'function fmtUpdated('),context);
  await new Promise(setImmediate);
  assert.ok(selected);
  const list=elements['sol-list'];
  checkCards(list.innerHTML);
  assert.match(elements['sol-stats'].innerHTML,/2<\/b> open deadlines/);
  assert.match(elements['sol-stats'].innerHTML,/BOAMP · cached/);
  assert.match(elements['sol-eu-country'].innerHTML,/Germany/);
  vm.runInContext("solTypeFilter='open';renderSolicitations()",context);
  assert.doesNotMatch(list.innerHTML,/Mixed lots|Closed|Expired|Missing offset/);
  elements['sol-eu-country'].value='FRA';
  context.renderSolicitations();
  assert.match(list.innerHTML,/Achat/);
  assert.doesNotMatch(list.innerHTML,/Drohnen/);
  elements['sol-eu-country'].value='';
  elements['sol-search'].value='köln';
  context.renderSolicitations();
  assert.match(list.innerHTML,/Drohnen/);
  assert.doesNotMatch(list.innerHTML,/Achat/);
  elements['sol-search'].value='other-id';
  vm.runInContext("solSrcFilter='doev';renderSolicitations()",context);
  assert.match(list.innerHTML,/Drohnen/);
});

test('Open filters, lot search and grouped deadlines agree on both sites',()=>{
  const lot = {id:'LOT-001',title:'Survey <UAV>',deadline:ted.deadline,stage:'tender',status:'open'};
  const rows = [
    {...ted, status:'open', lots:[
      {...lot,id:'LOT-000',title:'Lapsed',deadline:'2020-01-01T00:00:00Z'},
      {...lot,url:ted.url+'#lot-1'},
      {...lot,id:'LOT-002',title:'LiDAR',url:'https://ted.europa.eu.fake.test/'},
      {...lot,id:'LOT-003',title:'Mapping',stage:'participation',deadline:'2099-01-02T09:00:00Z'},
      {...lot,id:'LOT-004',title:'Undated',deadline:'2099-01-02'},
      {...lot,id:'LOT-005',title:'Revoked',status:'expired'}
    ]},
    {...ted,title:'Expired lots',lots:[{...lot,status:'expired'}]},
    {...ted,title:'Cancelled',status:'cancelled',lots:[lot]},
    {...ted,title:'Award',type:'Award',lots:[lot]}
  ];
  for (const page of [intel,patterns]) {
    const feed=page===intel;
    const {context,elements}=contextFor(page,feed ?
      ['sol-eu-country','sol-search','sol-list','sol-stats'] :
      ['eu-search','eu-country','eu-source','eu-open-only','eu-list','eu-count','eu-filters','eu-modes']);
    context.SOL_DATA={solicitations:rows};
    if (feed) {
      vm.runInContext(section(page,'let solSrcFilter=','fetch(') + section(page,'const SOL_SOURCE_LABELS=', '// Select the requested source'),context);
      vm.runInContext("solSrcFilter='eu';solTypeFilter='open'",context);
    } else {
      vm.runInContext(section(page,'const EU_NOTICE_HOSTS','function renderProcurement('),context);
      elements['eu-open-only'].checked=true;
    }
    const render=()=>feed?context.renderSolicitations():context.renderEuNotices(context.SOL_DATA);
    const search=elements[feed?'sol-search':'eu-search'];
    const list=elements[feed?'sol-list':'eu-list'];
    render();
    assert.equal(list.innerHTML.split(ted.deadline).length,2);
    assert.match(list.innerHTML,/LOT-001 · Survey &lt;UAV&gt;/);
    assert.match(list.innerHTML,/LOT-002 · LiDAR/);
    assert.match(list.innerHTML,/Participation request due 2099-01-02T09:00:00Z/);
    assert.ok(list.innerHTML.includes(ted.url+'#lot-1'));
    assert.doesNotMatch(list.innerHTML,/fake.test|Lapsed|Revoked|Undated|Cancelled|Expired lots|>Award</);
    for (const query of ['lot-003','LiDAR']) {
      search.value=query;
      render();
      assert.match(list.innerHTML,/LOT-003/);
    }
    search.value='lot-000';
    render();
    assert.match(feed?list.innerHTML:list.textContent,/No (?:EU notices|results) match/);
  }
});

test('Patterns filters EU notices independently of awards and keeps a direct search path',()=>{
  const {context,elements}=contextFor(patterns,['eu-list','eu-count','eu-filters','eu-country','eu-source','eu-search','eu-modes']);
  vm.runInContext(section(patterns,'const EU_NOTICE_HOSTS', 'function renderProcurement('),context);
  context.renderEuNotices(data);
  const list=elements['eu-list'];
  checkCards(list.innerHTML);
  assert.match(elements['eu-count'].textContent,/6 of 6 · 2 open/);
  assert.match(elements['eu-modes'].textContent,/DÖV · unavailable/);
  elements['eu-source'].value='boamp';
  elements['eu-search'].value='paris';
  context.renderEuNotices(data);
  assert.match(list.innerHTML,/Achat/);
  assert.doesNotMatch(list.innerHTML,/Drohnen/);
  elements['eu-country'].value='DEU';
  context.renderEuNotices(data);
  assert.match(list.textContent,/No EU notices match/);
  context.renderEuNotices(null);
  assert.match(list.textContent,/unavailable/);
  assert.match(patterns,/href="\/intel\/feed\/\?tab=solicitations&amp;source=eu"/);
  assert.ok(patterns.indexOf('id="eu-notices"') < patterns.indexOf('id="sam-notices"'));
});
