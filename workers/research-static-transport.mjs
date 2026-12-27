import {decodeKVJSON, KV_JSON_LIMITS} from './kv-json-transport.mjs';
import research from '../forge-source/ask-pie-retrieval.js';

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

// Do not hold the inflated bytes, a UTF-16 document and an expanded catalog
// together. Verify the complete publication even for a single record lookup.
async function readResearchRows(response, metadata, params) {
  const digest = new crypto.DigestStream('SHA-256');
  const hash = digest.getWriter();
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let encoded = 0, decoded = 0, tail = '', rows, expectRow = false;
  const bounded = new TransformStream({
    transform(chunk, controller) {
      encoded += chunk.byteLength;
      if (encoded > KV_JSON_LIMITS.encoded) throw new Error('Research asset exceeds its transport limit');
      controller.enqueue(chunk);
    }
  });
  const stream = response.body.pipeThrough(bounded).pipeThrough(new DecompressionStream('gzip'));
  for await (const bytes of stream) {
    decoded += bytes.byteLength;
    if (decoded > metadata.uncompressed_bytes) throw new Error('Research asset exceeds declared size');
    await hash.write(bytes);
    const lines = (tail + decoder.decode(bytes, {stream:true})).split('\n');
    tail = lines.pop();
    if (tail.length > 1024*1024) throw new Error('Oversized research frame');
    for (const line of lines) {
      if (!rows) {
        if (!line.endsWith(',"records":[')) throw new Error('Invalid research framing');
        rows = research.researchRowReader(JSON.parse(line+']}'), params);
      } else {
        if (rows.index.records.length && !expectRow) throw new Error('Missing research separator');
        expectRow = line.endsWith(',');
        rows.add(JSON.parse(expectRow ? line.slice(0,-1) : line));
      }
    }
  }
  await hash.close();
  const sha = Array.from(new Uint8Array(await digest.digest), byte => byte.toString(16).padStart(2,'0')).join('');
  if (decoded !== metadata.uncompressed_bytes || sha !== metadata.sha256 ||
      !rows || expectRow || tail + decoder.decode() !== ']}') throw new Error('Invalid research snapshot');
  return rows.index;
}

async function readPagesStaticJSON(assets, requestUrl, gzipPath, metadataPath, params) {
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
  if (params && metadata.framing === 'records-v1' && crypto.DigestStream) {
    const declared = response.headers.get('Content-Length');
    if (declared !== null && (!/^\d+$/.test(declared) || Number(declared)>KV_JSON_LIMITS.encoded)) {
      await response.body?.cancel();
      throw new Error('Research asset exceeds its transport limit');
    }
    return readResearchRows(response, metadata, params);
  }
  return decodeKVJSON(await boundedBytes(response, KV_JSON_LIMITS.encoded), metadata);
}

export function readResearchStaticJSON(assets, requestUrl, params) {
  return readPagesStaticJSON(assets, requestUrl, RESEARCH_GZIP_PATH, METADATA_PATH, params);
}

export function readArticleStaticJSON(assets, requestUrl) {
  return readPagesStaticJSON(assets, requestUrl, ARTICLE_GZIP_PATH, ARTICLE_METADATA_PATH);
}
