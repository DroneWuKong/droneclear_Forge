import { scheduleReport } from './report-refresh.mjs';
import { DurableObject } from 'cloudflare:workers';
import { budgetDecision, limits, modelState, settleModelUsage } from './proxy-policy.mjs';
import { reserveSupplier, settleSupplier, supplierBudgetStatus } from './supplier-budget.mjs';
export class ModelBudget extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS budget (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS supplier_budget (month TEXT PRIMARY KEY, value TEXT NOT NULL)');
  }
  // These synchronous operations run in a dedicated object, isolated from quota state.
  issueReportTicket() {
    const token = crypto.randomUUID();
    this.ctx.storage.kv.put('ticket', {token, until:Date.now()+60000});
    return token;
  }
  redeemReportTicket(token) {
    const kv = this.ctx.storage.kv;
    const ticket = kv.get('ticket');
    if (!ticket || ticket.until <= Date.now() || ticket.token !== token) return false;
    kv.delete('ticket');
    return true;
  }
  recordReportCheck(state) {
    this.ctx.storage.kv.put('lastCheck', {state, checked:new Date().toISOString()});
  }
  lastReportCheck() {
    return this.ctx.storage.kv.get('lastCheck') || null;
  }
  beginReport(revision) {
    const kv = this.ctx.storage.kv;
    const prior = kv.get('refresh');
    if (prior?.until > Date.now() && (prior.lease || prior.revision === revision)) {
      return {state:prior.failures && !prior.lease ? 'backoff' : 'pending'};
    }
    const lease = crypto.randomUUID();
    kv.put('refresh', {lease, revision, until:Date.now()+120000,
      failures:prior?.revision === revision ? prior.failures : 0});
    return {lease};
  }
  finishReport(lease, success) {
    const kv = this.ctx.storage.kv;
    const prior = kv.get('refresh');
    if (!lease || prior?.lease !== lease) return;
    const failures = success ? 0 : Math.min(6, prior.failures+1);
    // Allow KV to propagate before another location can spend on this revision.
    const delay = success ? 90000 : Math.min(3600000, 120000 * 2 ** (failures-1));
    kv.put('refresh', {revision:prior.revision, failures, until:Date.now()+delay});
  }
  #modelRow() {
    const row=this.ctx.storage.sql.exec('SELECT value FROM budget WHERE id=1').toArray()[0];
    return row ? JSON.parse(row.value) : null;
  }
  #saveModel(state) {
    this.ctx.storage.sql.exec('INSERT INTO budget (id,value) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',JSON.stringify(state));
  }
  async reserve({units,pool='chat'}) {
    return this.ctx.storage.transactionSync(()=>{
      const result=budgetDecision(this.#modelRow(),units,Date.now(),limits,pool);
      if (!result.allowed) return {allowed:false,retryAfter:result.retryAfter,groqAvailable:result.groqAvailable};
      const id=crypto.randomUUID();
      result.state.holds[id]={units,pool};
      this.#saveModel(result.state);
      return {allowed:true,id};
    });
  }
  settleModel(input) {
    return this.ctx.storage.transactionSync(()=>{
      const state=settleModelUsage(this.#modelRow(),input,Date.now());
      if (state) this.#saveModel(state);
      return Boolean(state);
    });
  }
  modelStatus() {
    const state=modelState(this.#modelRow(),Date.now());
    return {limits,reset:new Date((state.day+1)*86400000).toISOString(),
      requests:state.dayCount,units:state.units,measured_tokens:state.measured,
      settled:state.settled,groups:state.usage};
  }
  async reserveSupplier(input) {
    return this.ctx.storage.transactionSync(() => {
      const now = new Date();
      const month = now.toISOString().slice(0, 7);
      const priorMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth()-1, 1)).toISOString().slice(0,7);
      const priorRow = this.ctx.storage.sql.exec('SELECT value FROM supplier_budget WHERE month=?', priorMonth).toArray()[0];
      const prior = priorRow ? JSON.parse(priorRow.value) : {entries:{}};
      if (prior.entries[input.id]) return {allowed:false, duplicate:true, entry:prior.entries[input.id], month:priorMonth};
      const row = this.ctx.storage.sql.exec('SELECT value FROM supplier_budget WHERE month=?', month).toArray()[0];
      const current = row ? JSON.parse(row.value) : null;
      const weeklyCount = [...Object.values(prior.entries), ...Object.values(current?.entries || {})].filter(entry=>entry.week===input.week).length;
      if (!current?.entries[input.id] && weeklyCount >= 10) return {allowed:false, reason:'weekly_limit', month};
      const result = reserveSupplier(current, input);
      if (result.allowed) this.ctx.storage.sql.exec('INSERT INTO supplier_budget(month,value) VALUES(?,?) ON CONFLICT(month) DO UPDATE SET value=excluded.value', month, JSON.stringify(result.state));
      return {allowed:result.allowed, duplicate:result.duplicate || false, entry:result.entry, reason:result.reason, month};
    });
  }
  async settleSupplier({month, ...input}) {
    return this.ctx.storage.transactionSync(() => {
      const row = this.ctx.storage.sql.exec('SELECT value FROM supplier_budget WHERE month=?', month).toArray()[0];
      const state = settleSupplier(row ? JSON.parse(row.value) : null, input);
      this.ctx.storage.sql.exec('UPDATE supplier_budget SET value=? WHERE month=?', JSON.stringify(state), month);
      return supplierBudgetStatus(state);
    });
  }
  async supplierStatus() {
    const month = new Date().toISOString().slice(0, 7);
    const row = this.ctx.storage.sql.exec('SELECT value FROM supplier_budget WHERE month=?', month).toArray()[0];
    return supplierBudgetStatus(row ? JSON.parse(row.value) : {month, entries:{}});
  }
}
export default { scheduled:scheduleReport, fetch() { return new Response('Not found', { status: 404 }); } };
