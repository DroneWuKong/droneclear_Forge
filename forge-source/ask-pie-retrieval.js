/*
 * Ask PIE — deterministic cited retrieval over the public Patterns corpus.
 *
 * This module does not generate conclusions. It converts a natural-language
 * question into transparent search terms, ranks indexed records, and returns an
 * evidence packet with source URLs, dates, match reasons, coverage, and explicit
 * limitations. Pure functions are exported for Node software-only tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.AskPieRetrieval = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STOPWORDS = new Set([
    'a','an','and','are','as','at','be','been','being','by','can','could','did','do','does','for','from',
    'has','have','how','i','in','is','it','its','may','might','of','on','or','should','that','the','their',
    'there','these','this','to','was','were','what','when','where','which','who','why','will','with','would'
  ]);
  const TYPE_ORDER = ['article','flag','actor','ttp','prediction','entity','reference','component','platform','supplier','supplier_offer','supplier_change'];
  const TYPE_LABEL = Object.freeze({ article:'Article evidence', flag:'Indexed signal', actor:'Actor context', ttp:'TTP context' });
  const TYPE_DESTINATION = Object.freeze({ article:'/intel/', flag:'/patterns/', actor:'/actors/', ttp:'/ttps/' });
  const MAX_CITATIONS_PER_RECORD = 8;
  const RETRIEVAL_VERSION = 'lexical-subject-v2';
  const MAX_GROUPED_SOURCE_VERSIONS = 16;
  // A registry entry alone cannot disambiguate these ordinary query words.
  const AMBIGUOUS_SUBJECT_WORDS = new Set(['general','public','records','system','systems','technology','technologies','research','industry','manufacturing','government','defense','national','international','global','advanced','control','flight','drone','drones','air','ground','marine','group','company','corporation','inc','limited','ai']);

  function text(value) { return String(value == null ? '' : value).trim(); }
  function normalize(value) {
    return text(value).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  }
  function escapeRegex(value) { return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function termPattern(term) {
    const value = normalize(term);
    if (!value) return null;
    const body = value.split(' ').map(escapeRegex).join('[^a-z0-9]+');
    return new RegExp(`(?:^|[^a-z0-9])${body}(?=$|[^a-z0-9])`, 'i');
  }
  function queryTerms(query) {
    // Remove the question's retrieval instructions, not domain phrases such as
    // "public safety" or "flight records" elsewhere in the question.
    const question = normalize(query).replace(/^(?:what|which) (?:(?:is|are) (?:the )?)?(?:(?:public|indexed) )?(?:records|reporting|evidence)(?: (?:mention|mentions|describe|describes|discuss|discusses|identify|identifies|link|links))?\b/, '');
    const raw = question.split(' ').filter(Boolean);
    const meaningful = raw.filter(token => token.length > 1 && !STOPWORDS.has(token));
    return Array.from(new Set(meaningful)).slice(0, 16);
  }
  function safeHttpUrl(value) {
    const candidate = text(value);
    try { const url = new URL(candidate); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : ''; } catch { return ''; }
  }
  function canonicalArticleSource(record) {
    if (record.type !== 'article') return '';
    let source = '';
    for (const value of [record.sourceUrl, record.destination, record.citations?.[0]?.url]) {
      if (!value) continue;
      source = safeHttpUrl(value);
      if (source) break;
    }
    if (!source) return '';
    const url = new URL(source);
    // Fragments select a section/comment in one document. Search parameters,
    // path case, and trailing slashes can identify distinct documents.
    url.hash = '';
    return url.href;
  }
  function groupArticleSources(items, candidates = []) {
    const groups = new Map(), versions = new Map(), itemGroups = new Map(), output = [], titles = new Set(), listed = new Set();
    function append(item, onlyExisting) {
      const source = canonicalArticleSource(item.record);
      // Repeated tracker rows at one URL can report different dated events.
      // Preserve differing titles AND exact publication dates as separate rows.
      const key = source && JSON.stringify([source, normalize(item.record.title), recordSourceDate(item.record)]);
      if (!key) { if (!onlyExisting) output.push(item); return; }
      if (!onlyExisting) itemGroups.set(item,key);
      if (!groups.has(key)) {
        if (onlyExisting) return;
        const group = {...item}; groups.set(key, group); output.push(group);
        versions.set(key,new Set());
        titles.add(normalize(item.record.title));
      }
      versions.get(key).add(recordKey(item.record));
      if (versions.get(key).size > MAX_GROUPED_SOURCE_VERSIONS) return;
      const group = groups.get(key);
      if (group.record === item.record) return;
      const previous = group.record;
      const aliases = previous.sourceAliases || [{key:recordKey(previous), id:previous.id, destination:recordUrl(previous), sourceUrl:safeHttpUrl(previous.sourceUrl || previous.destination)}];
      group.record = {...previous, canonicalSourceUrl:source,
        sourceAliases:aliases.some(alias=>alias.key===recordKey(item.record)) ? aliases : [...aliases, {key:recordKey(item.record), id:item.record.id, destination:recordUrl(item.record), sourceUrl:safeHttpUrl(item.record.sourceUrl || item.record.destination)}],
        citations:dedupeCitations([...previous.citations, ...item.record.citations], Infinity)};
    }
    items.forEach(item=>{listed.add(item.record);append(item,false);});
    // Only an unmatched version of an already selected article can add an
    // alias. Avoid sorting/parsing every corpus URL a second time.
    if (titles.size) candidates.filter(record=>!listed.has(record) && record.type==='article' && titles.has(normalize(record.title)))
      .sort((a,b)=>recordKey(a).localeCompare(recordKey(b))).forEach(record=>append({record},true));
    if ([...versions.values()].some(keys=>keys.size > MAX_GROUPED_SOURCE_VERSIONS)) {
      // Do not truncate a large bibliography or return an unbounded alias list.
      // Oversized cohorts fall back to original rows and normal result paging.
      const emitted=new Set();
      return items.flatMap(item=>{
        const key=itemGroups.get(item), group=groups.get(key), count=versions.get(key)?.size || 0;
        if (!group) return [item];
        if (count > MAX_GROUPED_SOURCE_VERSIONS) return [{...item,record:{...item.record,sourceGroupingLimited:true,sourceVersionCount:count,sourceGroupingLimit:MAX_GROUPED_SOURCE_VERSIONS}}];
        if(emitted.has(key))return [];
        emitted.add(key);return [group];
      });
    }
    return output;
  }
  function withoutPublisherBoilerplate(value) {
    return value.replace(/the information portal for unmanned air system traffic management utm and counter uas c uas systems/g, '').trim();
  }
  function parseDate(value) {
    const raw = text(value);
    if (!raw) return null;
    // Source feeds can publish day.month.year; Date.parse treats 11.05 as
    // November 5 in US locales and rejects dates with days above twelve.
    const dmy = raw.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (dmy) {
      const [, day, month, year, hour = '0', minute = '0', second = '0'] = dmy;
      const parsed = new Date(Date.UTC(+year, +month - 1, +day, +hour, +minute, +second));
      return parsed.getUTCFullYear() === +year && parsed.getUTCMonth() === +month - 1 && parsed.getUTCDate() === +day && parsed.getUTCHours() === +hour && parsed.getUTCMinutes() === +minute && parsed.getUTCSeconds() === +second ? parsed : null;
    }
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
      const day = new Date(raw.slice(0,10));
      if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0,10) !== raw.slice(0,10)) return null;
    }
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  function dateValue(record) {
    return text(record && (record.published_at || record.pub_date || record.date || record.last_seen || record.first_seen));
  }
  function dateSortValue(value) {
    const parsed = parseDate(value);
    return parsed ? parsed.getTime() : 0;
  }
  function recordSourceDate(record) {
    return text(record.type === 'flag' ? record.source_published_at : record.date);
  }
  function flagDateFields(record) {
    const sourceDate = recordSourceDate(record);
    // Older indexes and saved packets used the observation date as `date`.
    return {date:sourceDate, source_published_at:sourceDate,
      observed_at:text(record.observed_at || (!Object.hasOwn(record, 'source_published_at') ? record.date : ''))};
  }
  function flatten(value, depth, output, seen) {
    if (value == null || depth > 5) return output;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      const scalar = text(value);
      if (scalar) output.push(scalar);
      return output;
    }
    if (typeof value !== 'object' || seen.has(value)) return output;
    seen.add(value);
    if (Array.isArray(value)) {
      value.slice(0, 160).forEach(item => flatten(item, depth + 1, output, seen));
    } else {
      Object.keys(value).sort().forEach(key => {
        if (/^(raw_html|content_html|embedding|body_text)$/i.test(key)) return;
        flatten(value[key], depth + 1, output, seen);
      });
    }
    return output;
  }
  function searchableText(record) { return normalize(flatten(record, 0, [], new Set()).join(' ')); }
  function unwrap(payload) { return payload && payload.data !== undefined ? payload.data : payload; }

  function citationKey(citation) {
    return JSON.stringify([text(citation.url), text(citation.title), text(citation.source), text(citation.date)]);
  }
  function normalizeCitation(value, fallback) {
    const row = value && typeof value === 'object' ? value : {};
    const url = safeHttpUrl(row.url || row.link || row.source_url || (fallback && fallback.url));
    if (!url || url.length > 2048) return null;
    return {
      url,
      title: text(row.title || row.name || row.label || (fallback && fallback.title)) || 'Source evidence',
      source: text(row.site || row.source || row.publisher || row.organization || (fallback && fallback.source)) || 'Source not labeled',
      date: text(row.published_at || row.pub_date || row.date || row.raw_date || (fallback && fallback.date)),
      kind: text(row.type || row.kind || (fallback && fallback.kind)) || 'source'
    };
  }
  function dedupeCitations(values, limit = MAX_CITATIONS_PER_RECORD) {
    const seen = new Set();
    const output = [];
    values.forEach(value => {
      if (!value) return;
      const key = citationKey(value);
      if (seen.has(key)) return;
      seen.add(key);
      output.push(value);
    });
    return Number.isFinite(limit) ? output.slice(0, limit) : output;
  }
  function citationsFromFlag(row) {
    const values = [];
    const direct = normalizeCitation({url:row.url || row.link || row.source_url, title:row.title, source:row.source, date:row.source_published_at}, { title:row.title, source:row.source });
    if (direct) values.push(direct);
    const sources = Array.isArray(row.sources) ? row.sources : [];
    sources.forEach(source => values.push(normalizeCitation(source, { title:row.title, kind:'flag source' })));
    const evidence = Array.isArray(row.evidence) ? row.evidence : [];
    evidence.forEach(source => values.push(normalizeCitation(source, { title:row.title, kind:'flag evidence' })));
    return dedupeCitations(values);
  }
  function citationsFromActor(row) {
    const values = [];
    const samples = Array.isArray(row.sample_articles) ? row.sample_articles : [];
    samples.forEach(sample => values.push(normalizeCitation(sample, { kind:'actor sample article' })));
    const evidence = Array.isArray(row.evidence_articles) ? row.evidence_articles : [];
    evidence.forEach(sample => values.push(normalizeCitation(sample, { kind:'actor evidence article' })));
    return dedupeCitations(values);
  }
  function citationsFromTtp(row) {
    const values = [];
    const matches = Array.isArray(row.sample_matches) ? row.sample_matches : [];
    matches.forEach(match => values.push(normalizeCitation(match, { title:row.description || row.ttp_id, kind:'defensive-signal match' })));
    const evidence = Array.isArray(row.evidence) ? row.evidence : [];
    evidence.forEach(match => values.push(normalizeCitation(match, { title:row.description || row.ttp_id, kind:'TTP evidence' })));
    return dedupeCitations(values);
  }

  function makeRecord(type, row, fields) {
    const title = text(fields.title) || 'Untitled indexed record';
    const summary = text(fields.summary) || 'No summary was provided by the source dataset.';
    const citations = dedupeCitations(fields.citations || []);
    const searchText = withoutPublisherBoilerplate(normalize([title, summary, fields.extra || '', searchableText(row)].join(' ')));
    return {
      id: text(fields.id) || `${type}-${normalize(title).slice(0, 80)}`,
      type,
      key:type === 'article' ? `article:${text(fields.id)}~${stableId(row)}` : `${type}:${text(fields.id)}`,
      title,
      summary,
      date: text(fields.date),
      ...(type === 'flag' ? {source_published_at:text(fields.source_published_at), observed_at:text(fields.observed_at)} : {}),
      source: text(fields.source),
      destination: fields.destination || TYPE_DESTINATION[type] || '/patterns-home/',
      semantics: text(fields.semantics),
      searchText,
      titleText: normalize(title),
      summaryText: withoutPublisherBoilerplate(normalize(summary)),
      citations,
      raw: row
    };
  }
  function articleRecords(payload) {
    const value = unwrap(payload);
    const rows = Array.isArray(value) ? value : (value && Array.isArray(value.articles) ? value.articles : []);
    return rows.map((row, index) => {
      const citation = normalizeCitation(row, { title:row.title, source:row.site, date:row.pub_date, kind:'article' });
      return makeRecord('article', row, {
        id:row.aid || row.id || stableId(row),
        title:row.title || row.aid,
        summary:row.summary || row.description || row.body_excerpt,
        date:row.pub_date || row.published_at || row.date,
        source:row.site || row.source,
        destination:citation ? citation.url : '/intel/',
        citations:citation ? [citation] : [],
        semantics:'Published article record. A publication is evidence of reporting, not automatic proof that every claim in it is correct.',
        extra:row.entities
      });
    });
  }
  function flagRecords(payload) {
    const value = unwrap(payload);
    const rows = Array.isArray(value) ? value : (value && Array.isArray(value.flags) ? value.flags : []);
    return rows.map((row, index) => makeRecord('flag', row, {
      id:row.id || row.flag_id || stableId(row),
      title:row.title || row.headline || row.flag_type || row.id,
      summary:row.detail || row.summary || row.description || row.rationale,
      date:row.source_published_at,
      source_published_at:row.source_published_at,
      observed_at:row.observed_at || row.last_seen || row.timestamp || row.date || row.first_seen,
      source:row.source || row.entity || row.category,
      citations:citationsFromFlag(row),
      semantics:'Analytic signal derived from indexed public records. It is not an allegation, legal finding, or authoritative compliance determination.'
    }));
  }
  function actorRows(payload) {
    const value = unwrap(payload) || {};
    if (Array.isArray(value)) return value;
    if (Array.isArray(value.fingerprints)) return value.fingerprints;
    if (Array.isArray(value.actors)) return value.actors;
    return [];
  }
  function actorEventRows(payload) {
    const value = unwrap(payload) || {};
    if (Array.isArray(value.actor_summary)) return value.actor_summary;
    if (Array.isArray(value.actor_summaries)) return value.actor_summaries;
    return [];
  }
  function mergeActorEvents(rows, eventPayload) {
    const index = Object.create(null);
    actorEventRows(eventPayload).forEach(row => {
      const actor = text(row.actor);
      if (actor) index[actor] = row;
    });
    return rows.map(row => {
      const event = index[text(row.actor)];
      return event ? Object.assign({}, row, {
        reporting_cluster_count:event.reporting_cluster_count,
        candidate_event_count:event.candidate_event_count,
        multi_source_candidate_event_count:event.multi_source_candidate_event_count,
        event_semantics:event.semantics
      }) : row;
    });
  }
  function actorRecords(payload, eventPayload) {
    return mergeActorEvents(actorRows(payload), eventPayload).map((row, index) => {
      const mentions = Number(row.article_mention_count || row.incident_count || 0);
      const sources = Number(row.unique_source_count || 0);
      const reporting = Number(row.reporting_cluster_count || 0);
      const candidates = Number(row.candidate_event_count || 0);
      const multi = Number(row.multi_source_candidate_event_count || 0);
      const clusterClause = reporting || candidates || multi
        ? ` Duplicate-adjusted reporting: ${reporting.toLocaleString()} reporting clusters, ${candidates.toLocaleString()} candidate-event clusters, ${multi.toLocaleString()} multi-site candidates.`
        : '';
      return makeRecord('actor', row, {
        id:row.actor || stableId(row),
        title:row.actor || row.name,
        summary:`${mentions.toLocaleString()} article mentions across ${sources.toLocaleString()} source labels.${clusterClause}`,
        date:row.last_seen,
        source:(row.top_sources && Object.keys(row.top_sources).slice(0, 4).join(', ')) || '',
        citations:citationsFromActor(row),
        semantics:'Actor-centered public-source reporting signal. Mentions and candidate-event clusters are not confirmed incidents or formal attribution.'
      });
    });
  }
  function ttpRecords(payload) {
    const value = unwrap(payload) || {};
    const rows = Array.isArray(value) ? value : (Array.isArray(value.results) ? value.results : []);
    return rows.map((row, index) => makeRecord('ttp', row, {
      id:row.ttp_id || row.id || stableId(row),
      title:row.ttp_name || row.ttp || row.description || row.ttp_id,
      summary:[row.description, row.verdict, row.counter_signal_count != null ? `${row.counter_signal_count} indexed defensive-signal matches` : ''].filter(Boolean).join(' · '),
      date:dateValue(row),
      source:'Indexed procurement/component corpus',
      citations:citationsFromTtp(row),
      semantics:'Keyword-based defensive-signal comparison. Missing indexed evidence does not prove that no program, inventory, spending, or capability exists.'
    }));
  }
  function buildCorpus(payloads) {
    return [
      ...articleRecords(payloads && payloads.articles),
      ...flagRecords(payloads && payloads.flags),
      ...actorRecords(payloads && payloads.actors, payloads && payloads.events),
      ...ttpRecords(payloads && payloads.ttps)
    ];
  }

  function recordKey(record) { return record.key || `${record.type}:${record.id}`; }
  function recordUrl(record) { return `/ask-pie/?record=${encodeURIComponent(recordKey(record))}`; }
  function stableId(row) {
    const value = JSON.stringify([row.url || row.source_url || '', row.title || row.name || row.event || '', row.site || row.source || '', row.pub_date || row.date || '']);
    let a = 2166136261, b = 5381;
    for (let i = 0; i < value.length; i++) { a = Math.imul(a ^ value.charCodeAt(i), 16777619); b = Math.imul(b, 33) ^ value.charCodeAt(i); }
    return `${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}`;
  }
  function genericRecords(payload, type, field) {
    const value = unwrap(payload) || {};
    const entries = Array.isArray(value) ? value : value[field] || [];
    const rows = Array.isArray(entries) ? entries : Object.entries(entries).map(([id, row]) => ({ ...row, id:row.id || id }));
    return rows.filter(row => row && typeof row === 'object').map(row => makeRecord(type, row, {
      id:row.id || row.pid || row.key || stableId(row), title:row.title || row.name || row.event || row.program || row.id,
      summary:row.summary || row.detail || row.description || row.rationale || row.note,
      date:row.published_at || row.pub_date || row.issued_at || row.date || row.last_seen,
      source:row.site || row.source || row.manufacturer,
      citations:citationsFromFlag(row),
      semantics:type === 'prediction' ? 'Forecast or preserved legacy judgment. Probability is not evidence confidence. Review the issued criteria and cohort before evaluating it.' : 'Indexed reference. Relationships require their own evidence; a matching name does not establish ownership, supply, or installation.'
    }));
  }
  function supplierRecords(profiles, offers, changes) {
    const suppliers=profiles?.suppliers || [], byId=new Map(suppliers.map(s=>[s.id,s]));
    const observation='Supplier-reported observation with dated source evidence. It is not independently verified inventory, a procurement advisory, or a compliance determination.';
    const records=[];
    for(const row of suppliers) records.push(makeRecord('supplier',row,{
      id:row.id,title:row.name,summary:`${row.country} supplier. ${row.legal_name || 'Legal identity awaiting review'}. ${row.identity_status}. ${row.reason || ''}`,
      date:row.identity_checked_at || row.discovered_at,source:row.name,destination:row.identity_source,
      citations:[{url:safeHttpUrl(row.identity_source),title:row.name,source:row.name,date:row.identity_checked_at || row.discovered_at,kind:'Supplier identity source'}],semantics:observation}));
    for(const row of offers?.offers || []) records.push(makeRecord('supplier_offer',row,{
      id:row.offer_id,title:row.identity.name,summary:`${byId.get(row.supplier_id)?.name || row.supplier_id}: ${row.price.amount ?? 'Price unknown'} ${row.price.currency || ''}; reported ${row.availability.status}; observed ${row.observed_at}; expires ${row.expires_at}. ${row.part_id?'Catalog match ('+(row.match_status || 'exact')+') '+row.part_id:'Component match awaiting review'}.`,
      date:row.observed_at,source:byId.get(row.supplier_id)?.name || row.supplier_id,destination:row.source_url,
      citations:[{url:safeHttpUrl(row.source_url),title:row.identity.name,date:row.observed_at,kind:'Supplier listing'}],semantics:observation}));
    for(const row of changes?.changes || []) records.push(makeRecord('supplier_change',row,{
      id:row.id,title:`Supplier-reported change: ${row.name}`,summary:`${byId.get(row.supplier_id)?.name || row.supplier_id}: ${row.fields.join(', ')} changed. Before: ${JSON.stringify(row.before)}. After: ${JSON.stringify(row.after)}.`,
      date:row.observed_at,source:byId.get(row.supplier_id)?.name || row.supplier_id,destination:row.source_url,
      citations:[{url:safeHttpUrl(row.source_url),title:row.name,date:row.observed_at,kind:'Supplier change source'}],semantics:observation}));
    return records;
  }
  // A transparent news filter, not an assessment of truth or relevance to a mission.
  // Restrict text matching to article content; publisher footers and entity names
  // alone cannot turn an unrelated article into a UAS result.
  function isUasArticle(record) {
    return /\b(?:drones?|uas|uavs?|suas|fpv|bvlos|rpas|quadcopters?|multirotors?|uncrewed aircraft|unmanned (?:aircraft|aerial|air vehicle)|drone-as-first-responder)\b/i.test(withoutPublisherBoilerplate(normalize([record.title,record.summary].filter(Boolean).join(' '))));
  }
  function sourceDateStatus(record, now) {
    const date=parseDate(recordSourceDate(record));
    if(!date)return 'unknown';
    const clock=parseDate(now);
    return clock && date.getTime()>clock.getTime()+86400000 ? 'future' : 'reported';
  }
  function compactRecord(record) {
    const shorten = (value, limit) => text(value).slice(0, limit);
    return {
      id:shorten(record.id, 240), key:recordKey(record), type:record.type, title:shorten(record.title, 320),
      summary:shorten(record.summary, 800), date:shorten(record.date, 80), source:shorten(record.source, 160),
      ...(record.type === 'article' ? {article_type:shorten(record.raw?.article_type || record.article_type,80),vertical:shorten(record.raw?.vertical || record.raw?.vertical_tag || record.vertical,80),date_basis:'source publication date'} : {}),
      ...(record.type === 'flag' ? Object.fromEntries(Object.entries(flagDateFields(record)).map(([key,value]) => [key,shorten(value,80)])) : {}),
      destination:recordUrl(record), sourceUrl:safeHttpUrl(record.destination),
      datasetDestination:record.type === 'flag' ? `/patterns/#flag=${encodeURIComponent(record.id)}` : record.type === 'entity' ? `/dossier/?m=${encodeURIComponent(record.id)}` : '',
      entities:record.raw && record.raw.entities && typeof record.raw.entities === 'object' ? Object.fromEntries(Object.entries(record.raw.entities).filter(([,values]) => Array.isArray(values)).map(([name, values]) => [name,values.filter(value => typeof value === 'string').slice(0,12).map(value => value.slice(0,120))])) : {},
      semantics:shorten(record.semantics, 500),
      titleText:shorten(record.titleText, 500), summaryText:shorten(record.summaryText, 1200), searchText:shorten(record.searchText, 1800),
      citations:record.citations.map(citation => ({...citation, title:shorten(citation.title, 320), source:shorten(citation.source, 160), url:citation.url}))
    };
  }
  function publicRecord(record) {
    const { searchText, titleText, summaryText, raw, ...visible } = record;
    return record.type === 'flag' ? {...visible, ...flagDateFields(record)} : visible;
  }
  function policyAdjustment(item, runtime) {
    const weights = runtime?.parameters?.feature_adjustments || {};
    const ranking = item.ranking || {};
    const citations = Array.isArray(item.record?.citations) ? item.record.citations.length : 0;
    return Number(weights.coverage || 0) * Number(ranking.coverage || 0)
      + Number(weights.weighted_coverage || 0) * Number(ranking.weightedCoverage || 0)
      + Number(weights.direct || 0) * Number(Boolean(ranking.direct))
      + Number(weights.subject_in_title || 0) * Number(Boolean(ranking.subjectInTitle))
      + Number(weights.citation_count || 0) * (Math.min(citations, 4) / 4);
  }
  function applyRetrievalPolicyPage(items, runtime) {
    if (!runtime || runtime.schema_version !== 'retrieval-shadow-runtime-v1'
      || runtime.policy_id !== 'ask-pie-ranking') return items;
    return items.map((item,index) => {
      const incumbentScore = Number(item.ranking?.score || 0);
      const adjustment = policyAdjustment(item, runtime);
      return {
        ...item,
        ranking:{
          ...item.ranking,
          incumbentScore,
          policyAdjustment:Math.round(adjustment * 1000000) / 1000000,
          score:Math.round((incumbentScore + adjustment) * 1000000) / 1000000,
          policyVersion:runtime.candidate_version,
          incumbentPosition:index + 1,
          reason:[...(item.ranking?.reason || []), `approved policy: ${runtime.candidate_version}`]
        }
      };
    }).sort((left,right) => right.ranking.score - left.ranking.score
      || left.ranking.incumbentPosition - right.ranking.incumbentPosition
      || recordKey(left.record).localeCompare(recordKey(right.record)));
  }

  // Large snapshots factor out only exact copies. Keep the record key readable
  // for source-version audits and use literal fallbacks for irregular rows.
  const layout = 'shared-record-fields-v1';
  function packResearch(index) {
    if (index.layout) throw new Error('Unexpected research record encoding');
    const records=index.records.map(row=>{
      if (!['article','supplier_offer','supplier_change'].includes(row.type)) return row;
      const {type,id,key,title,summary,date,source,sourceUrl,searchText,citations,...extra}=row;
      const prefix=normalize(title+' '+summary);
      const shared=Boolean(prefix && searchText.startsWith(prefix));
      if (extra.destination === recordUrl(row)) delete extra.destination;
      if (extra.datasetDestination === '') delete extra.datasetDestination;
      const only=citations.length===1 && citations[0];
      const common=only && only.url===sourceUrl && only.title===title && only.date===date
        && only.source===(type==='article' ? source : '') && typeof only.kind==='string'
        && Object.keys(only).length===5;
      // The suffix starts at a character boundary, even when a term was cut
      // by the indexer's existing search limit. No additional truncation.
      return {type,id,key,fields:[title,summary,date,source,sourceUrl,shared,
        shared ? searchText.slice(prefix.length) : searchText,common ? only.kind : citations,extra]};
    });
    return {...index,layout,records};
  }

  function expandRecord(row, includeSearch = true) {
    if (!Array.isArray(row.fields)) return row;
    const {type,id,key}=row;
    const [title,summary,date,source,sourceUrl,shared,suffix,refs,extra]=row.fields;
    const citations=typeof refs==='string'
      ? [{url:sourceUrl,title,source:type==='article'?source:'',date,kind:refs}] : refs;
    return {type,id,key,title,summary,date,source,sourceUrl,destination:recordUrl(row),
      datasetDestination:'',searchText:includeSearch && shared ? normalize(title+' '+summary)+suffix : suffix,citations,...extra};
  }

  function expandResearch(index) {
    if (!index?.layout) return index;
    if (index.layout!==layout || !Array.isArray(index.records)) throw new Error('Unsupported research layout');
    const {layout:ignored,...snapshot}=index;
    return {...snapshot,records:index.records.map(row=>expandRecord(row))};
  }

  // Private to a single edge request. Preserve the original array length for
  // offsets, term weights and ambiguous IDs. Keep cross-type subject evidence
  // and article versions used by the same ranking and citation code below.
  function researchRowReader(header, params) {
    if (header.layout!==layout || header.schema_version!==1 || header.records.length) throw new Error('Invalid research header');
    const {layout:ignored,records,...meta}=header;
    const id=text(params.get('record')).slice(0,500);
    const summary=params.get('view')==='summary';
    const query=text(params.get('q')).slice(0,240);
    const patterns=queryTerms(query).map(termPattern);
    const type=text(params.get('record_type'));
    const scope=['uas','all-articles'].includes(params.get('scope'));
    return {
      index:{...meta,records},
      add(row) {
        if (id || summary) {
          if (id && (recordKey(row)===id || `${row.type}:${row.id}`===id)) records.push(expandRecord(row,false));
          else records.length++;
          return;
        }
        const relevant=(!type || type==='all' || row.type===type) && (!scope || row.type==='article');
        if (!relevant && !query) {records.length++;return;}
        const record=expandRecord(row,Boolean(query && relevant));
        const search=query && relevant && withoutPublisherBoilerplate(record.searchText || '');
        if (query && (!relevant || !patterns.some(pattern=>pattern.test(search)))) {
          const {type,title,summary,id,key,date,sourceUrl,destination,citations}=record;
          const entities=record.entities || record.raw?.entities;
          // Unmatched articles can still contribute aliases and citations.
          records.push(relevant && type==='article'
            ? {type,title,summary:scope ? summary : '',entities,id,key,date,sourceUrl,destination,citations}
            : {type,title,entities,date,source_published_at:record.source_published_at});
        } else {
          if (!query) delete record.searchText;
          records.push(record);
        }
      }
    };
  }

  function projectResearch(index, params, policyContext) {
    index = expandResearch(index);
    if (!index || index.schema_version !== 1 || !Array.isArray(index.records)) throw new Error('Research index missing or incompatible');
    const query = text(params.get('q')).slice(0, 240);
    const type = text(params.get('record_type'));
    const id = text(params.get('record')).slice(0, 500);
    const scope = ['uas','all-articles'].includes(params.get('scope')) ? params.get('scope') : '';
    const parsedLimit = Number(params.get('limit'));
    const limit = Math.max(1, Math.min(100, Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.floor(parsedLimit) : 48));
    const offset = Math.max(0, Math.min(index.records.length, Math.floor(Number(params.get('offset')) || 0)));
    function visible(record) {
      const dataset = record.dataset || index.meta?.dataset_by_type?.[record.type];
      const source = index.meta?.inputs?.[dataset] || {};
      return {...publicRecord(record), ...(record.type === 'article' ? {source_date_status:sourceDateStatus(record,index.meta?.generated_at)} : {}), semantics:record.semantics || index.meta?.record_semantics?.[record.type] || 'Indexed public record; support and relationships require review.', dataset, dataset_sha256:record.dataset_sha256 || source.sha256 || null, dataset_generated_at:record.dataset_generated_at || source.generated_at || null, dataset_status:record.dataset_status || source.evidence_status || 'unversioned', dataset_origin:source.origin || 'untracked local input', dataset_revision:source.revision_verified === true ? source.upstream_ref : null};
    }
    const policyReceipt = policyContext?.policyReceipt || {
      policy_id:'ask-pie-ranking', version:RETRIEVAL_VERSION, configured_version:null,
      generation:0, fallback:false, fallback_reason:null, manifest_sha256:null, rollback_to:null
    };
    const runtime = policyContext?.retrievalPolicy;
    const canApply = Boolean(runtime && !policyReceipt.fallback
      && runtime.candidate_version === policyReceipt.version);
    const base = {schema_version:1, retrieval_version:canApply ? runtime.candidate_version : RETRIEVAL_VERSION,
      policy_receipt:{...policyReceipt,applied:false}, meta:index.meta, counts:index.counts,
      query:{q:query, record_type:type || 'all', limit, offset,
        ...(scope ? {scope} : {})}, records:[]};
    if (id) {
      const matches = index.records.filter(record => recordKey(record) === id || `${record.type}:${record.id}` === id);
      return {...base, record_status:matches.length === 1 ? 'found' : matches.length ? 'ambiguous' : 'missing', records:matches.length === 1 ? matches.map(visible) : []};
    }
    if (params.get('view') === 'summary') return base;
    let records = index.records.filter(record => !type || type === 'all' || record.type === type);
    if(scope) records=records.filter(record=>record.type==='article' && (scope!=='uas' || isUasArticle(record)));
    const after = parseDate(params.get('after'));
    if (after) records = records.filter(record => dateSortValue(recordSourceDate(record)) >= after.getTime());
    if (query && !queryTerms(query).length) return {...base, total_matches:0, ranked:[]};
    if (!query) {
      records.sort((a,b) => {
        if(scope){const priority={reported:0,future:1,unknown:2};const order=priority[sourceDateStatus(a,index.meta?.generated_at)]-priority[sourceDateStatus(b,index.meta?.generated_at)];if(order)return order;}
        return dateSortValue(recordSourceDate(b)) - dateSortValue(recordSourceDate(a)) || recordKey(a).localeCompare(recordKey(b));
      });
      const grouped=groupArticleSources(records.map(record=>({record})));
      return {...base, total_matches:grouped.length, records:grouped.slice(offset, offset + limit).map(item=>visible(item.record))};
    }
    // Rank once with the publication's clock; save that revision with packets.
    const ranked = rankedRecords(records, query, {now:index.meta && index.meta.generated_at, subjectRecords:index.records});
    const page = ranked.slice(offset, offset + limit)
      .map(item => ({record:visible(item.record), ranking:item.ranking}));
    const served = canApply ? applyRetrievalPolicyPage(page, runtime) : page;
    return {...base, policy_receipt:{...policyReceipt,applied:canApply},
      total_matches:ranked.length, ranked:served};
  }

  function countOccurrences(haystack, pattern) {
    if (!pattern) return 0;
    const matches = haystack.match(new RegExp(pattern.source, 'gi'));
    return matches ? matches.length : 0;
  }
  function queryContext(query, records = [], subjectRecords = records) {
    const terms=queryTerms(query);
    const patterns=terms.map(term => termPattern(term));
    const counts=terms.map(()=>0), names=new Set(), matchingRecords=[];
    const question=normalize(query);
    const meaningfulQuestion=terms.join(' ');
    const addName=value=>{
      const name=normalize(value);
      if (!question.includes(name) && !meaningfulQuestion.includes(name)) return;
      if (name.length >= 2 && name.length <= 120 && !AMBIGUOUS_SUBJECT_WORDS.has(name) && queryTerms(name).length && (termPattern(name).test(question) || termPattern(name).test(meaningfulQuestion))) names.add(name);
    };
    for (const record of records) {
      const search=withoutPublisherBoilerplate(record.searchText || '');
      let matches=false;
      patterns.forEach((pattern,i)=>{if(pattern.test(search)){counts[i]++;matches=true;}});
      if(matches)matchingRecords.push(record);
    }
    for (const record of subjectRecords) {
      if (record.type === 'entity' || record.type === 'actor') addName(record.title);
      const entities=record.entities || record.raw?.entities;
      for (const name of Array.isArray(entities?.companies) ? entities.companies : []) addName(name);
    }
    // Only exact, indexed names anchor a question. No alias guessing, fuzzy
    // matching, capitalization-based inference, or ownership inference.
    const subjects=[...names].sort();
    return {terms,phrase:normalize(query),patterns,subjects,subjectPatterns:subjects.map(termPattern),matchingRecords,
      weights:counts.map(count=>1+Math.log(1+records.length/(1+count)))};
  }
  function scoreRecord(record, query, options) {
    const context = options && options.context || queryContext(query);
    const terms = context.terms;
    if (!terms.length) return { score:0, matchedTerms:[], coverage:0, direct:false, reason:[] };
    const phrase = context.phrase;
    const titleText = record.titleText || normalize(record.title);
    const summaryText = withoutPublisherBoilerplate(record.summaryText || normalize(record.summary));
    const searchText = withoutPublisherBoilerplate(record.searchText || '');
    const matchedTerms = [];
    const reason = [];
    const matchedSubjects=(context.subjects || []).filter((subject,i)=>context.subjectPatterns[i].test(record.searchText || ''));
    const subjectInTitle=matchedSubjects.some(subject=>termPattern(subject).test(titleText));
    if (matchedSubjects.length) reason.push(`exact indexed subject: ${matchedSubjects.join(', ')}`);
    let score = 0;
    let matchedWeight = 0;
    terms.forEach((term, index) => {
      const pattern = context.patterns[index];
      if (!pattern.test(searchText)) return;
      const inTitle = countOccurrences(titleText, pattern);
      const inSummary = countOccurrences(summaryText, pattern);
      matchedTerms.push(term);
      matchedWeight += context.weights[index];
      if (inTitle) { score += context.weights[index] * (9 + Math.min(3, inTitle - 1)); reason.push(`${term}: title`); }
      else if (inSummary) { score += context.weights[index] * (5 + Math.min(2, inSummary - 1)); reason.push(`${term}: summary`); }
      else { score += context.weights[index] * 2; reason.push(`${term}: indexed fields`); }
    });
    if (phrase.length >= 5 && titleText.includes(phrase)) { score += 14; reason.push('full query: title'); }
    else if (phrase.length >= 5 && summaryText.includes(phrase)) { score += 8; reason.push('full query: summary'); }
    const coverage = matchedTerms.length / terms.length;
    const weightedCoverage = matchedWeight / context.weights.reduce((sum,value)=>sum+value,0);
    const direct = coverage === 1;
    if (direct) score += 8;
    else score += Math.round(coverage * 4);
    score += Math.min(4, record.citations.length);
    const age = dateSortValue(recordSourceDate(record));
    if (age) {
      const days = ((dateSortValue(options && options.now) || Date.now()) - age) / 86400000;
      if (days >= 0 && days <= 30) score += 3;
      else if (days >= 0 && days <= 180) score += 1;
    }
    return { score:Math.round(score), matchedTerms, coverage, weightedCoverage, matchedSubjects, subjectInTitle, direct, reason };
  }
  function rankedRecords(records, query, options) {
    records=Array.isArray(records) ? records : [];
    const context = queryContext(query, records, options && options.subjectRecords || records);
    const ranked=context.matchingRecords.map(record => ({
      record,
      ranking:scoreRecord(record, query, {...options,context})
    })).filter(item => item.ranking.matchedTerms.length > 0)
      .sort((left, right) => {
        // A lexical subject match prioritizes a result; it never excludes the
        // other side of a comparison or silently discards contextual matches.
        if (!!left.ranking.matchedSubjects.length !== !!right.ranking.matchedSubjects.length) return left.ranking.matchedSubjects.length ? -1 : 1;
        if (left.ranking.direct !== right.ranking.direct) return left.ranking.direct ? -1 : 1;
        if (left.ranking.subjectInTitle !== right.ranking.subjectInTitle) return left.ranking.subjectInTitle ? -1 : 1;
        if (right.ranking.score !== left.ranking.score) return right.ranking.score - left.ranking.score;
        if (right.ranking.weightedCoverage !== left.ranking.weightedCoverage) return right.ranking.weightedCoverage - left.ranking.weightedCoverage;
        const dateDelta = dateSortValue(recordSourceDate(right.record)) - dateSortValue(recordSourceDate(left.record));
        if (dateDelta) return dateDelta;
        const typeDelta = TYPE_ORDER.indexOf(left.record.type) - TYPE_ORDER.indexOf(right.record.type);
        return typeDelta || recordKey(left.record).localeCompare(recordKey(right.record));
      });
    return groupArticleSources(ranked, records);
  }
  function rankEvidence(records, query, options) {
    const limit = Math.max(1, Math.min(100, Number(options && options.limit) || 40));
    return rankedRecords(records, query, options).slice(0, limit);
  }
  function evidencePacket(ranked, query) {
    const direct = ranked.filter(item => item.ranking.direct && item.record.citations.length);
    const contextual = ranked.filter(item => !item.ranking.direct && item.record.citations.length);
    const analytic = ranked.filter(item => !item.record.citations.length);
    const citations = dedupeCitations(ranked.flatMap(item => item.record.citations), Infinity);
    const sources = new Set(citations.map(citation => normalize(citation.source)).filter(Boolean));
    const dated = citations.map(citation => parseDate(citation.date)).filter(Boolean).sort((a,b) => a-b);
    return {
      query:text(query),
      terms:queryTerms(query),
      ranked,
      direct,
      contextual,
      analytic,
      citations,
      uniqueSourceLabelCount:sources.size,
      coverageStart:dated.length ? dated[0].toISOString() : null,
      coverageEnd:dated.length ? dated[dated.length - 1].toISOString() : null,
      conclusionAllowed:false,
      contradictionAssessment:'not automatically assessed'
    };
  }

  function coverageFacts(catalogPayload, coveragePayload, errors) {
    const catalog = unwrap(catalogPayload) || {};
    const coverage = unwrap(coveragePayload) || {};
    const meta = coverage.meta || {};
    const concentration = meta.source_concentration || {};
    return {
      catalogGeneratedAt:catalog.meta && catalog.meta.generated_at,
      coverageGeneratedAt:meta.generated_at,
      indexedArticleCount:meta.analyzed_article_records,
      observedSourceCount:meta.observed_source_key_count,
      registeredSourceCount:meta.registered_source_count,
      topSourceShare:concentration.top_source_share,
      unparseableDateCount:meta.unparseable_publication_date_count,
      futureDatedCount:meta.future_dated_record_count,
      missingLanguageCount:meta.explicit_language_metadata_missing_record_count,
      missingGeographyCount:meta.explicit_geography_metadata_missing_record_count,
      caveat:text(meta.caveat) || 'Coverage describes indexed public records, not all available intelligence.',
      unavailableDatasets:Array.isArray(errors) ? errors.slice() : []
    };
  }

  function htmlEscape(value) {
    return text(value).replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[character]);
  }
  function formatDate(value) {
    if (/^\d{4}(?:-\d{2})?$/.test(text(value))) return `${text(value)} (source precision)`;
    const parsed = parseDate(value);
    if (!parsed) return text(value) ? `${text(value)} (unparsed source date)` : 'Date not reported';
    return new Intl.DateTimeFormat('en-US', { year:'numeric', month:'short', day:'numeric', timeZone:'UTC' }).format(parsed);
  }
  function formatPercent(value) {
    const number = Number(value);
    return Number.isFinite(number) ? `${(number * 100).toFixed(1)}%` : 'Not reported';
  }
  function renderCitation(citation, number) {
    return `<li id="citation-${number}"><a href="${htmlEscape(citation.url)}" target="_blank" rel="noopener noreferrer">[${number}] ${htmlEscape(citation.title)}</a><span>${htmlEscape(citation.source)} · Source published: ${citation.date ? htmlEscape(formatDate(citation.date)) : 'unknown'}</span></li>`;
  }
  function citationNumbers(record, packet) {
    const keys = packet.citations.map(citationKey);
    return record.citations.map(citation => keys.indexOf(citationKey(citation)) + 1).filter(number => number > 0);
  }
  function renderResult(item, packet) {
    const record = publicRecord(item.record);
    const position = Math.max(1, packet.ranked.findIndex(candidate => recordKey(candidate.record) === recordKey(record)) + 1);
    const numbers = citationNumbers(record, packet);
    const cited = numbers.map(number => `<a href="#citation-${number}">[${number}]</a>`).join(' ');
    const reasons = item.ranking.reason.slice(0, 6).map(reason => `<span>${htmlEscape(reason)}</span>`).join('');
    const aliases = record.sourceGroupingLimited
      ? `<p>Source grouping limit reached (${Number(record.sourceVersionCount)} indexed versions). Records remain separate with their own citations; not independent corroboration.</p>`
      : record.sourceAliases?.length > 1 ? `<p>${record.sourceAliases.length} indexed versions of this source; not independent corroboration. ${record.sourceAliases.map((alias,index)=>`<a href="${htmlEscape(`/ask-pie/?record=${encodeURIComponent(alias.key)}`)}">Exact version ${index+1}</a>`).join(' · ')}</p>` : '';
    const dates = record.type === 'flag'
      ? `<span>Source published: ${record.source_published_at ? htmlEscape(formatDate(record.source_published_at)) : 'unknown'}</span><span>Observed: ${record.observed_at ? htmlEscape(formatDate(record.observed_at)) : 'unknown'}</span>`
      : `<span>${htmlEscape(formatDate(record.date))}</span>`;
    return `<article class="evidence-card">
      <div class="evidence-head"><span class="type ${htmlEscape(record.type)}">${htmlEscape(TYPE_LABEL[record.type] || record.type)}</span><span class="score">retrieval score ${item.ranking.score}</span></div>
      <h3>${htmlEscape(record.title)} ${cited}</h3>
      <p>${htmlEscape(record.summary)}</p>
      <div class="evidence-meta">${dates}<span>${htmlEscape(record.source || 'Source label not reported')}</span><span>${item.ranking.direct ? 'all meaningful query terms matched' : `${Math.round(item.ranking.coverage * 100)}% meaningful term coverage`}</span></div>
      ${aliases}
      <div class="reasons">${reasons || '<span>indexed-field match</span>'}</div>
      <p class="semantics">${htmlEscape(record.semantics)}${record.dataset_status ? ` Dataset: ${htmlEscape(record.dataset_status)} (${htmlEscape(record.dataset_origin || 'origin untracked')}); source artifact date ${htmlEscape(record.dataset_generated_at || 'unknown')}.` : ''}</p>
      <div class="actions"><a href="${htmlEscape(record.destination)}"${safeHttpUrl(record.destination) ? ' target="_blank" rel="noopener noreferrer"' : ''}>Open exact record →</a>${record.datasetDestination ? ` · <a href="${htmlEscape(record.datasetDestination)}">Open dossier / source record</a>` : ''}</div>
      <div class="feedback-actions" data-feedback-record="${htmlEscape(recordKey(record))}" data-feedback-position="${position}"><span>Help improve this ranking:</span><button type="button" data-feedback-label="helpful">Useful</button><button type="button" data-feedback-label="wrong_match">Wrong match</button><button type="button" data-feedback-label="outdated_evidence">Outdated</button><button type="button" data-feedback-label="misleading_citation">Citation issue</button></div>
    </article>`;
  }
  function renderGroup(container, items, packet, emptyMessage) {
    container.innerHTML = items.length
      ? items.map(item => renderResult(item, packet)).join('')
      : `<div class="empty-state">${htmlEscape(emptyMessage)}</div>`;
  }
  function renderCoverage(container, facts) {
    const metrics = [
      ['Indexed articles', Number(facts.indexedArticleCount || 0).toLocaleString()],
      ['Observed source keys', Number(facts.observedSourceCount || 0).toLocaleString()],
      ['Registered collectors', Number(facts.registeredSourceCount || 0).toLocaleString()],
      ['Top-source share', formatPercent(facts.topSourceShare)],
      ['Unparseable dates', Number(facts.unparseableDateCount || 0).toLocaleString()],
      ['Future dates excluded', Number(facts.futureDatedCount || 0).toLocaleString()]
    ];
    container.innerHTML = `<div class="coverage-grid">${metrics.map(([label,value]) => `<div><strong>${htmlEscape(value)}</strong><span>${htmlEscape(label)}</span></div>`).join('')}</div>
      <p>${htmlEscape(facts.caveat)}</p>
      <p>Explicit language and geography metadata remain incomplete. Retrieval cannot repair absent sources, parser failures, inaccessible publications, or classified reporting.</p>
      ${facts.unavailableDatasets.length ? `<p class="warning">Unavailable datasets: ${htmlEscape(facts.unavailableDatasets.join(' · '))}</p>` : ''}`;
  }

  async function fetchJson(url) {
    const response = await fetch(url, { cache:'no-store' });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.json();
  }
  async function fetchDataset(type, query) {
    return fetchJson(`/api/data?type=${encodeURIComponent(type)}${query ? `&${query}` : ''}`);
  }
  async function researchRequest(values, signal) {
    const params = new URLSearchParams({type:'research_index', ...values});
    const response = await fetch(`/api/data?${params}`, {cache:'no-store', signal});
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || `Research unavailable (HTTP ${response.status})`);
    return {data:payload.data || payload, source:payload.source || 'unknown', freshness:payload.freshness || null};
  }
  function feedbackPayload({ feedbackId, label, query, publication, item = null, position = null }) {
    const record = item && publicRecord(item.record);
    return {
      schema_version:1,
      feedback_id:text(feedbackId).toLowerCase(),
      query:text(query).slice(0,300),
      policy_id:'ask-pie-ranking',
      policy_version:text(publication?.retrieval_version) || RETRIEVAL_VERSION,
      input_revision:text(publication?.meta?.input_revision) || 'unknown',
      label:text(label),
      target:record ? {
        record_key:recordKey(record),
        position:Number(position),
        record_type:text(record.type),
        features:{
          score:Number(item.ranking?.score || 0),
          coverage:Number(item.ranking?.coverage || 0),
          weighted_coverage:Number(item.ranking?.weightedCoverage || 0),
          direct:Boolean(item.ranking?.direct),
          subject_in_title:Boolean(item.ranking?.subjectInTitle),
          citation_count:Array.isArray(record.citations) ? record.citations.length : 0
        }
      } : null
    };
  }
  async function submitFeedback(payload, fetcher) {
    const requestFetch = fetcher || fetch;
    const response = await requestFetch('/api/autonomy/feedback', {
      method:'POST',
      headers:{'content-type':'application/json'},
      body:JSON.stringify(payload)
    });
    let result = {};
    try { result = await response.json(); } catch { /* Preserve the HTTP failure below. */ }
    if (!response.ok) throw new Error(result.error || `Feedback unavailable (HTTP ${response.status})`);
    return result;
  }
  async function fetchShadowStatus(fetcher) {
    const requestFetch = fetcher || fetch;
    const response = await requestFetch('/api/autonomy/shadow/status', {cache:'no-store'});
    if (!response.ok) throw new Error(`Shadow status unavailable (HTTP ${response.status})`);
    return response.json();
  }
  function shadowObservationPayload({ observationId, packet, publication }) {
    return {
      schema_version:1,
      observation_id:text(observationId).toLowerCase(),
      query:text(packet?.query).slice(0,300),
      policy_id:'ask-pie-ranking',
      policy_version:text(publication?.retrieval_version) || RETRIEVAL_VERSION,
      input_revision:text(publication?.meta?.input_revision) || 'unknown',
      results:(packet?.ranked || []).slice(0,100).map((item,index) => {
        const record = publicRecord(item.record);
        return {
          record_key:recordKey(record),
          position:index + 1,
          features:{
            score:Number(item.ranking?.score || 0),
            coverage:Number(item.ranking?.coverage || 0),
            weighted_coverage:Number(item.ranking?.weightedCoverage || 0),
            direct:Boolean(item.ranking?.direct),
            subject_in_title:Boolean(item.ranking?.subjectInTitle),
            citation_count:Array.isArray(record.citations) ? record.citations.length : 0
          }
        };
      })
    };
  }
  async function submitShadowObservation(payload, fetcher) {
    const requestFetch = fetcher || fetch;
    const response = await requestFetch('/api/autonomy/shadow', {
      method:'POST',
      headers:{'content-type':'application/json'},
      body:JSON.stringify(payload)
    });
    let result = {};
    try { result = await response.json(); } catch { /* Preserve the HTTP failure below. */ }
    if (!response.ok) throw new Error(result.error || `Shadow evaluation unavailable (HTTP ${response.status})`);
    return result;
  }
  function savedPacket(packet, publication) {
    return {schema_version:1, saved_at:new Date().toISOString(), query:packet.query, publication,
      ranked:packet.ranked.map(item => ({record:publicRecord(item.record), ranking:item.ranking})),
      citations:packet.citations, limitations:{conclusionAllowed:false, contradictionAssessment:packet.contradictionAssessment, sourceIndependence:'not assessed'}};
  }
  function readSaved(storage) {
    try { const rows = JSON.parse(storage.getItem('patterns.research.packets.v1') || '[]'); return Array.isArray(rows) ? rows.filter(row => row.schema_version === 1 && Array.isArray(row.ranked)).slice(0,6) : []; } catch { return []; }
  }
  function writeSaved(storage, packet) {
    const rows = [packet, ...readSaved(storage).filter(row => row.query !== packet.query || row.publication?.meta?.input_revision !== packet.publication?.meta?.input_revision)].slice(0,6);
    const serialized = JSON.stringify(rows);
    if (serialized.length > 2500000) throw new Error('Saved research storage is full. Export or remove an older packet first.');
    storage.setItem('patterns.research.packets.v1', serialized);
    return rows;
  }
  async function boot() {
    if (typeof document === 'undefined' || !document.querySelector('[data-ask-pie]')) return;
    const form = document.getElementById('ask-form'), input = document.getElementById('ask-query');
    const status = document.getElementById('ask-status'), summary = document.getElementById('answer-summary');
    const directNode = document.getElementById('direct-evidence'), contextNode = document.getElementById('context-evidence');
    const analyticNode = document.getElementById('analytic-context'), citationNode = document.getElementById('citations');
    const coverageNode = document.getElementById('ask-coverage');
    let current = null, generation = 0, controller = null;
    let shadowState = {enabled:false};
    const shadowStateReady = fetchShadowStatus()
      .then(value => { shadowState = value; return value; })
      .catch(() => shadowState);
    async function emitShadow(packet, publication) {
      const state = await shadowStateReady;
      if (!state.enabled || state.incumbent_version !== (text(publication?.retrieval_version) || RETRIEVAL_VERSION)
        || !globalThis.crypto?.randomUUID) return;
      const payload = shadowObservationPayload({
        observationId:crypto.randomUUID(), packet, publication
      });
      if (!payload.results.length) return;
      try { await submitShadowObservation(payload); } catch { /* Shadow must never alter the visible path. */ }
    }
    async function sendFeedback(button) {
      if (!current || !globalThis.crypto?.randomUUID) return;
      const panel = button.closest('[data-feedback-record], [data-feedback-query]');
      const label = button.dataset.feedbackLabel;
      const targetKey = panel?.dataset.feedbackRecord || '';
      const item = targetKey ? current.ranked.find(candidate => recordKey(candidate.record) === targetKey) : null;
      const position = item ? current.ranked.indexOf(item) + 1 : null;
      const controls = panel ? [...panel.querySelectorAll('button')] : [button];
      const original = button.textContent;
      controls.forEach(control => { control.disabled = true; });
      button.textContent = 'Recording…';
      try {
        const payload = feedbackPayload({
          feedbackId:crypto.randomUUID(), label, query:current.query,
          publication:current.publication, item, position
        });
        await submitFeedback(payload);
        button.textContent = 'Recorded for review';
        status.textContent = 'Feedback recorded with this query, policy version, source revision, and exact result features. It cannot change ranking without review and offline evaluation.';
      } catch (error) {
        controls.forEach(control => { control.disabled = false; });
        button.textContent = original;
        status.textContent = `Feedback not recorded: ${error.message}`;
      }
    }
    function bindFeedback() {
      [summary, directNode, contextNode, analyticNode].forEach(container => {
        container.querySelectorAll('[data-feedback-label]').forEach(button => {
          button.addEventListener('click', () => sendFeedback(button));
        });
      });
    }
    function coverage(publication) {
      const meta = publication.meta || {};
      const inputs = Object.entries(meta.inputs || {});
      coverageNode.innerHTML = `<p>Snapshot ${htmlEscape(meta.input_revision || 'unknown')}. Publication ${htmlEscape(meta.publication_revision || 'no single verified upstream revision')} · ${htmlEscape(meta.publication_consistency || 'source consistency unknown')}.</p>
        <p>Index built ${htmlEscape(meta.generated_at || 'unknown')}; served from ${htmlEscape(publication.source || 'saved packet')}. This is not the date of the underlying evidence.</p>
        <p>${htmlEscape(meta.caveat || 'Source coverage is limited to indexed public records.')}</p>
        <details><summary>Input revisions and availability</summary><ul>${inputs.map(([name,row]) => `<li>${htmlEscape(name)}: ${htmlEscape(row.status)} · ${htmlEscape(row.origin || 'origin untracked')} · upstream revision ${htmlEscape(row.upstream_ref || 'unverified')} · source artifact date ${htmlEscape(row.generated_at || 'unknown')} · ${htmlEscape(row.sha256 || 'no hash')}</li>`).join('')}</ul></details>`;
    }
    function display(packet, publication, saved) {
      document.querySelectorAll('[data-packet-results]').forEach(node=>{node.hidden=false;});
      const advanced=document.getElementById('advanced-search');if(advanced)advanced.href='/pie-search/?q='+encodeURIComponent(packet.query);
      current = savedPacket(packet, publication);
      coverage(publication);
      summary.innerHTML = `<h2>${saved ? 'Saved evidence packet' : 'Evidence packet'}</h2><div class="answer-facts"><strong>${packet.direct.length}</strong><span>direct cited matches</span><strong>${packet.contextual.length}</strong><span>contextual cited matches</span><strong>${packet.analytic.length}</strong><span>uncited context rows</span><strong>${packet.citations.length}</strong><span>complete source references</span></div>
        <p>${htmlEscape(packet.query)}. Ranking describes term matches. Contradictions and source independence remain unassessed.</p>
        <div class="feedback-actions feedback-query" data-feedback-query><span>Expected evidence is absent?</span><button type="button" data-feedback-label="missing_source">Report a missing source</button><small>Submitting stores this query and the current index/policy revision for human review. It does not validate a fact or change the live ranking.</small></div>`;
      renderGroup(directNode, packet.direct, packet, 'No cited record matched every meaningful query term.');
      renderGroup(contextNode, packet.contextual, packet, 'No partial cited matches in this packet.');
      renderGroup(analyticNode, packet.analytic, packet, 'No uncited context rows in this packet.');
      citationNode.innerHTML = packet.citations.length ? packet.citations.map((citation,index) => renderCitation(citation,index+1)).join('') : '<li>Source URLs are missing. These results are navigation leads.</li>';
      document.getElementById('save-packet').disabled = document.getElementById('export-packet').disabled = false;
      bindFeedback();
      if (!saved) void emitShadow(packet, publication);
    }
    function listSaved() {
      const node = document.getElementById('saved-packets');
      let rows=[];
      try { rows=readSaved(localStorage); } catch { node.innerHTML='<p>Browser storage unavailable. Export remains available.</p>'; return; }
      node.innerHTML = rows.length ? rows.map((row,index) => `<div><button type="button" data-saved="${index}">${htmlEscape(row.query)}</button> <small>saved ${htmlEscape(formatDate(row.saved_at))}</small> <button type="button" data-remove="${index}" aria-label="Remove saved packet ${index + 1}">Remove</button></div>`).join('') : '<p>No packets saved on this browser.</p>';
      node.querySelectorAll('[data-saved]').forEach(button => button.addEventListener('click', () => {
        generation++; if (controller) controller.abort();
        const row = rows[Number(button.dataset.saved)]; input.value = row.query;
        display(evidencePacket(row.ranked,row.query),row.publication,true);
        status.textContent = `Saved snapshot from ${row.saved_at}; not refreshed. Run the query to compare current evidence.`;
      }));
      node.querySelectorAll('[data-remove]').forEach(button => button.addEventListener('click', () => {
        try { localStorage.setItem('patterns.research.packets.v1',JSON.stringify(rows.filter((_,index) => index !== Number(button.dataset.remove)))); listSaved(); } catch { status.textContent = 'Browser storage is unavailable.'; }
      }));
    }
    function clearPacket() {
      current = null;
      document.querySelectorAll('[data-packet-results]').forEach(node => {node.hidden=true;});
      for (const node of [directNode,contextNode,analyticNode,citationNode,summary,coverageNode]) node.replaceChildren();
      document.getElementById('save-packet').disabled = document.getElementById('export-packet').disabled = true;
      const advanced = document.getElementById('advanced-search');
      if (advanced) advanced.href = '/pie-search/';
    }
    async function landing() {
      const serial = ++generation;
      if (controller) controller.abort();
      controller = new AbortController();
      clearPacket();
      status.textContent = 'Loading index coverage…';
      try {
        const result = await researchRequest({view:'summary'},controller.signal);
        if (serial !== generation) return;
        coverage({...result.data,source:result.source});
        status.textContent = Object.values(result.data.counts || {}).reduce((a,b) => a+Number(b),0).toLocaleString() +
          ' indexed records. Search requests return at most 48 records. Full article bodies load only on demand.';
      } catch(error) {
        if (serial === generation) status.textContent=error.message;
      }
    }
    async function run(query, updateUrl, record) {
      clearPacket();
      const serial = ++generation;
      if (controller) controller.abort(); controller = new AbortController();
      if (!record && !queryTerms(query).length) { status.textContent = 'Enter a specific actor, technology, program, or source term.'; return; }
      if (updateUrl) {
        const url = new URL(location.href); url.searchParams.delete('record'); url.searchParams.set('q',query); history.pushState(null,'',url);
      }
      status.textContent = 'Retrieving bounded evidence…';
      try {
        const result = await researchRequest(record ? {record} : {q:query,limit:'48'}, controller.signal);
        if (serial !== generation) return;
        const data = result.data;
        if (record && data.record_status !== 'found') {
          current = null; directNode.innerHTML = contextNode.innerHTML = analyticNode.innerHTML = ''; citationNode.innerHTML = '<li>No record selected.</li>';
          summary.hidden=false;
          summary.innerHTML = `<h2>Record ${htmlEscape(data.record_status || 'unavailable')}</h2><p>The exact requested identity cannot be resolved in this snapshot. No substitute was selected.</p>`;
          document.getElementById('save-packet').disabled = document.getElementById('export-packet').disabled = true;
          status.textContent = 'Try the saved packet for the historical snapshot, or search current records.'; return;
        }
        const ranked = data.ranked || data.records.map(row => ({record:row,ranking:{direct:true,score:0,coverage:1,reason:['exact record identity'],matchedTerms:[]}}));
        const label = record ? data.records[0].title : query;
        display(evidencePacket(ranked,label),{...data,records:undefined,ranked:undefined,source:result.source,freshness:result.freshness},false);
        if (record && data.records[0].type === 'article') {
          const selected=data.records[0];
          const button=document.createElement('button'); button.type='button'; button.textContent='Load article excerpt';
          summary.appendChild(button);
          button.addEventListener('click',async () => {
            button.disabled=true;
            try {
              const response=await fetch(`/api/data?type=intel_articles&record_key=${encodeURIComponent(recordKey(selected))}`,{cache:'no-store'});
              if(!response.ok)throw new Error(`HTTP ${response.status}`);
              const envelope=await response.json(), detail=envelope.data || envelope;
              if(serial!==generation)return;
              if(detail.record_status!=='found' || detail.record.title!==selected.title)throw new Error('Record missing, ambiguous, or changed since this index snapshot');
              const paragraph=document.createElement('p'); paragraph.textContent=detail.record.body_excerpt || 'No article body excerpt available.'; summary.appendChild(paragraph);
              button.textContent='Current source excerpt loaded; packet retains its original snapshot';
            } catch(error) { if(serial===generation){button.textContent=`Excerpt unavailable: ${error.message}`;button.disabled=false;} }
          });
        }
        status.textContent = `${ranked.length} records in this packet${data.total_matches != null ? ` of ${data.total_matches} matching records` : ''}. ${data.meta?.availability || 'availability unknown'} coverage. Open source details for publication revisions.`;
      } catch (error) {
        if (serial !== generation || error.name === 'AbortError') return;
        status.textContent = `Research unavailable: ${error.message}. Retry the search or open a saved packet.`;
      }
    }
    form.addEventListener('submit', event => {event.preventDefault(); run(input.value.trim(),true);});
    document.querySelectorAll('[data-example]').forEach(button => button.addEventListener('click', () => {input.value=button.dataset.example || '';run(input.value,true);}));
    window.addEventListener('popstate', () => {const params=new URL(location.href).searchParams; input.value=params.get('q') || ''; if (params.get('record') || input.value) run(input.value,false,params.get('record')); else void landing();});
    document.getElementById('save-packet').addEventListener('click', () => {
      if (!current) return;
      try { writeSaved(localStorage,current); listSaved(); status.textContent='Evidence packet saved on this browser with its citations and source revision.'; } catch(error) {status.textContent=error.message;}
    });
    document.getElementById('export-packet').addEventListener('click', () => {
      if (!current) return;
      const url=URL.createObjectURL(new Blob([JSON.stringify(current,null,2)],{type:'application/json'}));
      const anchor=document.createElement('a'); anchor.href=url; anchor.download='patterns-evidence-packet.json'; anchor.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
    });
    listSaved();
    const params = new URL(location.href).searchParams;
    input.value=params.get('q') || '';
    if (input.value || params.get('record')) await run(input.value,false,params.get('record'));
    else {
      await landing();
      if (!input.value && !current) input.focus();
    }
  }

  return {
    STOPWORDS, TYPE_ORDER, text, normalize, termPattern, queryTerms, safeHttpUrl, parseDate, canonicalArticleSource,
    normalizeCitation, dedupeCitations, citationsFromFlag, citationsFromActor, citationsFromTtp,
    articleRecords, flagRecords, actorRecords, ttpRecords, buildCorpus, scoreRecord, rankEvidence, applyRetrievalPolicyPage,
    packResearch, expandResearch, researchRowReader,
    evidencePacket, coverageFacts, htmlEscape, stableId, genericRecords, supplierRecords, compactRecord, recordKey, recordUrl, projectResearch, publicRecord, isUasArticle, sourceDateStatus, citationNumbers, renderResult, renderCitation, researchRequest, feedbackPayload, submitFeedback, fetchShadowStatus, shadowObservationPayload, submitShadowObservation, savedPacket, readSaved, writeSaved, boot
  };
});
