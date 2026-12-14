const $ = id => document.getElementById(id);
const dialog = document.querySelector('dialog');
const bag = new Map();
const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 0
});
const money = cents => dollars.format(cents / 100);
const size = item => `${item.short_in} × ${item.long_in} in`;
const escapeHtml = value => String(value).replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
let stripe = false;
let busy = false;
let category = 'All prints';
let variants = [];

async function api(path, options) {
  const response = await fetch('/api/' + path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

async function load() {
  try {
    const data = await api('products');
    variants = data.variants;
    stripe = data.mode === 'stripe-test';
    $('mode').textContent = stripe ? 'Stripe test mode' : 'Class demo · No charges';
    $('orders').hidden = !data.showReports;
    const filters = ['All prints', ...new Set(variants.map(row => row.category).sort())];
    $('filters').replaceChildren(...filters.map(label => {
      const button = document.createElement('button');
      button.textContent = label;
      button.addEventListener('click', () => { category = label; renderPrints(); });
      return button;
    }));
    renderPrints();
  } catch {
    $('prints').textContent = 'Could not load the catalog. Check the database and refresh.';
  }
}

function renderPrints() {
  for (const button of $('filters').children) {
    button.setAttribute('aria-pressed', button.textContent === category);
  }
  const products = Map.groupBy(variants, row => row.product_code);
  const gallery = ['golden-hour', 'james', 'after-dark', 'crossing', 'autumn', 'city'];
  const codes = [...new Set([...gallery, ...products.keys()])];
  $('prints').replaceChildren();
  for (const code of codes) {
    const choices = products.get(code);
    if (!choices || (category !== 'All prints' && choices[0].category !== category)) continue;
    const title = escapeHtml(choices[0].title);
    const card = document.createElement('article');
    const art = gallery.includes(code) ? code : 'golden-hour';
    card.innerHTML = `
      <svg viewBox="0 0 750 500" role="img" aria-label="${title}, sample illustration" class="art">
        <use href="/prints.svg#${art}"></use>
      </svg>
      <div class="details row"><h3>${title}</h3><span class="price"></span></div>
      <div class="avail"></div>
      <div class="controls">
        <select aria-label="Print size for ${title}"></select>
        <button>Add to bag</button>
      </div>`;
    const select = card.querySelector('select');
    const add = card.querySelector('button');
    choices.forEach(item => select.add(new Option(size(item), item.sku)));
    select.selectedIndex = Math.max(0, choices.findIndex(item => item.stock > 0));
    function update() {
      const item = choices[select.selectedIndex];
      const available = item.stock - (bag.get(item.sku)?.quantity || 0);
      card.querySelector('.price').textContent = money(item.price_cents);
      card.querySelector('.avail').textContent =
        item.category + '  ·  ' + (item.stock ? item.stock + ' in stock' : 'Out of stock');
      add.disabled = available <= 0 || bag.get(item.sku)?.quantity >= 10;
      add.textContent = !item.stock ? 'Sold out' : add.disabled ? 'Bag limit reached' : 'Add to bag';
    }
    select.onchange = update;
    add.onclick = () => {
      const item = choices[select.selectedIndex];
      bag.set(item.sku, { ...item, quantity: (bag.get(item.sku)?.quantity || 0) + 1 });
      showBag();
    };
    card.refresh = update;
    update();
    $('prints').append(card);
  }
  if (!$('prints').childElementCount) $('prints').textContent = 'No prints available.';
}

function show(title, content) {
  $('dialog-title').textContent = title;
  $('panel').innerHTML = content;
  $('error').textContent = '';
  if (!dialog.open) dialog.showModal();
}

function showBag() {
  const lines = [...bag.values()];
  $('count').textContent = lines.reduce((sum, item) => sum + item.quantity, 0);
  for (const card of $('prints').children) card.refresh();
  if (!lines.length) {
    return show('Your bag', '<p>Your bag is empty.</p><button class="wide" data-action="close">Browse prints</button>');
  }
  const total = lines.reduce((sum, item) => sum + item.quantity * item.price_cents, 0);
  const html = lines.map(item => `
    <div class="line" data-sku="${escapeHtml(item.sku)}">
      <div class="row">
        <div><strong>${escapeHtml(item.title)}</strong><small>${size(item)} · ${money(item.price_cents)} each</small></div>
        <strong>${money(item.quantity * item.price_cents)}</strong>
      </div>
      <div class="row">
        <div class="stepper">
          <button class="secondary" data-action="less" aria-label="Decrease quantity">−</button>
          ${item.quantity}
          <button class="secondary" data-action="more" aria-label="Increase quantity"
            ${item.quantity >= Math.min(10, item.stock) ? 'disabled' : ''}>+</button>
        </div>
        <button class="text-button" data-action="remove">Remove</button>
      </div>
    </div>`).join('');
  const previous = $('panel').querySelector('form');
  show('Your bag', html + `
    <div class="row total">Total <strong>${money(total)}</strong></div>
    <form>
      <label>Name<input name="name" required maxlength="100" value="Demo Customer"></label>
      <label>Email<input name="email" type="email" required maxlength="254" value="demo@example.com"></label>
      <small>Use fictional details. No shipping, tax or real charges.</small>
      <button>${stripe ? 'Continue to Stripe test checkout' : 'Place demo order'}</button>
    </form>
    <button class="wide secondary" data-action="close">Continue shopping</button>`);
  const form = $('panel').querySelector('form');
  if (previous) {
    for (const key of ['name', 'email']) form.elements[key].value = previous.elements[key].value;
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    $('error').textContent = '';
    form.querySelector('button').disabled = true;
    try {
      const receipt = await api('orders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...Object.fromEntries(new FormData(form)),
          items: lines.map(({ sku, quantity }) => ({ sku, quantity })),
          expectedCents: total
        })
      });
      if (receipt.checkout_url) return location.assign(receipt.checkout_url);
      bag.clear();
      $('count').textContent = 0;
      show('Order saved', `
        <p>Demo order <strong>DD-${receipt.order_id}</strong> · ${money(receipt.total_cents)}</p>
        <p>Inventory was updated. No payment was taken.</p>
        ${$('orders').hidden ? '' : '<button class="wide" data-action="orders">View order log</button>'}
        <button class="wide secondary" data-action="close">Back to prints</button>`);
      await load();
    } catch (error) {
      $('error').textContent = error.message;
      form.querySelector('button').disabled = false;
    } finally {
      busy = false;
    }
  };
}

