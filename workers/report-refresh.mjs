// The scheduler gets one short-lived capability to run the fixed refresh.
// It never receives an owner credential, a custom prompt or a report body.
export const refreshPath = '/api/wingman/report/refresh';
export function coordinator(env) {
  return env.MODEL_BUDGET.get(env.MODEL_BUDGET.idFromName('wingman-report-refresh-v1'));
}

export async function scheduleReport(_event, env) {
  const ticket = await coordinator(env).issueReportTicket();
  const response = await fetch('https://uas-forge.com' + refreshPath, {
    method:'POST', redirect:'manual', headers:{'X-Report-Ticket':ticket},
    signal:AbortSignal.timeout(110000),
  });
  if (!response.ok) throw new Error('Wingman refresh HTTP ' + response.status);
  const {state} = await response.json();
  if (!['current','generated','pending'].includes(state)) throw new Error('Missing refresh receipt');
  await coordinator(env).recordReportCheck(state);
}
