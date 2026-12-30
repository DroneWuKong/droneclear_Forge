// Run on a schedule outside the edge network. Persist only validated count grids.
import {writeFile} from 'node:fs/promises';
import {readFile} from 'node:fs/promises';
import {collect,validate} from '../workers/atlas-traffic.mjs';
const now=Date.now();
let old={};
try {old=JSON.parse(await readFile('previous-atlas.json','utf8'))} catch {}
const {air,sea}=await collect(now);
const output=validate({air:air??old.air,sea:sea??old.sea},now);
for (const [name,layer] of Object.entries(output)) {
  console.log(name,layer?.cells.length??0,'visible cells',name==='air'?(air?'updated':'missing'):(sea?'updated':'missing'));
}
if(!air&&!sea)throw Error('Neither feed refreshed');
await writeFile('traffic.json',JSON.stringify(output)+'\n');
