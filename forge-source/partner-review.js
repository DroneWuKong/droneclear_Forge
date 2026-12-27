// Both portal entry points use the same template and review controls. Each
// supplies its own authenticated API client. All submitted text stays inert.
function supplierOfferTemplate(workspace, {PRODUCTS:products, OFFERS:offers}) {
  if (!workspace) return [];
  const ids = new Set(offers.map(o => o.offerId));
  let next = 1;
  while (ids.has('offer-' + next)) next++;
  const available = products.filter(p => p.manufacturerId === workspace && p.customerVisible && p.isCurrent);
  const product = available.length === 1 ? available[0] : null;
  const now = Date.now();
  return [{
    offerId: 'offer-' + next, supplierId: workspace, productManufacturerId: workspace,
    productId: product?.productId || 'motor-1', productRevision: product?.revision || 'r1',
    currency: 'USD', unitPriceMinor: 1299, availableQuantity: 100, leadTimeDays: 4,
    validAtMs: now, validUntilMs: now + 2592000000, evidenceRefs: ['erp:offer-1'], sponsored: false,
  }];
}

function createPartnerReviewQueue({state, call, show, button, node, loadCatalog}) {
  const target = document.getElementById('review-queue');
  const refresh = document.getElementById('review-refresh');
  const encode = encodeURIComponent;
  let generation = 0;

  function offerTerms(offer) {
    const money = new Intl.NumberFormat(undefined, {style:'currency', currency:offer.currency, currencyDisplay:'code'});
    const price = money.format(offer.unitPriceMinor / 10 ** money.resolvedOptions().maximumFractionDigits);
    const date = ms => new Date(ms).toLocaleString();
    return [
      offer.productManufacturerId + ' / ' + offer.productId + ' · ' + offer.productRevision,
      price + ' per unit · ' + offer.availableQuantity + ' available · ' + offer.leadTimeDays + ' days lead time',
      date(offer.validAtMs) + ' – ' + date(offer.validUntilMs) + (offer.sponsored ? ' · Sponsored' : ' · Standard'),
    ];
  }

  function confirmPublication(item, terms) {
    const dialog = node('dialog', 'publication-dialog');
    dialog.setAttribute('aria-labelledby', 'publication-title');
    const title = node('h2', '', item.offer ? 'Publish this offer?' : 'Publish this product?');
    title.id = 'publication-title';
    const actions = node('div', 'actions');
    const cancel = button('Cancel', () => dialog.close());
    cancel.autofocus = true;
    actions.append(cancel, button('Confirm publication', () => dialog.close('publish'), ''));
    dialog.append(title, node('strong', '', item.organizationName),
      ...terms.map(text => node('p', '', text)), node('p', 'meta', 'Customers can see approved listings during their availability window.'), actions);
    document.body.append(dialog);
    return new Promise(resolve => {
      dialog.addEventListener('close', () => {
        dialog.remove();
        resolve(dialog.returnValue === 'publish');
      }, {once:true});
      dialog.showModal();
    });
  }

  function reviewCard(item) {
    const offer = item.offer;
    const base = '/organizations/' + encode(item.organizationId);
    const path = offer ? '/offers/' + encode(item.offerId)
      : '/products/' + encode(item.productId) + '/' + encode(item.revision);
    const terms = offer ? [item.offerId, ...offerTerms(offer)] : [item.product.name, item.productId + ' · ' + item.revision];
    const card = node('article', 'card');
    card.append(node('span', 'eyebrow', offer ? 'Supplier offer' : 'Product'),
      node('h3', '', terms[0]), node('strong', '', item.organizationName));
    for (const line of terms.slice(1)) card.append(node('div', 'meta', line));
    const actions = node('div', 'actions');
    if (offer) {
      const details = node('details', 'offer-evidence');
      details.append(node('summary', '', 'Inspect offer and evidence'), node('pre', '', JSON.stringify(offer, null, 2)));
      card.append(details);
    } else {
      actions.append(button('Inspect product and BOM', async () => {
        try {
          const readiness = await call(base + path + '/completeness');
          const boms = await call(base + '/boms');
          show('PRODUCT REVIEW', {product:item.product, readiness, boms});
        } catch (error) { show('REVIEW FAILED', error.message, 'error'); }
      }));
    }
    const blocked = offer && (offer.validUntilMs <= Date.now() ? 'This offer has expired. The supplier must update its dates.'
      : !item.productVisible ? 'Publish the linked product revision first, then refresh the queue.' : '');
    if (blocked) card.append(node('p', 'notice', blocked));
    const approve = button(offer ? 'Approve offer' : 'Approve publication', async () => {
      if (!await confirmPublication(item, terms) || !card.isConnected || !state.me?.platformReviewer) return;
      approve.disabled = true;
      try {
        const headers = offer ? {'If-Match':'"' + offer.offerDigest + '"'} : {};
        const receipt = await call(base + path + '/publish', {method:'POST', headers});
        show(offer ? 'OFFER PUBLISHED' : 'PRODUCT PUBLISHED', receipt);
        if (state.org === item.organizationId) await loadCatalog();
        await load();
      } catch (error) {
        show('PUBLICATION BLOCKED', error.value || error.message, 'error');
        card.append(node('p', 'notice error', error.message + ' Refresh the queue before trying again.'));
      }
    });
    approve.disabled = Boolean(blocked);
    actions.append(approve);
    card.append(actions);
    return card;
  }

  async function load() {
    const user = state.me, request = ++generation;
    if (!user?.platformReviewer) { target.replaceChildren(); return; }
    refresh.disabled = true;
    try {
      const result = await call('/partner-reviews');
      if (request !== generation || state.me !== user) return;
      const items = [...(result.products || []), ...(result.offers || [])];
      target.replaceChildren(...items.map(reviewCard));
      if (!items.length) target.append(node('div', 'empty', 'No submitted products or offers await review.'));
    } catch (error) {
      if (request === generation && state.me === user) target.replaceChildren(node('div', 'empty error', error.message));
    } finally {
      if (request === generation) refresh.disabled = false;
    }
  }
  refresh.addEventListener('click', load);
  return load;
}
