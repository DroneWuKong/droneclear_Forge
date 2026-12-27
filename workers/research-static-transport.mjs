import {decodeKVJSON, KV_JSON_LIMITS} from './kv-json-transport.mjs';

export const RESEARCH_GZIP_PATH = '/research_index.json.gzip';
const METADATA_PATH = '/research_index.metadata.json';
export const ARTICLE_GZIP_PATH = '/intel_articles.json.gzip';
const ARTICLE_METADATA_PATH = '/intel_articles.metadata.json';

async function boundedBytes(response, limit) {
  const declared = response.headers.get('Content-Length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit)) {
    await response.body?.cancel();
    throw new Error('Research asset exceeds its transport limit');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Research asset has no body');
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) throw new Error('Research asset exceeds its transport limit');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.byteLength;}
  return bytes;
}

// A 60 MiB JSON string with a single non-Latin-1 character can consume
// almost an entire isolate by itself. Hash the inflated bytes incrementally,
// and hold only the current block of JSON text while materializing records.
async function readResearchRows(response, metadata) {
  const declared = response.headers.get('Content-Length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared)>KV_JSON_LIMITS.encoded)) {
    await response.body?.cancel();
    throw new Error('Research asset exceeds its transport limit');
  }
  const hash = new crypto.DigestStream('SHA-256');
  const writer = hash.getWriter();
  let encoded=0, decoded=0, header, carry='', lastBlock=false;
  const decoder = new TextDecoder('utf-8',{fatal:true});
  const reader = response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      encoded+=chunk.byteLength;
      if (encoded>KV_JSON_LIMITS.encoded) throw new Error('Research asset exceeds its transport limit');
      controller.enqueue(chunk);
    }
  })).pipeThrough(new DecompressionStream('gzip')).getReader();
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      decoded+=value.byteLength;
      if (decoded>metadata.uncompressed_bytes) throw new Error('Research decoded length exceeded');
      await writer.write(value);
      const lines = (carry+decoder.decode(value,{stream:true})).split('\n');
      carry=lines.pop();
      if (carry.length>2*1024*1024) throw new Error('Research block exceeds limit');
      for (const line of lines) {
        if (line.length>2*1024*1024) throw new Error('Research block exceeds limit');
        if (!header) {
          if (!line.endsWith('"records":[')) throw new Error('Invalid research header');
          header=JSON.parse(line+']}');
          if (!header.layout || !Array.isArray(header.records) || header.records.length) throw new Error('Invalid research index layout');
          continue;
        }
        if (lastBlock) throw new Error('Missing research block separator');
        const body=line.endsWith(',')?line.slice(0,-1):line;
        const rows=JSON.parse('['+body+']');
        if (!rows.length || rows.length>64) throw new Error('Invalid research block');
        header.records.push(...rows);
        lastBlock=!line.endsWith(',');
      }
    }
    await writer.close();
    const digest = Array.from(new Uint8Array(await hash.digest), n=>n.toString(16).padStart(2,'0')).join('');
    if (decoded!==metadata.uncompressed_bytes || digest!==metadata.sha256)
      throw new Error('Research asset integrity mismatch');
    if (!header || carry+decoder.decode()!==']}' || !lastBlock)
      throw new Error('Incomplete research asset');
    return header;
  } catch (error) {
    await reader.cancel().catch(()=>{});
    await writer.abort().catch(()=>{});
    throw error;
  } finally {reader.releaseLock();writer.releaseLock();}
}

async function readPagesStaticJSON(assets, requestUrl, gzipPath, metadataPath) {
  if (!assets) return null;
  const fetchAsset = async path => {
    const url = new URL(requestUrl);
    url.pathname = path; url.search = '';
    // Gzip is the stored file format, never HTTP content coding. Request the
    // identity representation to avoid a fetch layer transparently inflating it.
    return assets.fetch(new Request(url, {headers:{'Accept-Encoding':'identity'}}));
  };
  const metadataResponse = await fetchAsset(metadataPath);
  if (metadataResponse.status === 404) return null;
  if (!metadataResponse.ok) throw new Error('Research metadata unavailable');
  const metadata = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(await boundedBytes(metadataResponse, 1024)));
  if (!metadata || metadata.schema !== 'kv-json-gzip-v1' || metadata.encoding !== 'gzip'
      || !Number.isSafeInteger(metadata.uncompressed_bytes) || metadata.uncompressed_bytes < 1
      || metadata.uncompressed_bytes > KV_JSON_LIMITS.decoded || !/^[a-f0-9]{64}$/.test(metadata.sha256 || '')) {
    throw new Error('Invalid research transport metadata');
  }
  const response = await fetchAsset(gzipPath);
  if (!response.ok) throw new Error('Research compressed asset unavailable');
  const coding = response.headers.get('Content-Encoding');
  if (coding && coding.toLowerCase() !== 'identity') {
    await response.body?.cancel();
    throw new Error('Research gzip asset must use identity HTTP content coding');
  }
  if (metadata.framing !== undefined) {
    if (gzipPath !== RESEARCH_GZIP_PATH || metadata.framing !== 'research-rows-v1')
      throw new Error('Unrecognized research framing');
    return readResearchRows(response,metadata);
  }
  return decodeKVJSON(await boundedBytes(response, KV_JSON_LIMITS.encoded), metadata);
}

export function readResearchStaticJSON(assets, requestUrl) {
  return readPagesStaticJSON(assets, requestUrl, RESEARCH_GZIP_PATH, METADATA_PATH);
}

export function readArticleStaticJSON(assets, requestUrl) {
  return readPagesStaticJSON(assets, requestUrl, ARTICLE_GZIP_PATH, ARTICLE_METADATA_PATH);
}
