// Plan finder: a sentence you fill in with taps. Every blank can be skipped or changed.
import { html, useState, useEffect, useRef } from '../lib.js';
import { useStore } from '../store.js';
import { PLACES } from '../places-data.js';
import { getTag } from '../taxonomy.js';
import { Icon, smooth } from '../ui.js';
import { go } from '../router.js';
import { CITY, cityNow, money, zoneLabel, zoneOfHood } from './config.js';
import * as L from './logic.js';
import { PickEvent, PickPlace, ShareBar, SharedList, visibleEvents, travels, DayLink } from './common.js';

const STEPS = ['when', 'who', 'feel', 'budget', 'area'];
const QUESTIONS = { when:'When are you free?', who:'Who is coming?', feel:'How should it feel?', budget:'Most you want to pay per person?', area:'Which part of town?' };
const LIMIT_NAMES = { when:'the day or time', who:'who is coming', feel:'the feel', budget:'the budget', area:'the area' };

// Kept in memory so that coming back from an event lands where you left. Never saved or sent.
const fresh = () => ({ answers:L.emptyAnswers(), step:0, view:'ask', page:0, seen:[] });
let memory = fresh();

// Entry points can start at a particular blank.
export function startPlan(step) {
  memory = { ...fresh(), answers:memory.answers, step:Math.max(0, STEPS.indexOf(step)) };
  go('/plan');
}

const blanks = a => ({
  when: a.when ? L.whenOption(a.when).phrase : null,
  who: a.who ? L.whoOption(a.who).phrase : null,
  feel: a.feel.length ? L.feelText(a.feel) : null,
  budget: a.budget == null ? null : a.budget === 0 ? 'nothing' : 'up to ' + money(a.budget),
  area: a.area ? zoneLabel(a.area) : null,
});
function Sentence({ answers, current, onPick }) {
  const b = blanks(answers);
  const blank = (key, empty) => html`<button type="button" class=${`ft-blank ${current === key ? 'is-current' : ''} ${b[key] ? 'is-filled' : ''}`}
    aria-current=${current === key ? 'step' : null} aria-label=${`${QUESTIONS[key]} Now: ${b[key] || empty}. Change.`} onClick=${() => onPick(key)}>${b[key] || empty}</button>`;
  return html`<p class="ft-sentence">I’m free ${blank('when', 'whenever')}, going ${blank('who', 'with anyone')}, after something ${blank('feel', 'of any kind')}, and I’ll pay ${blank('budget', 'any price')} ${answers.area ? 'in' : ''} ${blank('area', `anywhere in ${CITY.name}`)}.</p>`;
}

function Question({ step, answers, events, now, onAnswer, onNext, onBack, focusRef }) {
  const key = STEPS[step], last = step === STEPS.length - 1;
  const count = patch => L.strictMatches(events, { ...answers, ...patch }, now).length;
  const option = (id, label, on, patch, pick) => {
    const n = count(patch);
    return html`<button type="button" key=${id} class=${`ft-option ${on ? 'on' : ''} ${n ? '' : 'is-none'}`} aria-pressed=${on} onClick=${pick}>
      <b>${label}</b><small>${n ? `${n} ${n === 1 ? 'fits' : 'fit'}` : 'none fit exactly'}</small></button>`;
  };
  const single = (value, label) => option(String(value), label, answers[key] === value, { [key]:value }, () => onAnswer({ [key]:answers[key] === value ? null : value }, answers[key] !== value));
  let options;
  if (key === 'when') options = L.WHEN_OPTIONS.map(o => single(o.id, o.label));
  if (key === 'who') options = L.WHO_OPTIONS.map(o => single(o.id, o.label));
  if (key === 'budget') options = L.BUDGETS.map(v => single(v, L.budgetLabel(v)));
  if (key === 'area') options = CITY.zones.filter(z => answers.area === z.id || events.some(e => zoneOfHood(e.neighbourhood) === z.id)).map(z => single(z.id, z.label));
  if (key === 'feel') options = L.FEEL_IDS.filter(id => answers.feel.includes(id) || events.some(e => L.strictMatches([e], { ...L.emptyAnswers(), feel:[id] }, now).length)).map(id => {
    const on = answers.feel.includes(id);
    const next = on ? answers.feel.filter(x => x !== id) : [...answers.feel, id];
    // The count is for this feeling alone with your other answers.
    return option(id, getTag(id).label, on, { feel:[id] }, () => onAnswer({ feel:next }, false));
  });
  return html`<section class="ft-question" aria-labelledby="ft-q">
    <h2 id="ft-q" tabindex="-1" ref=${focusRef}>${QUESTIONS[key]}</h2>
    ${key === 'feel' && html`<p class="ft-small">Pick any. Similar ones widen your results; different kinds must all be true.</p>`}
    ${key === 'who' && html`<p class="ft-small">Children, solo and group needs are never relaxed.</p>`}
    <div class="ft-options" role="group" aria-labelledby="ft-q">${options}</div>
    <div class="ft-stepnav">
      ${step > 0 && html`<button type="button" class="btn btn-ghost" onClick=${onBack}><${Icon} name="back" size=${16}/>Back</button>`}
      <button type="button" class="btn btn-secondary" onClick=${onNext}>${key === 'feel' && answers.feel.length ? 'Next' : last ? 'Skip and see picks' : 'Skip'}</button>
      <span class="ft-progress">Question ${step + 1} of ${STEPS.length}</span>
    </div>
  </section>`;
}

