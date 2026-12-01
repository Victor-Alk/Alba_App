# City Atlas (demo)

A preview of City Atlas, an app idea for finding things worth showing up for in Nairobi.

**This is a demo.** Events, hosts, guests, figures and tickets are made up. The **places** are real venues found through desk research and not checked in person. Nothing is booked, no payment is taken, and what you type stays in your browser.

## What you can try
- Explore: phrase search, filters, mood shortcuts, and a map with price pins
- For You: quick moods and suggestions based on what you pick and save
- Event pages, RSVP, QR ticket, calendar file, saved events
- Organiser tools: apply, create events, dashboard, audience, guest list, ticket check
- A demo admin page at `#/admin` to approve an organiser application

## Run it locally
No build step. Serve this folder with any static server:

```bash
python3 -m http.server 8080
```

## Built with
Preact + htm (MIT), Leaflet (BSD-2-Clause), qrcode-generator (MIT), map data © OpenStreetMap contributors. Libraries load from unpkg and jsDelivr. The public OpenStreetMap tile server suits a light demo only; choose a tile provider before real use.

## Rights
No open-source licence is granted for the City Atlas name, wordmark, text, artwork or app code. All rights reserved.

## Places data
`js/places-data.js` includes OpenStreetMap data, © OpenStreetMap contributors. The places dataset is made available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). This applies to that dataset only.

## Backend (not yet connected)
`backend/` holds the Supabase database migrations, tests and setup guides (start with `backend/docs/connect_server.md`). `database/schema.sql` is the places schema. The public demo runs without any server.
