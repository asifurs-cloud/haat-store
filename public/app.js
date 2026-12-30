const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const money = n => '৳' + n.toLocaleString('en-IN');
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
let cart = load('cart', []), auth = load('auth', null), products = [];
const motion = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1;

async function api(path, method = 'GET', body) {
  const res = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth?.token}` },
    body: body && JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}
function toast(msg) {
  $('#toast').textContent = msg;
  gsap.killTweensOf('#toast');
  gsap.fromTo('#toast', { opacity: 1, y: 30 * motion }, { y: 0, duration: .3 });
  gsap.to('#toast', { opacity: 0, delay: 2.5 });
}
function save() {
  localStorage.setItem('cart', JSON.stringify(cart));
  localStorage.setItem('auth', JSON.stringify(auth));
  $('#count').textContent = cart.reduce((s, i) => s + i.qty, 0);
  $('#accountBtn').textContent = auth ? 'Log out' : 'Log in';
  $('#ordersBtn').hidden = !auth;
  $('#ordersBtn').textContent = auth?.user.admin ? 'All orders' : 'My orders';
  $('#adminForm').hidden = !auth?.user.admin;
}
function open(html) {
  $('#panel').innerHTML = html;
  $('#drawer').inert = false;
  gsap.to('#drawer', { x: 0, xPercent: 0, duration: .4 * motion, ease: 'power3.out' });
}
function close() {
  $('#drawer').inert = true;
  gsap.to('#drawer', { xPercent: 110, duration: .3 * motion });
}
async function show(animate) {
  products = await api('/products?q=' + encodeURIComponent($('#search').value));
  $('#grid').innerHTML = products.map(p => `
    <article class="card">
      <div class="pic">${esc(p.emoji)}</div>
      <h3>${esc(p.name)}</h3>
      <small>${esc(p.category)}, ${p.stock} left</small>
      <strong>${money(p.price)}</strong>
      <button data-add="${p._id}" ${p.stock ? '' : 'disabled'}>${p.stock ? 'Add to cart' : 'Sold out'}</button>
      ${auth?.user.admin ? `<button data-del="${p._id}">Delete</button>` : ''}
    </article>`).join('') || '<p>No products match. Try another word.</p>';
  if (animate && motion) gsap.from('.card', { y: 30, opacity: 0, stagger: .05 });
}
function showCart() {
  const total = cart.reduce((s, i) => s + i.price * i.qty, 0);
  open(`<h2>Your cart</h2>` + (cart.length ? cart.map(i => `
    <div class="row"><span>${esc(i.name)}<br>${money(i.price)}</span>
    <span><button data-qty="${i.id}" data-d="-1" aria-label="Remove one">−</button> ${i.qty}
    <button data-qty="${i.id}" data-d="1" aria-label="Add one">+</button></span></div>`).join('') +
    `<h3>Total: ${money(total)}</h3>
    <form id="checkout"><input name="phone" type="tel" placeholder="Phone number" required>
    <textarea name="address" placeholder="Delivery address" required></textarea>
    <button>Place order</button></form>` : '<p>Your cart is empty. Add something from the store.</p>'));
}
const showAuth = (register) => open(`<h2>${register ? 'Create account' : 'Log in'}</h2>
  <form id="authForm" data-mode="${register ? 'register' : 'login'}">
  ${register ? '<input name="name" placeholder="Name" required>' : ''}
  <input name="email" type="email" placeholder="Email" required>
  <input name="password" type="password" placeholder="Password" minlength="8" required>
  <button>${register ? 'Create account' : 'Log in'}</button></form>
  <button data-switch="${register ? '' : '1'}">${register ? 'I have an account' : 'Create an account'}</button>`);

document.addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  const { add, del, qty, d } = b.dataset;
  try {
    if (add) {
      const p = products.find(p => p._id === add);
      const item = cart.find(i => i.id === add);
      if ((item?.qty || 0) >= p.stock) return toast('No more in stock');
      item ? item.qty++ : cart.push({ id: add, name: p.name, price: p.price, qty: 1 });
      save(); toast('Added to cart');
      gsap.fromTo('#cartBtn', { scale: 1 + .2 * motion }, { scale: 1 });
    } else if (qty) {
      const item = cart.find(i => i.id === qty);
      item.qty += Number(d);
      cart = cart.filter(i => i.qty > 0);
      save(); showCart();
    } else if (del && confirm('Delete this product?')) {
      await api('/products/' + del, 'DELETE'); await show();
    } else if ('switch' in b.dataset) showAuth(b.dataset.switch);
    else if (b.id === 'cartBtn') showCart();
    else if (b.id === 'close') close();
    else if (b.id === 'accountBtn') {
      if (!auth) return showAuth();
      auth = null; save(); close(); await show();
    } else if (b.id === 'ordersBtn') {
      const isAdmin = auth.user.admin;
      const orders = await api(isAdmin ? '/admin/orders' : '/orders');
      open(`<h2>${isAdmin ? 'All orders' : 'My orders'}</h2>` + (orders.map(o => `<div class="row">
        <span>${o.items.map(i => `${i.qty} × ${esc(i.name)}`).join(', ')}<br>
        ${isAdmin ? `${esc(o.user?.name || '')}, ${esc(o.phone)}<br>${esc(o.address)}<br>` : ''}
        <small>${new Date(o.createdAt).toLocaleString()}</small></span>
        <strong>${money(o.total)}</strong></div>`).join('') || '<p>No orders yet.</p>'));
    }
  } catch (err) { toast(err.message); }
});

document.addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target, data = Object.fromEntries(new FormData(form));
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    if (form.id === 'authForm') {
      auth = await api('/' + form.dataset.mode, 'POST', data);
      save(); close(); await show();
    } else if (form.id === 'checkout') {
      if (!auth) { showAuth(); return toast('Log in to place your order'); }
      await api('/orders', 'POST', { ...data, items: cart });
      cart = []; save(); close(); toast('Order placed'); await show();
    } else {
      await api('/products', 'POST', data);
      form.reset(); toast('Product added'); await show();
    }
  } catch (err) { toast(err.message); }
  finally { button.disabled = false; }
});

let timer;
$('#search').addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(() => show().catch(e => toast(e.message)), 250);
});
gsap.set('#drawer', { x: 0, xPercent: 110 });
if (motion) gsap.from('h1', { y: 40, opacity: 0, duration: .8 });
save();
show(true).catch(e => toast(e.message));
