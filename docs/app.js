// The publishable key is meant to be public; the database rules protect the data.
const db = supabase.createClient(
  'https://dxjxrsxyyinpdfgobeha.supabase.co',
  'sb_publishable_V1HXgtSWlUjoTyd27kOw_Q_Z3ytJ4Mp'
);

const TZ = 'Europe/Sofia';
const $ = (id) => document.getElementById(id);
const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const dateTimeFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }); // YYYY-MM-DD

let user = null;
let isOwner = false;

function say(text, isError = false) {
  const el = $('message');
  el.textContent = text;
  el.className = isError ? 'error' : 'ok';
  el.hidden = !text;
}

async function loadSlots() {
  const day = $('day').value;
  const box = $('slots');
  box.replaceChildren(); // never leave another day's times clickable
  if (!day) return;
  const { data, error } = await db.rpc('get_free_slots', { p_day: day });
  if (day !== $('day').value) return; // the customer has picked another day since
  if (error) return say(error.message, true);
  if (!data.length) {
    box.textContent = 'No free times on this day.';
    return;
  }
  box.replaceChildren(...data.map((slot) => {
    const button = document.createElement('button');
    button.className = 'slot';
    button.textContent = timeFmt.format(new Date(slot));
    button.onclick = () => book(slot, button);
    return button;
  }));
}

async function book(slot, button) {
  if (!confirm(`Book ${dateTimeFmt.format(new Date(slot))}?`)) return;
  button.disabled = true;
  const { error } = await db.rpc('book_slot', { p_slot: slot });
  if (error) say(error.message, true);
  else say(`Booked: ${dateTimeFmt.format(new Date(slot))}`);
  await Promise.all([loadSlots(), loadBookings()]);
}

async function loadBookings() {
  // No user filter here on purpose: row level security decides what comes back.
  const { data, error } = await db.from('bookings')
    .select('slot_start, customer_name, customer_phone')
    .gte('slot_start', new Date().toISOString())
    .order('slot_start');
  if (error) return say(error.message, true);
  const items = data.map((b) => {
    const li = document.createElement('li');
    const when = dateTimeFmt.format(new Date(b.slot_start));
    li.textContent = isOwner ? `${when} · ${b.customer_name} · ${b.customer_phone}` : when;
    return li;
  });
  if (!items.length) {
    const li = document.createElement('li');
    li.textContent = 'No upcoming bookings.';
    items.push(li);
  }
  $('bookings').replaceChildren(...items);
}

async function render(session) {
  user = session?.user ?? null;
  $('auth').hidden = !!user;
  $('app').hidden = !user;
  if (!user) {
    $('bookings').replaceChildren();
    $('slots').replaceChildren();
    return;
  }
  const { data } = await db.from('owners').select('user_id').eq('user_id', user.id);
  isOwner = !!data?.length;
  $('who').textContent = (user.user_metadata?.name || user.email) + (isOwner ? ' (owner)' : '');
  $('list-title').textContent = isOwner ? 'All upcoming bookings' : 'Your bookings';
  await Promise.all([loadSlots(), loadBookings()]);
}

$('signup').onsubmit = async (event) => {
  event.preventDefault();
  const f = new FormData(event.target);
  say('');
  const { data, error } = await db.auth.signUp({
    email: f.get('email'),
    password: f.get('password'),
    options: {
      data: { name: f.get('name').trim(), phone: f.get('phone').trim() },
      emailRedirectTo: location.origin + location.pathname,
    },
  });
  if (error) return say(error.message, true);
  event.target.reset();
  if (!data.session) say('Check your email to confirm your account, then log in.');
};

$('login').onsubmit = async (event) => {
  event.preventDefault();
  const f = new FormData(event.target);
  say('');
  const { error } = await db.auth.signInWithPassword({ email: f.get('email'), password: f.get('password') });
  if (error) return say(error.message, true);
  event.target.reset();
};

$('logout').onclick = () => { say(''); db.auth.signOut(); };
$('day').onchange = loadSlots;

const today = new Date();
$('day').min = $('day').value = dayFmt.format(today);
$('day').max = dayFmt.format(new Date(today.getTime() + 30 * 86400000));

// Also fires on token refresh; only redraw when the signed-in user changes.
let shownFor;
db.auth.onAuthStateChange((_event, session) => {
  const id = session?.user.id ?? null;
  if (id === shownFor) return;
  shownFor = id;
  setTimeout(() => render(session), 0); // Supabase calls are unsafe inside this callback
});
