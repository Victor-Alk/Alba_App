// THE FILTER MAP. One vocabulary that blends "what kind of thing is it" (categories) with
// "how does it feel / who is it for" (moods and audiences). Explore, For You, search and the
// organiser form all read from here.
//
// Offer rule: `core` tags are always offered. Every other tag appears only once at least one
// upcoming public event uses it, so the filters grow as organisers describe their events.
//
// A tag matches an event if the event has ANY of the tag's `values` in the field for its kind.
const cat = (id,label,values,core=false) => ({ id, label, kind:'category', field:'categories', values, core });
const mood = (id,label,values,core=false) => ({ id, label, kind:'mood', field:'moods', values, core });
const who = (id,label,value,core=false) => ({ id, label, kind:'audience', field:'audiences', values:[value], core });

export const CLUSTERS = [
  { id:'turn-up', label:'Turn it up', hint:'Noise, movement, a full room', icon:'flame', tags:[
    mood('high-energy','High energy',['Energetic','Lively','Vibrant'],true),
    cat('live-music','Live music',['Live Music'],true),
    cat('nightlife','Nightlife',['Nightlife'],true),
    mood('late-night','Late night',['Late night']),
    cat('sport','Sport & movement',['Sport']),
  ]},
  { id:'slow-down', label:'Take it slow', hint:'Easy pace, room to breathe', icon:'leaf', tags:[
    mood('chill','Chill & low-key',['Chill','Relaxed','Casual'],true),
    cat('outdoors','Outdoors',['Outdoors'],true),
    cat('wellness','Wellness',['Wellness'],true),
    mood('slow-sunday','Slow Sunday',['Slow Sunday']),
  ]},
  { id:'people', label:'Good company', hint:'Who you are going with, or hoping to meet', icon:'users', tags:[
    who('solo','Solo-friendly','solo',true),
    mood('social','Social & meet people',['Social'],true),
    who('groups','Good for groups','groups',true),
    who('family','Kid-friendly','family',true),
    who('pet','Pet-friendly','pet'),
    cat('networking','Networking',['Networking']),
  ]},
  { id:'table', label:'Eat, drink, linger', hint:'Tables, tastings and close corners', icon:'glass', tags:[
    cat('food-drink','Food & drinks',['Food & Drink'],true),
    mood('intimate','Intimate & small',['Intimate','Cozy'],true),
    mood('date','Date night',['Date night']),
    mood('dressed-up','A bit dressed up',['Sophisticated']),
    cat('markets','Markets & shopping',['Markets']),
  ]},
  { id:'make', label:'See, make, learn', hint:'Culture you can look at or join in', icon:'palette', tags:[
    cat('arts','Art & culture',['Arts & Culture'],true),
    cat('workshops','Workshops & classes',['Workshops'],true),
    who('beginners','No experience needed','beginners'),
    cat('theatre','Theatre & performance',['Theatre']),
    cat('film-talks','Film & talks',['Film & Talks']),
  ]},
  { id:'new', label:'Something new', hint:'Off your usual route', icon:'compass', tags:[
    mood('different','Something different',['Eclectic'],true),
    mood('hidden-gem','Hidden gem',['Hidden gem']),
  ]},
];
// Needs that narrow results rather than describe a feeling. Shown with "Who is coming".
export const NEEDS = [ who('muslim','Muslim-friendly','muslim') ];

export const ALL_TAGS = [...CLUSTERS.flatMap(c => c.tags), ...NEEDS];
export const getTag = id => ALL_TAGS.find(t => t.id === id);
export const eventHasTag = (e, tag) => (e[tag.field] || []).some(v => tag.values.includes(v));

export function countTags(events) {
  return Object.fromEntries(ALL_TAGS.map(t => [t.id, events.filter(e => eventHasTag(e, t)).length]));
}
export const isOffered = (tag, counts) => tag.core || counts[tag.id] > 0;
// The map as it should be shown for the given upcoming events.
export function offeredMap(events) {
  const counts = countTags(events);
  return CLUSTERS.map(c => ({ ...c, tags: c.tags.filter(t => isOffered(t, counts)).map(t => ({ ...t, count: counts[t.id] })) })).filter(c => c.tags.length);
}

// Combining rule. Within feelings and categories: picks in the SAME cluster widen the results
// (live music OR nightlife); picks in DIFFERENT clusters narrow them (live music AND solo-friendly).
// Needs (every audience tag: who is coming, accessibility-type requirements) must ALL be met.
// Derived from the tag kind, so a new audience tag cannot be forgotten here.
const REQUIRED = new Set(ALL_TAGS.filter(t => t.kind === 'audience').map(t => t.id));
export const isRequired = id => REQUIRED.has(id);
export function matchTags(e, ids = []) {
  const tags = ids.map(getTag).filter(Boolean);
  if (!tags.filter(t => REQUIRED.has(t.id)).every(t => eventHasTag(e, t))) return false;
  return CLUSTERS.every(c => {
    const picked = tags.filter(t => !REQUIRED.has(t.id) && c.tags.some(x => x.id === t.id));
    return !picked.length || picked.some(t => eventHasTag(e, t));
  });
}

// Floating quick pills, chosen by the day and time the app is opened (device clock).
// 'when:*' pills set the time filter; other ids are tags above.
export const TIME_PILLS = { 'when:today':'Today', 'when:tonight':'Tonight', 'when:tomorrow':'Tomorrow', 'when:weekend':'This weekend', 'free':'Free' };
export function momentOf(d = new Date()) {
  const day = d.getDay(), h = d.getHours();
  const part = h < 5 ? 'night' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : h < 22 ? 'evening' : 'night';
  const weekend = day === 6 || day === 0 || (day === 5 && h >= 15);
  return { day, part, weekend, name: d.toLocaleDateString('en-GB', { weekday:'long' }) + ' ' + (part === 'night' ? 'night' : part) };
}
export function quickPillIds(d = new Date()) {
  const { day, part, weekend } = momentOf(d);
  if (day === 0 && part !== 'night' && part !== 'evening') return ['when:today','chill','food-drink','outdoors','family','free','social','arts'];
  if (weekend && (part === 'evening' || part === 'night')) return ['when:tonight','live-music','high-energy','date','food-drink','nightlife','social','free'];
  if (weekend) return ['when:today','when:weekend','outdoors','food-drink','family','markets','arts','free'];
  if (part === 'morning') return ['when:today','wellness','outdoors','chill','when:weekend','free','workshops','solo'];
  if (part === 'afternoon') return ['when:tonight','when:tomorrow','arts','workshops','food-drink','chill','when:weekend','free'];
  return ['when:tonight','chill','live-music','food-drink','social','solo','when:weekend','free'];
}
// Only offer pills that currently lead somewhere. `matches(id)` returns how many events a pill gives.
export function quickPills(d, matches, max = 7) {
  return quickPillIds(d).filter(id => matches(id) > 0).slice(0, max)
    .map(id => ({ id, label: TIME_PILLS[id] || getTag(id)?.label || id }));
}
