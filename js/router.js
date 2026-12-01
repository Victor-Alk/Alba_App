// Hash router: works on GitHub Pages without server rewrites. URLs look like #/event/abc?from=map
import { useState, useEffect } from './lib.js';
export function parse() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, q=''] = raw.split('?');
  return { path, parts: path.split('/').filter(Boolean).map(decodeURIComponent), query: Object.fromEntries(new URLSearchParams(q)) };
}
export function useRoute() {
  const [r, set] = useState(parse());
  useEffect(() => { const f = () => set(parse()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return r;
}
export const go = to => { location.hash = to; };
export const back = (fallback='/') => { if (history.length > 1) history.back(); else go(fallback); };
