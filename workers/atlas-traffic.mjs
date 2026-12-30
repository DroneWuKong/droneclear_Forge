// Two fixed public feeds. Only coarse counts leave the parser or enter shared KV.
const AIR = 'https://api.adsb.lol/v2/type/B738,A320,A321,A20N,B38M,A319,A21N,B77W,B737,B789,A359,A333,B788,E75L,E190,B772,B739,B763,A332,B752,B77L,B744,B78X,A388,A35K,AT76,DH8D,CRJ9,E170,BCS3,BCS1,B39M,A339,B748,B733,B734,B735,B736,B753,B762,B764,B712,A318,A19N,A343,A346,A306,A310,E195,E290,E295,CRJ2,CRJ7,CRJX,E145,E135,E75S,AT75,AT72,AT45,AT46,DH8A,DH8B,DH8C,C208,C172,C182,C152,PA28,SR22,PC12,BE20,BE36,C56X,C25A,C25B,C680,C750,GLF5,GLF6,GLEX,CL60,CL35,E55P,H25B,FA7X,R44,EC35,AS50,B06,EC45,EC30,AW139,A139';
const SEA = 'https://www.ndbc.noaa.gov/data/realtime2/ship_obs.txt';
const KEY = 'atlas:traffic:v2';
const SNAPSHOT = 'https://raw.githubusercontent.com/DroneWuKong/droneclear_Forge/atlas-samples/traffic.json';
const MIN = 5;

function cell(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat)>90 || Math.abs(lon)>180) return -1;
  return Math.min(17,Math.floor((90-lat)/10))*36 + Math.min(35,Math.floor((lon+180)/10));
}
function aggregate(at, points) {
  if (!points.size) throw Error('No observations');
  const counts = new Map();
  for (const i of points.values()) counts.set(i,(counts.get(i)||0)+1);
  return {at,cells:[...counts].filter(([,n])=>n>=MIN).sort(([a],[b])=>a-b)};
}
export function airSample(text, now) {
  const {ac,now:at}=JSON.parse(text);
  if (!Number.isSafeInteger(at) || now-at>900000 || at-now>60000) throw Error('Invalid timestamp');
  const points=new Map();
  for (const r of ac) {
    const i=cell(r.lat,r.lon);
    if (i>=0 && typeof r.hex==='string' && r.hex && Number.isFinite(r.seen_pos) && r.seen_pos>=0 && r.seen_pos<=120) points.set(r.hex,i);
  }
  return aggregate(at,points);
}
export function shipSample(text, now) {
  const hours=new Map();
  for (const line of text.split('\n')) {
    if (!line.startsWith('SHIP ')) continue;
    const f=line.trim().split(/\s+/);
    if (f.length<15) continue;
    const at=Date.UTC(+f[1],+f[2]-1,+f[3],+f[4]), lat=+f[5],lon=+f[6],i=cell(lat,lon);
    if (i<0 || !Number.isFinite(at) || now-at<3600000 || now-at>=14400000) continue;
    if (!hours.has(at)) hours.set(at,new Map());
    hours.get(at).set(lat+','+lon,i);
  }
  if (!hours.size) throw Error('No recent ship reports');
  const at=Math.max(...hours.keys());
  return aggregate(at,hours.get(at));
}

async function download(url,limit) {
  const response=await fetch(url,{headers:{'User-Agent':'AtlasTraffic/1.0 (+https://uas-forge.com/)'},redirect:'manual',signal:AbortSignal.timeout(12000)});
  if (!response.ok || !response.body) throw Error('Feed unavailable');
  let bytes=0,text='';
  const decoder=new TextDecoder();
  for await (const chunk of response.body) {
    bytes+=chunk.byteLength;
    if (bytes>limit) throw Error('Oversize response');
    text+=decoder.decode(chunk,{stream:true});
  }
  return text+decoder.decode();
}
function safe(sample,now,ttl) {
  if (!Number.isSafeInteger(sample?.at) || now-sample.at>ttl || sample.at>now+60000 || !Array.isArray(sample.cells)) return null;
  const cells=[];
  for (const pair of sample.cells.slice(0,648)) {
    if (!Array.isArray(pair)) continue;
    const [i,n]=pair;
    if (Number.isInteger(i)&&i>=0&&i<648&&Number.isSafeInteger(n)&&n>=MIN) cells.push([i,n]);
  }
  return {at:sample.at,cells};
}
export function validate(value,now) {
  return {air:safe(value?.air,now,2700000),sea:safe(value?.sea,now,14400000)};
}
export async function collect(now) {
  const [air,sea]=await Promise.allSettled([
    download(AIR,12000000).then(t=>airSample(t,now)),
    download(SEA,5000000).then(t=>shipSample(t,now))
  ]);
  return {air:air.value??null,sea:sea.value??null};
}
export async function traffic(req,env) {
  if (req.method!=='GET') return new Response(null,{status:405,headers:{Allow:'GET'}});
  const now=Date.now(),store=env.PIE_DB;
  let old;
  try {old=await store?.get(KEY,'json')} catch {console.warn('Atlas cache read unavailable')}
  let {air,sea}=validate(old,now);
  if (!Number.isSafeInteger(old?.checked) || now-old.checked>=600000) {
    let grid={};
    try {grid=validate(JSON.parse(await download(SNAPSHOT,64000)),now)}
    catch {console.warn('Atlas scheduled sample unavailable')}
    if(!grid.air || !grid.sea || now-grid.air.at>1500000) {
      const fresh=await collect(now);
      grid.air=fresh.air??grid.air;
      grid.sea=fresh.sea??grid.sea;
    }
    if(grid.air&&(!air||grid.air.at>air.at))air=grid.air;
    if(grid.sea&&(!sea||grid.sea.at>sea.at))sea=grid.sea;
    try {await store?.put(KEY,JSON.stringify({checked:now,air,sea}),{expirationTtl:18000})}
    catch {console.warn('Atlas cache write unavailable')}
  }
  if (air||sea) return Response.json({air,sea},{headers:{'Cache-Control':'public, max-age=120'}});
  return Response.json({air:null,sea:null},{status:503,headers:{'Cache-Control':'no-store'}});
}
