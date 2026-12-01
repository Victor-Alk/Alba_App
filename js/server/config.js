// Server settings. EMPTY = demo mode: the app makes no server requests and loads no server library.
// Setup steps: backend/docs/connect_server.md
//
// Only ever put PUBLIC values here: this file is published with the website.
//   - the project URL, and
//   - the "publishable" key (starts sb_publishable_) or the legacy "anon" key.
// NEVER a secret key (sb_secret_...) or a service_role key: they bypass every security rule.
export const SUPABASE_URL = '';
export const SUPABASE_PUBLIC_KEY = '';

// Pinned to an exact version. Fetched only when both values above are filled in.
export const SUPABASE_JS_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';

// Where sign-in links return to. Empty = the page the person is on. It must be on the allow list in Supabase.
export const AUTH_REDIRECT_URL = '';
