import 'dotenv/config';
import express from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const { MONGO_URI, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, PORT = 3000 } = process.env;
if (!MONGO_URI || !JWT_SECRET) throw new Error('Missing: MONGO_URI=' + !MONGO_URI + ' JWT_SECRET=' + !JWT_SECRET);
const { Schema, model, isValidObjectId } = mongoose;

const User = model('User', new Schema({
  name: String, email: { type: String, unique: true }, password: String,
  admin: { type: Boolean, default: false }
}));
const Product = model('Product', new Schema({
  name: { type: String, required: true },
  category: { type: String, required: true },
  price: { type: Number, required: true, min: 0 },
  stock: { type: Number, required: true, min: 0 },
  emoji: { type: String, default: '📦' }
}));
const Order = model('Order', new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User' },
  items: [{ product: Schema.Types.ObjectId, name: String, price: Number, qty: Number }],
  total: Number, address: String, phone: String,
  status: { type: String, default: 'Placed (cash on delivery)' }
}, { timestamps: true }));

const app = express();
app.use(express.json({ limit: '20kb' }));
app.use(express.static('public'));

const fail = (res, code, error) => res.status(code).json({ error });
const session = u => ({
  token: jwt.sign({ id: u.id, admin: u.admin }, JWT_SECRET, { expiresIn: '7d' }),
  user: { name: u.name, admin: u.admin }
});
function auth(req, res, next) {
  try {
    req.user = jwt.verify((req.headers.authorization || '').slice(7), JWT_SECRET);
    next();
  } catch { fail(res, 401, 'Please log in again.'); }
}
const admin = (req, res, next) => req.user.admin ? next() : fail(res, 403, 'Admins only.');

app.post('/api/register', async (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name || !/^\S+@\S+\.\S+$/.test(email) || String(password || '').length < 8)
    return fail(res, 400, 'Enter a name, a valid email and a password of 8+ characters.');
  const mail = String(email).toLowerCase();
  if (await User.exists({ email: mail })) return fail(res, 409, 'That email is already registered.');
  const user = await User.create({ name: String(name), email: mail, password: await bcrypt.hash(String(password), 10) });
  res.status(201).json(session(user));
});

app.post('/api/login', async (req, res) => {
  const { email, password } = req.body || {};
  const user = await User.findOne({ email: String(email || '').toLowerCase() });
  if (!user || !(await bcrypt.compare(String(password || ''), user.password)))
    return fail(res, 401, 'Wrong email or password.');
  res.json(session(user));
});

app.get('/api/products', async (req, res) => {
  const q = String(req.query.q || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  res.json(await Product.find({ $or: [{ name: new RegExp(q, 'i') }, { category: new RegExp(q, 'i') }] }));
});
app.post('/api/products', auth, admin, async (req, res) => {
  const { name, category, price, stock, emoji } = req.body || {};
  res.status(201).json(await Product.create({ name, category, price, stock, emoji: emoji || undefined }));
});
app.delete('/api/products/:id', auth, admin, async (req, res) => {
  if (isValidObjectId(req.params.id)) await Product.findByIdAndDelete(req.params.id);
  res.json({ ok: true });
});

app.post('/api/orders', auth, async (req, res) => {
  const { items, address, phone } = req.body || {};
  const valid = Array.isArray(items) && items.length && items.every(i =>
    i && isValidObjectId(i.id) && Number.isInteger(i.qty) && i.qty > 0);
  if (!valid || !address || !phone) return fail(res, 400, 'Add items, an address and a phone number.');

  const taken = [];
  const restore = () => Promise.all(taken.map(t =>
    Product.updateOne({ _id: t.product }, { $inc: { stock: t.qty } })));
  try {
    for (const { id, qty } of items) {
      // Atomic: stock only drops if enough is left
      const p = await Product.findOneAndUpdate({ _id: id, stock: { $gte: qty } }, { $inc: { stock: -qty } });
      if (!p) { await restore(); return fail(res, 409, 'An item is out of stock. Lower the quantity.'); }
      taken.push({ product: p._id, name: p.name, price: p.price, qty });
    }
    const total = taken.reduce((s, t) => s + t.price * t.qty, 0); // server decides the price
    res.status(201).json(await Order.create({
      user: req.user.id, items: taken, total, address: String(address), phone: String(phone)
    }));
  } catch (e) { await restore(); throw e; }
});
app.get('/api/orders', auth, async (req, res) =>
  res.json(await Order.find({ user: req.user.id }).sort('-createdAt')));

app.get('/api/admin/orders', auth, admin, async (req, res) =>
  res.json(await Order.find().populate('user', 'name email').sort('-createdAt')));

app.use((err, req, res, next) => {
  console.error(err);
  fail(res, err.name === 'ValidationError' ? 400 : 500, 'Request failed. Check your input and try again.');
});

await mongoose.connect(MONGO_URI).catch(e => { console.log('DB ERROR:', e.name, e.message); process.exit(1); });
if (!(await Product.countDocuments())) {
  await Product.insertMany([
    ['Cotton panjabi', 'Clothing', 1450, 20, '👘'], ['Jamdani saree', 'Clothing', 4200, 8, '🥻'],
    ['Leather sandals', 'Footwear', 990, 25, '🩴'], ['Wireless earbuds', 'Electronics', 1800, 15, '🎧'],
    ['Clay tea set', 'Home', 750, 12, '🫖'], ['Jute tote bag', 'Accessories', 350, 40, '👜'],
    ['Mango pickle', 'Food', 280, 50, '🥭'], ['Notebook pack', 'Stationery', 220, 60, '📓']
  ].map(([name, category, price, stock, emoji]) => ({ name, category, price, stock, emoji })));
}
if (ADMIN_EMAIL && ADMIN_PASSWORD) {
  await User.updateOne({ email: ADMIN_EMAIL.toLowerCase() },
    { name: 'Admin', admin: true, password: await bcrypt.hash(ADMIN_PASSWORD, 10) }, { upsert: true });
}
app.listen(PORT, () => console.log(`Store running at http://localhost:${PORT}`));
