// End-to-end checks against the live Supabase API.
// Needs three existing accounts: alice, bob (customers) and boss (in public.owners).
// Run: TEST_PASSWORD=... node test/live.mjs   (then delete the accounts)
import assert from 'node:assert/strict';

const URL_ = 'https://dxjxrsxyyinpdfgobeha.supabase.co';
const KEY = 'sb_publishable_V1HXgtSWlUjoTyd27kOw_Q_Z3ytJ4Mp';
const password = process.env.TEST_PASSWORD;

async function call(path, { token, body, method = body ? 'POST' : 'GET' } = {}) {
  const res = await fetch(URL_ + path, {
    method,
    headers: { apikey: KEY, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

const login = async (name) => {
  const r = await call('/auth/v1/token?grant_type=password', { body: { email: `${name}@test.invalid`, password } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.access_token;
};
const free = (token, p_day) => call('/rest/v1/rpc/get_free_slots', { token, body: { p_day } });
const book = (token, p_slot) => call('/rest/v1/rpc/book_slot', { token, body: { p_slot } });
const list = (token) => call('/rest/v1/bookings?select=*&order=slot_start', { token });
const ok = (name) => console.log('PASS', name);

const [alice, bob, boss] = await Promise.all(['alice', 'bob', 'boss'].map(login));

// First open day after today.
let day, slots = [];
for (let i = 1; slots.length < 18 && i < 10; i++) {
  day = new Date(Date.now() + i * 86400000).toISOString().slice(0, 10);
  slots = (await free(alice, day)).data;
}
assert.equal(slots.length, 18);
ok(`18 free slots on ${day}, first ${slots[0]}`);

const race = await Promise.all([alice, bob].map((t) => book(t, slots[0])));
assert.deepEqual(race.map((r) => r.status).sort(), [200, 400], JSON.stringify(race));
ok(`simultaneous booking: one wins, other gets "${race.find((r) => r.status === 400).data.message}"`);

// Repeat the race on more slots, many requests each.
for (const slot of slots.slice(1, 3)) {
  const results = await Promise.all([alice, bob, alice, bob, alice, bob].map((t) => book(t, slot)));
  assert.equal(results.filter((r) => r.status === 200).length, 1, JSON.stringify(results));
}
ok('6 concurrent requests per slot give exactly one booking');
assert.equal((await free(bob, day)).data.length, 15);
ok('taken slots disappear from the free list');

const [a, b, all] = await Promise.all([alice, bob, boss].map(list));
assert.equal(a.data.length + b.data.length, 3);
assert.equal(new Set(a.data.map((r) => r.user_id)).size <= 1, true);
assert.equal(new Set(b.data.map((r) => r.user_id)).size <= 1, true);
assert.equal(all.data.length, 3);
ok(`customers see only their own (${a.data.length} + ${b.data.length}), owner sees all 3`);

// Per-customer limit, under concurrency.
await Promise.all(slots.slice(3, 11).map((s) => book(alice, s)));
assert.equal((await list(alice)).data.length, 3);
ok('limit of 3 upcoming bookings holds under concurrency');

const freeNow = (await free(bob, day)).data[0];
for (const [label, slot] of [
  ['past time', '2020-01-06T09:00:00+02:00'],
  ['outside hours', `${day}T03:00:00Z`],
  ['off the half-hour', freeNow.replace(':00+', ':07+').replace(':00Z', ':07Z')],
  ['too far ahead', new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10) + 'T10:00:00Z'],
]) {
  const r = await book(bob, slot);
  assert.equal(r.status, 400, `${label}: ${JSON.stringify(r)}`);
  ok(`rejected ${label}: ${r.data.message}`);
}

const direct = await call('/rest/v1/bookings', { token: bob, body: { user_id: '00000000-0000-0000-0000-000000000000', customer_name: 'x', customer_phone: '12345', slot_start: freeNow } });
assert.equal(direct.status, 403);
for (const method of ['PATCH', 'DELETE']) {
  const r = await call('/rest/v1/bookings?id=gt.0', { token: bob, method, body: method === 'PATCH' ? { customer_name: 'x' } : undefined });
  assert.equal(r.status, 403);
}
ok('direct insert, update and delete are blocked');
const self = await call('/rest/v1/owners', { token: bob, body: { user_id: '00000000-0000-0000-0000-000000000000' } });
assert.equal(self.status, 403);
ok('a customer cannot make anyone an owner');

for (const r of [await list(), await free(undefined, day), await book(undefined, freeNow)]) {
  assert.ok([401, 403].includes(r.status), JSON.stringify(r));
}
ok('logged-out visitors get nothing');
console.log('ALL PASSED');