function PlaceIdeas({ ideas, answers }) {
  if (!ideas.length) return null;
  return html`<section class="ft-section"><h2>Places with a similar feel</h2>
    <p class="ft-small">Real places from desk research, not checked in person. We do not know their prices or opening times, so ${answers.when || answers.budget != null ? 'your day and budget have not been checked' : 'check both before you go'}.${answers.who === 'solo' || answers.who === 'friends' ? ' We also have nothing on whether they suit your company.' : ''} Feel tags for places are our suggestions.</p>
    <div class="ft-places">${ideas.map(p => html`<${PickPlace} key=${p.id} place=${p}/>`)}</div></section>`;
}

function Finder() {
  const s = useStore();
  const now = cityNow();
  const events = L.plannable(visibleEvents(s), now);
  const [m, setM] = useState(memory);
  const update = patch => { memory = { ...memory, ...patch }; setM(memory); };
  const { answers, step, view } = m;
  const focusRef = useRef(null), moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    const el = focusRef.current; if (!el) return;
    el.focus({ preventScroll:true }); el.scrollIntoView({ block:view === 'ask' ? 'nearest' : 'start', behavior:smooth() });
  });
  const move = patch => { moved.current = true; update(patch); };
  const next = a => step >= STEPS.length - 1 ? move({ ...a, view:'results', page:0 }) : move({ ...a, step:step + 1 });
  const answer = (patch, advance) => {
    const a = { answers:{ ...answers, ...patch }, seen:[], page:0, surpriseId:null };
    if (advance) next(a); else update(a);
  };
  const spin = (from = answers) => {
    const hit = L.surprise(events, from, now, memory.seen);
    move({ view:'surprise', surpriseId:hit?.event.id || null, seen:hit ? [...(hit.restarted ? memory.seen.slice(-1) : memory.seen), hit.event.id] : [] });
  };

  const matches = L.strictMatches(events, answers, now);
  const pages = L.pickPages(matches);
  const page = Math.min(m.page, Math.max(0, pages.length - 1));
  const picks = pages[page] || [];
  const near = matches.length < 3 ? L.nearMisses(events, answers, now) : [];
  const ideas = L.placeIdeas(PLACES, answers, L.weekendDays(now).join());
  const limits = L.activeLimits(answers);
  const surprised = m.surpriseId && matches.find(e => e.id === m.surpriseId);

  const shareable = list => {
    const e = list.filter(travels);
    return html`<${ShareBar} title="City Atlas picks" heading="Some ideas for us:" hash=${L.listLink('plan', e.map(x => x.id), ideas.map(p => p.id))} events=${e} places=${ideas} now=${now}/>
      ${e.length < list.length && html`<p class="ft-small">Listings made in this browser are left out of the link because nobody else can open them.</p>`}`;
  };

  // While a question is open the actions sit under it, so the options stay in view on a phone.
  const actions = html`<div class="ft-go">
    <button type="button" class="btn ft-btn-show" onClick=${() => move({ view:'results', page:0 })}>Show picks</button>
    <button type="button" class="btn ft-btn-surprise" onClick=${() => spin()}><${Icon} name="sparkles" size=${17}/>Surprise me, within my limits</button>
    <span class="ft-count" aria-live="polite">${matches.length} sample ${matches.length === 1 ? 'event fits' : 'events fit'}</span>
    ${limits.length > 0 && html`<button type="button" class="ft-reset" onClick=${() => move({ ...fresh() })}>Start again</button>`}
  </div>`;

  return html`<div class="page ft-page">
    <header class="ft-head"><h1>Find a plan</h1><p>Skip anything. Events here are invented samples.</p></header>
    <div class="ft-sheet">
      <${Sentence} answers=${answers} current=${view === 'ask' ? STEPS[step] : null} onPick=${k => move({ view:'ask', step:STEPS.indexOf(k) })}/>
      ${view !== 'ask' && actions}
    </div>

    ${view === 'ask' && html`<${Question} step=${step} answers=${answers} events=${events} now=${now} focusRef=${focusRef}
      onAnswer=${answer} onNext=${() => next({})} onBack=${() => move({ step:step - 1 })}/>
      <div class="ft-gobar">${actions}</div>`}

    ${view === 'results' && html`
      <section class="ft-section" aria-labelledby="ft-results">
        <h2 id="ft-results" tabindex="-1" ref=${focusRef}>${!matches.length ? (limits.length ? 'Nothing fits all your limits' : 'No upcoming sample events')
          : !limits.length ? 'A few to start with' : matches.length < 3 ? `Only ${matches.length} ${matches.length === 1 ? 'fits' : 'fit'} all your limits` : `${picks.length} ${picks.length === 1 ? 'pick' : 'picks'} for you`}</h2>
        ${matches.length > 0 && html`<p class="ft-small">${limits.length ? 'Each of these meets every limit you set.' : 'You set no limits, so these are soonest first with a mix of kinds.'} The order is not a rating.</p>`}
        <div class="ft-picks">${picks.map(e => html`<${PickEvent} key=${e.id} event=${e} now=${now} reason=${L.reasonFor(e, answers, now)}/>`)}</div>
        ${pages.length > 1 && html`<button type="button" class="btn btn-secondary ft-more" onClick=${() => move({ page:(page + 1) % pages.length })}>Show other picks (set ${page + 1} of ${pages.length})</button>`}
      </section>
      ${near.length > 0 && html`<section class="ft-section"><h2>Close, with one limit relaxed</h2><p class="ft-small">These do not fit everything. Each one says what is different.</p>
        <div class="ft-picks">${near.map(x => html`<${PickEvent} key=${x.event.id} event=${x.event} now=${now} miss=${x.note} reason=${limits.length > 1 ? L.reasonFor(x.event, answers, now) : null}/>`)}</div></section>`}
      ${!matches.length && limits.length > 0 && html`<section class="ft-section"><h3>${near.length ? 'Or change a limit yourself' : 'No single change is safe to make for you. Try dropping one.'}</h3>
        <div class="ft-actions">${limits.map(k => { const n = L.strictMatches(events, L.dropLimit(answers, k), now).length;
          return html`<button type="button" class="btn btn-secondary" disabled=${!n} onClick=${() => move({ answers:L.dropLimit(answers, k), page:0, seen:[] })}>Drop ${LIMIT_NAMES[k]} (${n})</button>`; })}
          <button type="button" class="btn btn-ghost" onClick=${() => move({ ...fresh() })}>Start again</button></div></section>`}
      <${PlaceIdeas} ideas=${ideas} answers=${answers}/>
      ${(picks.length > 0 || ideas.length > 0) && shareable(picks)}`}

    ${view === 'surprise' && (surprised ? html`
      <section class="ft-section ft-reveal" key=${surprised.id} aria-labelledby="ft-results">
        <h2 id="ft-results" tabindex="-1" ref=${focusRef}>Your surprise</h2>
        <p class="ft-small">Chosen at random from the ${matches.length} sample ${matches.length === 1 ? 'event' : 'events'} within your limits.${matches.length === 1 ? ' It is the only one.' : ''}</p>
        <${PickEvent} lead=${true} event=${surprised} now=${now} reason=${limits.length ? L.reasonFor(surprised, answers, now) : null}/>
        <div class="ft-actions">${matches.length > 1 && html`<button type="button" class="btn btn-secondary" onClick=${() => spin()}>Surprise me again</button>`}
          <button type="button" class="btn btn-ghost" onClick=${() => move({ view:'results', page:0 })}>See all that fit</button></div>
      </section>
      ${travels(surprised) && html`<${ShareBar} title=${surprised.title} heading="How about this?" hash=${L.listLink('plan', [surprised.id], [])} events=${[surprised]} now=${now}/>`}` : html`
      <section class="ft-section"><h2 tabindex="-1" ref=${focusRef}>No surprise within your limits</h2><p>Nothing fits all of them, and we will not bend one to find something.</p>
        <div class="ft-actions"><button type="button" class="btn btn-primary" onClick=${() => move({ view:'results', page:0 })}>See what comes close</button></div></section>`)}
  </div>`;
}

export function PlanPage({ query = {} }) {
  const s = useStore();
  if (!L.isListQuery(query)) return html`<${Finder}/>`;
  return html`<${SharedList} title="Picks someone sent you" list=${L.readList(query, visibleEvents(s), PLACES)} now=${cityNow()} own="#/plan" ownLabel="Find my own plan"/>`;
}

// Entry point for Explore and For You: two blanks of the sentence, and the weekend list.
export function PlanTeaser() {
  const b = (step, text) => html`<button type="button" class="ft-blank" onClick=${() => startPlan(step)}>${text}</button>`;
  return html`<aside class="ft-teaser" aria-label="Plan something">
    <p class="ft-teaser-line">I’m free ${b('when', 'pick a time')} and going ${b('who', 'pick company')}.</p>
    <div class="ft-actions"><button type="button" class="btn ft-btn-show" onClick=${() => startPlan('when')}>Find a plan</button><a class="ft-teaser-link" href="#/weekend">See the weekend shortlist</a></div>
  </aside>`;
}
