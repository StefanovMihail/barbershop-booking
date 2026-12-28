# Barbershop booking

Static page (`docs/`, served by GitHub Pages) with Supabase as the backend.

- Schema and booking rules: `supabase/migrations/0001_booking.sql`
- Live API tests: `test/live.mjs` (see the header for what it needs)

Make someone an owner (Supabase SQL editor), after they have signed up:

    insert into public.owners select id from auth.users where email = 'owner@example.com';
