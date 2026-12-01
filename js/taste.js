// A short, skippable taste picker: two steps using the map key. It writes the same
// prefs (moods and categories) that the account page and For You already use.
import { html, useState } from './lib.js';
import { getState, setState } from './store.js';
import { offeredMap } from './taxonomy.js';
import { Sheet, Chip, toast } from './ui.js';
import { KeyPin, keyColour } from './mapkey.js';

export const needsTaste = s => !s.tasteSeen && !s.prefs.moods?.length && !s.prefs.categories?.length;
export const skipTaste = () => setState({ tasteSeen:true });

// Audience tags are not stored in prefs, so only categories and moods are offered here.
const prefMap = events => offeredMap(events).map(c => ({ ...c, tags:c.tags.filter(t => t.kind !== 'audience') })).filter(c => c.tags.length);

export function TasteSheet({ events, onClose }) {
  const map = prefMap(events);
  const prefs = getState().prefs;
  const [tags, setTags] = useState(() => map.flatMap(c => c.tags).filter(t => t.values.some(v => (prefs[t.field] || []).includes(v))).map(t => t.id));
  const [groups, setGroups] = useState(() => map.filter(c => c.tags.some(t => tags.includes(t.id))).map(c => c.id));
  const [step, setStep] = useState(1);
  const [hadPicks] = useState(() => groups.length > 0);
  const flip = (list, v) => list.includes(v) ? list.filter(x => x !== v) : [...list, v];
  const skip = () => { skipTaste(); onClose(); };

  const save = () => {
    // A chosen group with nothing narrowed down counts in full.
    const chosen = map.filter(c => groups.includes(c.id)).flatMap(c => { const some = c.tags.filter(t => tags.includes(t.id)); return some.length ? some : c.tags; });
    setState(s => {
      const next = { ...s.prefs };
      for (const field of ['moods','categories']) {
        const ours = new Set(map.flatMap(c => c.tags).filter(t => t.field === field).flatMap(t => t.values));
        next[field] = [...new Set([...(s.prefs[field] || []).filter(v => !ours.has(v)), ...chosen.filter(t => t.field === field).flatMap(t => t.values)])];
      }
      return { prefs:next, tasteSeen:true };
    });
    toast(chosen.length ? 'For You is tuned. Change it any time.' : 'Your picks are cleared.');
    onClose();
  };

  const footer = step === 1
    ? html`<button type="button" class="btn btn-ghost" onClick=${skip}>${hadPicks ? 'Cancel' : 'Skip'}</button>
        ${!groups.length && hadPicks ? html`<button type="button" class="btn btn-primary" onClick=${save}>Clear my picks</button>`
          : html`<button type="button" class="btn btn-primary" disabled=${!groups.length} onClick=${() => setStep(2)}>Next</button>`}`
    : html`<button type="button" class="btn btn-ghost" onClick=${() => setStep(1)}>Back</button><button type="button" class="btn btn-primary" onClick=${save}>Show my picks</button>`;

  return html`<${Sheet} title=${step === 1 ? 'What sounds like a good time?' : 'Anything in particular?'} onClose=${skip} footer=${footer}>
    <p class="filter-hint" role="status">Step ${step} of 2. ${step === 1 ? 'Pick as many as you like.' : 'Optional. A group you leave alone counts in full.'}</p>
    ${step === 1
      ? html`<div class="taste-grid" key="one">${map.map(c => { const on = groups.includes(c.id); return html`<button type="button" key=${c.id} style=${keyColour(c.id)} class=${`taste-tile ${on ? 'on' : ''}`} aria-pressed=${on} onClick=${() => { setGroups(g => flip(g, c.id)); if (on) setTags(l => l.filter(id => !c.tags.some(t => t.id === id))); }}>
          <${KeyPin} cluster=${c} size="lg"/><b>${c.label}</b><small>${c.hint}</small></button>`; })}</div>`
      : html`<div key="two">${map.filter(c => groups.includes(c.id)).map(c => html`<section class="taste-group" key=${c.id}><h3><${KeyPin} cluster=${c} size="sm"/>${c.label}</h3>
          <div class="chip-row wrap">${c.tags.map(t => html`<${Chip} key=${t.id} on=${tags.includes(t.id)} onClick=${() => setTags(l => flip(l, t.id))}>${t.label}<//>`)}</div></section>`)}</div>`}
  <//>`;
}
