/* Only the renderer is public. All results, disclosures and citations stay under /private/. */
(() => {
  'use strict';
  const heading = document.querySelector('h1');
  if (!heading) return;
  const panel = document.createElement('section');
  panel.id = 'ddg-program-update';
  panel.className = 'ddg-review';
  panel.setAttribute('aria-label', 'Program review');
  panel.textContent = 'Loading program review…';
  (document.querySelector('#main-content .sub') || heading).insertAdjacentElement('afterend', panel);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const fmt = n => n.toLocaleString('en-US');
  const sum = (rows, field) => rows.reduce((n, r) => n + r[field], 0);
  const org = r => '<a href="/private/dossiers/#' + encodeURIComponent(r.dossier) + '">' + esc(r.company) + '</a>';
  const mount = (id, html) => {
    const target = document.getElementById(id);
    if (target) target.innerHTML = html;
  };
  function render(data) {
    const {phase_1:one, phase_2:two, phase_2_5:qual, phase_3:three, sources} = data;
    const cite = key => {
      const source = sources[key];
      const url = new URL(source.url);
      if (url.protocol !== 'https:') throw Error('Invalid source');
      return '<a href="' + esc(url.href) + '" target="_blank" rel="noopener noreferrer">' +
        esc(source.title) + '</a>' + (source.published ? ' · ' + esc(source.published) : '');
    };
    const reviewed = 'Reviewed ' + esc(data.reviewed_on);
    const entries = three.invitees.reduce((n, r) => n + r.missions.length, 0);
    const units = fmt(sum(two.rows, 'listed_units'));
    const roster = three.invitees.length + ' companies · ' + entries + ' entries';
    const meeting = esc(three.window) + ' · ' + esc(three.venue);
    const links = '<a href="/private/dossiers/#ddg-program-update">Research note</a> · ' +
      '<a href="/private/data/#ddg-review.json">Source data</a>';
    const compact = '<a href="/private/ddg/#g3">Phase 3 invitations</a> · ' +
      '<a href="/private/ddg/#g25">Gauntlet 2.5 results</a> · ' + links;
    const reports = slug => data.disclosures.filter(item => item.dossier === slug).map(item =>
      '<p><b>' + esc(item.kind) + '</b> · ' + esc(item.note) + ' ' + cite(item.source) + '</p>').join('');
    const dates = data.dates.map(item => '<p><b>' + esc(item.date) + '</b> · ' +
      esc(item.label) + ' · ' + cite(item.source) + '</p>').join('');
    const strip = '<div class="ddg-metrics">' +
      [['g2', units, 'G-II units listed'], ['g25', qual.winners.length, 'G-2.5 winners'],
       ['g3', three.invitees.length, 'G-III invitees']].map(([id, count, label]) =>
        '<a href="/private/ddg/#' + id + '"><strong>' + count + '</strong>' + label + '</a>').join('') + '</div>';
    if (document.getElementById('release')) {
      panel.innerHTML = '<b>Drone Dominance · ' + reviewed + '</b>' + strip +
        '<p><b>' + meeting + '</b> · ' + roster + '</p>' + dates + '<p>' + links + '</p>';
    } else if (document.getElementById('ddg-tabs')) {
      panel.innerHTML = '<b>' + reviewed + '</b> · ' + links;
    } else {
      panel.innerHTML = '<b>' + reviewed + '</b> · ' + compact;
    }
    const grid = (labels, rows) => '<div class="ddg-scroll"><table><thead><tr>' +
      labels.map(label => '<th scope="col">' + label + '</th>').join('') + '</tr></thead><tbody>' +
      rows.map(row => '<tr>' + row.map(cell => '<td>' + cell + '</td>').join('') + '</tr>').join('') +
      '</tbody></table></div>';
    const companies = new Map([...two.rows, ...qual.winners, ...three.invitees].map(r => [r.dossier, r]));
    if (document.getElementById('ddg-tabs')) {
      mount('review-date', esc(data.reviewed_on));
      mount('review-g1', '<b>Fulfillment · ' + esc(one.as_of) + ' · Including bonuses</b><p>' +
        ['ordered','shipped','accepted'].map(k => fmt(sum(one.rows, k)) + ' ' + k).join(' · ') + '</p>' +
        '<details><summary>View all recipients</summary>' +
        grid(['Company','Ordered','Shipped','Accepted'], one.rows.map(r =>
          [esc(r.company),fmt(r.ordered),fmt(r.shipped),fmt(r.accepted)])) + '</details>' + cite('leaderboard'));
      mount('review-g2', '<b>Gauntlet II · ' + units + ' units listed</b><p>' + esc(two.note) + '</p>' +
        '<div class="ddg-columns">' + ['A','B'].map(mission => {
          const rows = two.rows.filter(r => r.mission === mission);
          return '<div><h3>' + (mission === 'A' ? 'Deep Strike' : 'Close Quarters Battle') +
            ' · ' + fmt(sum(rows,'listed_units')) + '</h3>' +
            grid(['#','Company','Listed'],rows.map(r => [esc(r.rank),org(r),fmt(r.listed_units)])) + '</div>';
        }).join('') + '</div><p>' + cite('leaderboard') + '</p>' +
        data.disclosures.filter(d => two.rows.some(r => r.dossier === d.dossier)).map(d =>
          '<p>' + org(companies.get(d.dossier)) + ' · ' + esc(d.note) + ' ' + cite(d.source) + '</p>').join(''));
      mount('review-g25', '<b>' + esc(qual.window) + ' · ' + esc(qual.venue) + '</b><p>' +
        qual.invitees.length + ' invited · ' + (qual.advanced.length + qual.qualifier_only.length) +
        ' participated · ' + qual.advanced.length + ' advanced · ' + qual.winners.length + ' won</p>' +
        grid(['Rank','Winner','Points','Orders'],qual.winners.map(r =>
          [esc(r.rank),org(r),r.points.toFixed(1),'Unreported'])) + '<p>' + esc(qual.note) + '</p>' +
        '<details><summary>Qualifier breakdown</summary>' +
        [['Advanced',qual.advanced],['Qualifier only',qual.qualifier_only],['Did not participate',qual.did_not_participate]]
          .map(([label,names]) => '<p><b>' + label + '</b> · ' + names.map(esc).join(', ') + '</p>').join('') +
        '</details>' + qual.winners.map(r => reports(r.dossier)).join('') +
        '<p>' + ['advanced','winners','leaderboard'].map(cite).join(' · ') + '</p>');
      const prior = new Set(two.rows.map(r => r.dossier));
      const returning = three.invitees.filter(r => prior.has(r.dossier)).length;
      mount('review-g3','<b>' + meeting + '</b><p>' + roster + ' · ' + returning +
        ' of ' + prior.size + ' G-II finalists invited</p><p>' + esc(three.note) + '</p>' +
        grid(['Invited company','Mission','G-II top five'],three.invitees.map(r =>
          [org(r),esc(r.missions.join(' + ')),prior.has(r.dossier) ? 'Yes' : 'No'])) +
        '<p>A · Deep Strike &nbsp; B · Close Quarters Battle</p><p>' + cite('roster') + ' · ' + cite('vendors') + '</p>' +
        three.invitees.map(r => reports(r.dossier)).join('') + '<h3>Published dates</h3>' + dates);
    }
    return slug => {
      const rows = two.rows.filter(r => r.dossier === slug);
      const winner = qual.winners.find(r => r.dossier === slug);
      const invite = three.invitees.find(r => r.dossier === slug);
      if (!rows.length && !winner && !invite) return '';
      return '<section class="ddg-review"><b>' + esc(companies.get(slug).company) + ' · ' + reviewed + '</b>' +
        (rows.length ? '<p>G-II · ' + fmt(sum(rows,'listed_units')) + ' units listed across ' + rows.length +
          (rows.length === 1 ? ' placement' : ' placements') + ' · ' + cite('leaderboard') + '</p>' : '') +
        (winner ? '<p>G-2.5 · #' + esc(winner.rank) + ' · ' + winner.points.toFixed(1) + ' points · ' + cite('winners') + '</p>' : '') +
        (invite ? '<p>Phase 3 invitation · Mission ' + esc(invite.missions.join(' + ')) + ' · ' + cite('vendors') + '</p>' : '') +
        reports(slug) + '<p>Listed quantities and invitations do not establish acceptance. Earlier profile text is historical.</p></section>';
    };
  }
  window.forgeDossierReview = fetch('/private/data/ddg-review.json', {cache:'no-store'})
    .then(response => {
      if (!response.ok) throw Error('Review unavailable');
      return response.json();
    }).then(data => {
      if (data.schema_version !== 1 || !data.reviewed_on) throw Error('Unknown review');
      return render(data);
    }).catch(() => {
      panel.textContent = 'Program review unavailable. Older results and RFS material retain their original dates.';
      document.querySelectorAll('[id^="review-g"]').forEach(el => { el.textContent = 'Review unavailable. Reload to retry.'; });
      return () => '';
    });
})();