async function showOrders() {
  show('Order log', '<p>Loading recent orders…</p>');
  try {
    const rows = await api('demo/orders');
    if (!dialog.open || $('dialog-title').textContent !== 'Order log') return;
    show('Order log', '<p>Latest 20 demo orders · PostgreSQL</p>' + rows.map(r => `
      <div class="line">
        <div class="row"><strong>DD-${r.order_id}</strong><strong>${money(r.total_cents)}</strong></div>
        <small>${escapeHtml(r.items)}</small>
        <small>${new Date(r.created_at).toLocaleString()}</small>
      </div>`).join(''));
  } catch (error) {
    $('error').textContent = error.message;
  }
}

$('bag').onclick = showBag;
$('orders').onclick = showOrders;
dialog.oncancel = event => { if (busy) event.preventDefault(); };
dialog.onclick = event => {
  const action = event.target.dataset.action;
  if (!action || busy) return;
  if (action === 'close') return dialog.close();
  if (action === 'orders') return showOrders();
  const item = bag.get(event.target.closest('.line').dataset.sku);
  item.quantity += action === 'more' ? 1 : -1;
  if (action === 'remove' || item.quantity <= 0) bag.delete(item.sku);
  showBag();
};

const returned = new URLSearchParams(location.search).get('checkout');
if (returned === 'returned' || returned === 'cancelled') {
  $('notice').hidden = false;
  $('notice').textContent = returned === 'returned'
    ? 'Back from Stripe. The test payment status is verified separately by the server.'
    : 'Checkout cancelled. Reserved stock returns when the test session expires.';
  history.replaceState(null, '', '/');
}
await load();
