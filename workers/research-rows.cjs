// The search corpus repeats names, dates and URLs in each row and citation.
// Encode only exact repetitions, after deduplication and before the usual gzip
// size and integrity checks. Keep other citation shapes and extra fields intact.
const ask = require('../forge-source/ask-pie-retrieval.js');

function citation(type, title, source, date, url) {
  return {url, title, source:type === 'supplier_offer' ? '' : source, date,
    kind:type === 'supplier_offer' ? 'Supplier listing' : 'article'};
}

function pack(row) {
  const {type,id,key,title,summary,date,source,sourceUrl,destination,searchText,citations,
    entities,datasetDestination,...extra} = row;
  if (!['article','supplier_offer'].includes(type) || datasetDestination !== '' ||
      destination !== ask.recordUrl(row) || typeof searchText !== 'string') return row;
  const prefix = ask.normalize(title + ' ' + summary);
  const suffix = searchText.startsWith(prefix) ? searchText.slice(prefix.length) : null;
  const same = JSON.stringify(citations) === JSON.stringify([citation(type,title,source,date,sourceUrl)]);
  return [type,id,key,title,summary,date,source,sourceUrl,entities, suffix ?? searchText,
    suffix !== null, same ? null : citations, extra];
}

function unpack(row) {
  if (!Array.isArray(row)) return row;
  const [type,id,key,title,summary,date,source,sourceUrl,entities,value,prefixed,citations,extra] = row;
  if (row.length !== 13 || !['article','supplier_offer'].includes(type)) throw Error('Invalid research row');
  return {type,id,key,title,summary,date,source,sourceUrl,entities,...extra,
    destination:ask.recordUrl({type,id,key}),datasetDestination:'',
    searchText:prefixed ? ask.normalize(title + ' ' + summary) + value : value,
    citations:citations ?? [citation(type,title,source,date,sourceUrl)]};
}

function encode(index) {
  return {...index,row_encoding:'shared-fields-v1',records:index.records.map(pack)};
}

function decode(index) {
  if (!index?.row_encoding) return index;
  if (index.row_encoding !== 'shared-fields-v1') throw Error('Unknown research row encoding');
  for (let i=0;i<index.records.length;i++) index.records[i]=unpack(index.records[i]);
  delete index.row_encoding;
  return index;
}

module.exports = {encode,decode};
