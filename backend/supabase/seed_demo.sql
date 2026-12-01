-- DEMO DATA ONLY. Every person, host, venue, event and figure below is INVENTED.
-- For a throwaway or test Supabase project, after migrations 001, 002 and 003. Run it in the SQL editor.
-- Do NOT run it on the project real members use: the invented activity would distort feeds and figures.
--
-- The demo accounts have no email, password or sign-in identity, so nobody can sign in as them.
-- Dates are relative to the day you run it. Running it again replaces the demo data.
-- To remove it all:
--     delete from auth.users where id::text like 'de000000-0000-4000-8000-%';

do $$
begin
  if exists (select 1 from public.events e join public.organisers o on o.id = e.organiser_id
             where o.owner_id::text not like 'de000000-0000-4000-8000-%') then
    raise exception 'This database already has non-demo events. The demo seed is for an empty test project only.';
  end if;
end $$;

delete from auth.users where id::text like 'de000000-0000-4000-8000-%';

-- 40 invented members. The sign-up trigger from 001 creates their profile and preferences.
insert into auth.users (id, raw_user_meta_data)
select ('de000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
       jsonb_build_object('display_name', 'Demo Member ' || lpad(n::text, 2, '0'))
from generate_series(1, 40) n;

-- Members 37 to 40 own the four invented hosts (the same ones as web_app/js/data.js).
insert into public.organisers (id, owner_id, handle, name, kind, bio, status, verified_at)
select ('de000000-0000-4000-9000-' || lpad(v.n::text, 12, '0'))::uuid,
       ('de000000-0000-4000-8000-' || lpad((36 + v.n)::text, 12, '0'))::uuid,
       v.handle, v.name, v.kind, v.bio, 'approved', now()
from (values
  (1,'lantern-room','The Lantern Room','organisation','Small-room music nights. Good sound, enough chairs, nobody shouting over the band.'),
  (2,'slow-sunday','Slow Sunday Club','organisation','Long tables and unhurried afternoons. Come alone, leave with a few names.'),
  (3,'green-steps','Green Steps Walkers','organisation','Walks and gentle hikes. We wait for the person at the back.'),
  (4,'clay-and-co','Clay & Co. Studio','individual','Beginner workshops for people who say they are not creative.')
) v(n, handle, name, kind, bio);

create temporary table demo_events (
  n int, title text, hook text, about text, cats text[], moods text[], auds text[], hood text, venue text,
  day_offset int, at_time time, price int, price_type text, capacity int, host int) on commit drop;

insert into demo_events values
 (1,'Golden Hour Jazz & Mixology','Real jazz, real musicians, a real small room. Get there early.','A rooftop evening that starts while the light is still gold.','{Live Music,Food & Drink}','{Sophisticated,Intimate,Vibrant}','{solo,groups}','Westlands','The Lantern Room Rooftop',0,'18:00',4500,'paid',40,1),
 (2,'Afrobeats & Dim Lights','Small crowd, real Afrobeat. A Friday you will remember.','Low light, a good floor and a DJ who reads the room.','{Nightlife,Live Music}','{Lively,Energetic,Vibrant}','{groups}','Kilimani','Studio 14',1,'21:00',1500,'paid',120,1),
 (3,'Morning Walk in Karura','Trees, birds, no agenda. Reset your head.','An easy forest loop at a talking pace.','{Outdoors,Wellness}','{Chill,Relaxed}','{solo,family,beginners,muslim}','Gigiri','Karura Forest gate',1,'07:00',0,'free',30,3),
 (4,'Long Table Sunday Lunch','Long tables, good music, strangers welcome.','One long table in a garden and shared dishes.','{Food & Drink,Networking}','{Cozy,Casual,Relaxed}','{solo,groups,family}','Karen','A garden off Karen Road',3,'12:30',2800,'paid',28,2),
 (5,'Hand-built Pottery for Beginners','No experience needed. Just hands and curiosity.','Make a bowl or a mug by hand, with patient help.','{Workshops,Arts & Culture}','{Cozy,Chill,Eclectic}','{solo,beginners,muslim}','Lavington','Clay & Co. Studio',2,'10:00',2000,'paid',12,4),
 (6,'Rooftop Supper Club','A chef''s table, 12 seats only.','Five courses that change with the market.','{Food & Drink}','{Intimate,Sophisticated}','{groups}','Upper Hill','A private rooftop',5,'18:30',5500,'paid',12,2),
 (7,'Vinyl Listening Night','Records played in full, by people who care about them.','Bring one record or just your ears.','{Live Music,Arts & Culture}','{Intimate,Cozy,Eclectic,Chill}','{solo}','Parklands','A back room on 3rd Parklands',0,'19:30',500,'paid',25,1),
 (8,'Ngong Hills Sunrise Hike','An early start that pays you back by seven.','Meet in the dark and catch the sun over the ridge.','{Outdoors}','{Energetic,Relaxed}','{solo,groups,muslim}','Karen','Meet at Karen shopping centre',4,'05:30',1200,'paid',24,3),
 (9,'Open Mic, No Pressure','Same crew every week, but always room for one more.','Poetry, songs and the occasional short comedy set.','{Arts & Culture,Nightlife}','{Casual,Eclectic,Lively}','{solo,beginners}','Nairobi CBD','A first-floor cafe on Kimathi Street',2,'18:00',0,'donation',60,2),
 (10,'Yoga on the Grass','It is a park session, not a bootcamp. Bring water.','A gentle hour outdoors for any level.','{Wellness,Outdoors}','{Chill,Relaxed}','{solo,beginners,family}','Kileleshwa','Kileleshwa green',6,'08:00',600,'paid',35,3),
 (11,'Makers'' Market & Kids'' Corner','A family thing that does not feel like a chore.','Local makers and a corner where children print tote bags.','{Arts & Culture,Food & Drink,Markets}','{Lively,Casual,Vibrant}','{family,pet,groups,muslim}','Spring Valley','Spring Valley lawn',3,'10:00',0,'free',400,4),
 (12,'Eastlands Mural Walk','See the walls with someone who knows who painted them.','A guided walk past murals and studios, with a chapati stop.','{Arts & Culture,Outdoors}','{Eclectic,Vibrant,Casual}','{solo,beginners}','Buruburu','Meet at the Buruburu stage',9,'15:00',800,'paid',18,3),
 (13,'Low-key Founders'' Coffee','Talk about what you are building without the pitch voice.','A weekday morning table. No slides, no name badges.','{Networking}','{Casual,Relaxed}','{solo}','Westlands','A corner cafe near Sarit',5,'08:30',0,'free',20,2),
 (14,'Quiet Gallery Late','Good lighting, and nobody rushing you out.','The gallery stays open late with a short artist talk.','{Arts & Culture}','{Sophisticated,Chill,Intimate}','{solo,muslim}','Lavington','A Lavington gallery house',8,'17:30',0,'free',50,4),
 -- finished events, so that there is attendance history
 (101,'Rooftop Jazz, Last Month','The same small room, a different set.','An earlier jazz evening.','{Live Music}','{Intimate,Sophisticated}','{solo,groups}','Westlands','The Lantern Room Rooftop',-20,'18:00',4000,'paid',40,1),
 (102,'Forest Loop, Last Month','Same trail, cooler morning.','An earlier forest walk.','{Outdoors}','{Chill,Relaxed}','{solo,beginners}','Gigiri','Karura Forest gate',-16,'07:00',0,'free',30,3),
 (103,'Long Table, Last Month','Another long lunch.','An earlier shared lunch.','{Food & Drink}','{Cozy,Casual}','{solo,groups}','Karen','A garden off Karen Road',-12,'12:30',2500,'paid',28,2);

insert into public.events (id, organiser_id, title, hook, about, starts_at, ends_at, neighbourhood, venue, lat, lng,
                           price_kes, price_type, ticket_url, payment_details, capacity, visibility, status)
select ('de000000-0000-4000-a000-' || lpad(d.n::text, 12, '0'))::uuid,
       ('de000000-0000-4000-9000-' || lpad(d.host::text, 12, '0'))::uuid,
       d.title, d.hook, d.about,
       (((now() at time zone 'Africa/Nairobi')::date + d.day_offset) + d.at_time) at time zone 'Africa/Nairobi',
       ((((now() at time zone 'Africa/Nairobi')::date + d.day_offset) + d.at_time) at time zone 'Africa/Nairobi') + interval '3 hours',
       d.hood, d.venue, h.lat + ((d.n % 13) - 6) * 0.0009, h.lng + ((d.n % 11) - 5) * 0.0009,
       d.price, d.price_type,
       case when d.price_type = 'paid' and d.n % 2 = 0 then 'https://example.com/tickets/demo-' || d.n end,
       case when d.price_type = 'paid' and d.n % 2 = 1 then 'Demo only: the host would explain here how to pay them. Do not send money.' else '' end,
       d.capacity, 'public', 'draft'
from demo_events d join public.discovery_neighbourhoods h on h.name = d.hood;

insert into public.event_categories select ('de000000-0000-4000-a000-' || lpad(n::text, 12, '0'))::uuid, unnest(cats) from demo_events;
insert into public.event_moods      select ('de000000-0000-4000-a000-' || lpad(n::text, 12, '0'))::uuid, unnest(moods) from demo_events;
insert into public.event_audiences  select ('de000000-0000-4000-a000-' || lpad(n::text, 12, '0'))::uuid, unnest(auds) from demo_events;

update public.events set status = 'live' where id::text like 'de000000-0000-4000-a000-%';
-- Publishing puts an event in the review queue. The demo events are treated as already reviewed.
update public.events set review_status = 'approved' where id::text like 'de000000-0000-4000-a000-%';

-- Invented attendance with two overlapping crowds, so every For You section has something to show.
-- (event number, first member, last member, days ago the places were booked)
insert into public.rsvps (user_id, event_id, status, guests, ticket_code, source, created_at, updated_at)
select ('de000000-0000-4000-8000-' || lpad(m::text, 12, '0'))::uuid,
       ('de000000-0000-4000-a000-' || lpad(v.ev::text, 12, '0'))::uuid,
       -- Only free events are checked in and have ticket codes; elsewhere the app records "I'm going".
       case when v.ev > 100 and e.price_type = 'free' then 'attended' else 'going' end, 1,
       case when e.price_type = 'free' then discovery_private.new_ticket_code() end, 'other',
       now() - make_interval(days => v.ago, hours => m % 20),
       now() - make_interval(days => v.ago, hours => m % 20)
from (values
  (101, 1, 12, 25), (102, 10, 22, 20), (103, 5, 16, 15),
  (1, 2, 12, 3), (7, 3, 9, 2), (6, 5, 11, 4),
  (3, 11, 22, 2), (8, 12, 19, 3), (10, 15, 20, 5),
  (2, 23, 34, 1), (11, 20, 36, 4), (9, 2, 8, 1), (5, 24, 27, 6)
) v(ev, first_, last_, ago)
cross join lateral generate_series(v.first_, v.last_) m
join public.events e on e.id = ('de000000-0000-4000-a000-' || lpad(v.ev::text, 12, '0'))::uuid;

update public.rsvps set checked_in_at = created_at where status = 'attended';

insert into public.saved_events (user_id, event_id, created_at)
select ('de000000-0000-4000-8000-' || lpad(m::text, 12, '0'))::uuid,
       ('de000000-0000-4000-a000-' || lpad(v.ev::text, 12, '0'))::uuid, now() - interval '1 day'
from (values (2, 20, 28), (12, 1, 3), (4, 8, 15)) v(ev, first_, last_)
cross join lateral generate_series(v.first_, v.last_) m;

insert into public.interactions (user_id, event_id, kind, source, day, created_at)
select ('de000000-0000-4000-8000-' || lpad(m::text, 12, '0'))::uuid,
       ('de000000-0000-4000-a000-' || lpad(v.ev::text, 12, '0'))::uuid, 'view', v.src,
       (now() at time zone 'Africa/Nairobi')::date - 1, now() - interval '1 day'
from (values (2, 1, 30, 'feed'), (11, 5, 25, 'search'), (5, 20, 27, 'map'), (14, 1, 4, 'link')) v(ev, first_, last_, src)
cross join lateral generate_series(v.first_, v.last_) m;

-- Demo Member 01 has been to one jazz evening. To see their feed in the SQL editor:
--   select set_config('request.jwt.claim.sub', 'de000000-0000-4000-8000-000000000001', false);
--   select set_config('request.jwt.claims', '{"sub":"de000000-0000-4000-8000-000000000001","role":"authenticated"}', false);
--   select f.section, e.title, f.score, f.reason from public.for_you_feed(5) f join public.events e on e.id = f.event_id;
