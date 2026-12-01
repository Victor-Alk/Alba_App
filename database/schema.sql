-- Nairobi places: backend schema.
-- Written in the subset of SQL shared by PostgreSQL and SQLite. build_database.py loads it into SQLite.
-- It has NOT been executed against a PostgreSQL server.
-- Integer keys are assigned by the loader (switch to GENERATED ... AS IDENTITY if the backend inserts rows).

CREATE TABLE zones (
  id    TEXT PRIMARY KEY,
  label TEXT NOT NULL
);

CREATE TABLE neighbourhoods (
  name        TEXT PRIMARY KEY,
  zone_id     TEXT NOT NULL REFERENCES zones(id),
  in_app_data BOOLEAN NOT NULL              -- TRUE if already listed in web_app/js/data.js
);

-- App-facing categories (data.js CATEGORIES)
CREATE TABLE categories (
  name TEXT PRIMARY KEY
);

-- Primary venue type of a place
CREATE TABLE place_types (
  id TEXT PRIMARY KEY
);

CREATE TABLE places (
  id                     TEXT PRIMARY KEY,
  name                   TEXT NOT NULL,
  place_type_id          TEXT NOT NULL REFERENCES place_types(id),
  neighbourhood          TEXT REFERENCES neighbourhoods(name),
  zone_id                TEXT REFERENCES zones(id),
  address                TEXT,
  address_source         TEXT,
  latitude               DOUBLE PRECISION,
  longitude              DOUBLE PRECISION,
  coordinate_source      TEXT,              -- 'OpenStreetMap' (ODbL) or NULL
  osm_type               TEXT CHECK (osm_type IN ('node','way','relation')),
  osm_id                 BIGINT,
  google_maps_url        TEXT NOT NULL,     -- constructed search link, not checked against any Google listing
  google_maps_url_status TEXT NOT NULL DEFAULT 'unverified_search_link',
  website                TEXT,
  website_source         TEXT CHECK (website_source IN ('official_site_retrieved','osm_tag_not_verified')),
  instagram              TEXT,
  schedule_text          TEXT,
  schedule_source_url    TEXT,
  schedule_date_checked  DATE,
  price_band             TEXT,
  price_band_source_url  TEXT,
  accessibility_notes    TEXT,
  status                 TEXT NOT NULL CHECK (status IN ('open','uncertain')),
  confidence             TEXT NOT NULL CHECK (confidence IN ('high','medium','low')),
  selection_basis        TEXT NOT NULL,
  notes                  TEXT,
  last_verified          DATE NOT NULL,
  CHECK ((latitude IS NULL) = (longitude IS NULL))
);
CREATE INDEX places_zone_idx ON places(zone_id);
CREATE INDEX places_type_idx ON places(place_type_id);

CREATE TABLE place_app_categories (
  place_id TEXT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  category TEXT NOT NULL REFERENCES categories(name),
  PRIMARY KEY (place_id, category)
);

CREATE TABLE sources (
  id             INTEGER PRIMARY KEY,
  url            TEXT NOT NULL UNIQUE,
  publisher      TEXT NOT NULL,
  title          TEXT,
  source_type    TEXT NOT NULL CHECK (source_type IN ('editorial','editorial_programme','wiki','official','osm')),
  published_year INTEGER,
  retrieved_on   DATE NOT NULL
);

CREATE TABLE place_sources (
  place_id  TEXT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  source_id INTEGER NOT NULL REFERENCES sources(id),
  PRIMARY KEY (place_id, source_id)
);

-- Tags cover subcategories, moods (editorial suggestions) and audiences (sourced only).
CREATE TABLE tags (
  id   INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('subcategory','mood','audience')),
  name TEXT NOT NULL,
  UNIQUE (kind, name)
);

CREATE TABLE place_tags (
  place_id  TEXT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  tag_id    INTEGER NOT NULL REFERENCES tags(id),
  basis     TEXT NOT NULL CHECK (basis IN ('sourced','editorial_suggestion','compiler_label')),
  source_id INTEGER REFERENCES sources(id),
  PRIMARY KEY (place_id, tag_id)
);

CREATE TABLE event_types (
  id   INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE place_event_types (
  place_id      TEXT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  event_type_id INTEGER NOT NULL REFERENCES event_types(id),
  basis         TEXT NOT NULL CHECK (basis IN ('sourced','inferred')),
  source_id     INTEGER REFERENCES sources(id),
  PRIMARY KEY (place_id, event_type_id),
  CHECK (basis = 'inferred' OR source_id IS NOT NULL)
);

-- Dated events. Left empty in this first build.
CREATE TABLE events (
  id               TEXT PRIMARY KEY,
  place_id         TEXT NOT NULL REFERENCES places(id),
  title            TEXT NOT NULL,
  event_type_id    INTEGER REFERENCES event_types(id),
  starts_at        TIMESTAMP,               -- use TIMESTAMPTZ in PostgreSQL (Africa/Nairobi, UTC+3)
  ends_at          TIMESTAMP,
  recurrence_rule  TEXT,                    -- RFC 5545 RRULE
  price_min_kes    INTEGER,
  price_max_kes    INTEGER,
  ticket_url       TEXT,
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','live','cancelled','past')),
  source_id        INTEGER REFERENCES sources(id),
  last_verified    DATE
);
CREATE INDEX events_place_idx ON events(place_id, starts_at);

CREATE TABLE excluded_candidates (
  name         TEXT PRIMARY KEY,
  category     TEXT,
  reason_code  TEXT NOT NULL,
  reason       TEXT NOT NULL,
  source_url   TEXT,
  date_checked DATE NOT NULL
);

-- PRIVATE. Business contact data. Never expose through the public app or API and never commit rows to a
-- public repository. In PostgreSQL, move into a restricted schema and REVOKE access from app roles.
-- Rows are loaded only into private/places_with_contacts.sqlite.
-- Reloading must never overwrite outreach_status / opted_out held by the live backend.
CREATE TABLE place_contacts (
  place_id             TEXT PRIMARY KEY REFERENCES places(id),
  phone                TEXT,
  email                TEXT,
  website              TEXT,
  contact_page_url     TEXT,
  phone_source_url     TEXT,
  email_source_url     TEXT,
  contact_type         TEXT CHECK (contact_type IN ('business_generic','possibly_personal')),
  contact_checked_date DATE NOT NULL,
  contact_note         TEXT,
  outreach_status      TEXT NOT NULL DEFAULT 'not_contacted'
                       CHECK (outreach_status IN ('not_contacted','contacted','replied','declined','opted_out')),
  opted_out            BOOLEAN NOT NULL DEFAULT FALSE,
  opted_out_at         TIMESTAMP,
  CHECK (phone IS NULL OR phone_source_url IS NOT NULL),
  CHECK (email IS NULL OR email_source_url IS NOT NULL),
  CHECK (opted_out_at IS NULL OR opted_out)
);
