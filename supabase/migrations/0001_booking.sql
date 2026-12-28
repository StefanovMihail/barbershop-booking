-- Barbershop booking. Every rule is enforced here; the browser is never trusted.
-- Opening hours: Monday-Saturday, 09:00-18:00 Europe/Sofia, 30-minute slots,
-- bookable up to 30 days ahead, at most 3 upcoming bookings per customer.

create table public.owners (
  user_id uuid primary key references auth.users (id) on delete cascade
);

create table public.bookings (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references auth.users (id) on delete cascade,
  customer_name  text not null,
  customer_phone text not null,
  slot_start     timestamptz not null,
  created_at     timestamptz not null default now(),
  -- The guarantee that two people can never hold the same slot.
  constraint bookings_slot_unique unique (slot_start)
);
create index bookings_user_id_idx on public.bookings (user_id);

alter table public.owners enable row level security;
alter table public.bookings enable row level security;

-- Clients may only read. All writes go through book_slot().
revoke all on public.owners, public.bookings from anon, authenticated;
grant select on public.owners, public.bookings to authenticated;

create policy "see own owner row" on public.owners
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "customers see own, owner sees all" on public.bookings
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (select 1 from public.owners o where o.user_id = (select auth.uid()))
  );

-- All slots the shop offers on a given local date.
create function public.shop_slots(p_day date)
returns setof timestamptz
language sql stable
set search_path = ''
as $$
  select (p_day + time '09:00' + make_interval(mins => 30 * n)) at time zone 'Europe/Sofia'
  from generate_series(0, 17) as n
  where extract(isodow from p_day) between 1 and 6
    and p_day <= (now() at time zone 'Europe/Sofia')::date + 30
$$;

-- Free slots only: reveals times, never who booked them.
create function public.get_free_slots(p_day date)
returns setof timestamptz
language sql stable security definer
set search_path = ''
as $$
  select s
  from public.shop_slots(p_day) as s
  where s > now()
    and not exists (select 1 from public.bookings b where b.slot_start = s)
  order by s
$$;

create function public.book_slot(p_slot timestamptz)
returns public.bookings
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_name  text;
  v_phone text;
  v_row   public.bookings;
begin
  if v_uid is null then
    raise exception 'Please log in first.';
  end if;

  select btrim(u.raw_user_meta_data ->> 'name'), btrim(u.raw_user_meta_data ->> 'phone')
    into v_name, v_phone
  from auth.users u where u.id = v_uid;

  if coalesce(char_length(v_name), 0) not between 1 and 60
     or coalesce(char_length(v_phone), 0) not between 5 and 20 then
    raise exception 'Your account is missing a name or phone number.';
  end if;

  if p_slot is null or p_slot <= now() then
    raise exception 'That time has already passed.';
  end if;

  if not exists (
    select 1 from public.shop_slots((p_slot at time zone 'Europe/Sofia')::date) as s
    where s = p_slot
  ) then
    raise exception 'The shop does not offer that time.';
  end if;

  -- Serialise one customer's requests so the limit cannot be raced.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));
  if (select count(*) from public.bookings b
      where b.user_id = v_uid and b.slot_start > now()) >= 3 then
    raise exception 'You already have 3 upcoming bookings.';
  end if;

  begin
    insert into public.bookings (user_id, customer_name, customer_phone, slot_start)
    values (v_uid, v_name, v_phone, p_slot)
    returning * into v_row;
  exception when unique_violation then
    raise exception 'Sorry, someone just took that slot.';
  end;

  return v_row;
end
$$;

revoke execute on function public.shop_slots(date) from public, anon, authenticated;
revoke execute on function public.get_free_slots(date) from public, anon;
revoke execute on function public.book_slot(timestamptz) from public, anon;
grant execute on function public.get_free_slots(date) to authenticated;
grant execute on function public.book_slot(timestamptz) to authenticated;
