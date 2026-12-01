// All events and organisers here are INVENTED sample data for the demo.
export const MOODS = ['Intimate','Vibrant','Relaxed','Energetic','Cozy','Lively','Sophisticated','Casual','Eclectic','Chill',
  'Social','Date night','Late night','Slow Sunday','Hidden gem'];
export const VIBE_INTENTS = [
  { id:'lively', label:'Somewhere lively', icon:'flame', moods:['Vibrant','Lively','Energetic'] },
  { id:'low-key', label:'Something low-key', icon:'leaf', moods:['Chill','Relaxed','Casual'] },
  { id:'intimate', label:'Close and intimate', icon:'heart', moods:['Intimate','Cozy'] },
  { id:'dressed-up', label:'A bit dressed up', icon:'sparkles', moods:['Sophisticated','Intimate'] },
  { id:'unexpected', label:'Something unexpected', icon:'compass', moods:['Eclectic','Vibrant'] },
];
export const CATEGORIES = ['Live Music','Nightlife','Outdoors','Food & Drink','Arts & Culture','Wellness','Workshops','Networking',
  'Markets','Theatre','Film & Talks','Sport'];
export const AUDIENCES = [
  {id:'solo',label:'Solo-friendly'},{id:'family',label:'Family-friendly'},{id:'groups',label:'Good for groups'},
  {id:'beginners',label:'No experience needed'},{id:'pet',label:'Pet-friendly'},{id:'muslim',label:'Muslim-friendly'},
];
export const ZONES = [
  {id:'westlands',label:'Westlands'},{id:'uptown',label:'Uptown'},{id:'south-langata',label:"South / Lang'ata"},
  {id:'thika-road',label:'Thika Road'},{id:'eastlands',label:'Eastlands'},{id:'greater-nairobi',label:'Greater Nairobi'},
];
const N = (zone,lat,lng) => ({zone,lat,lng});
export const NEIGHBOURHOODS = {
  'Westlands':N('westlands',-1.2639,36.8086),'Parklands':N('westlands',-1.261,36.83),'Spring Valley':N('westlands',-1.2417,36.7889),'Gigiri':N('westlands',-1.2306,36.8056),
  'Kilimani':N('uptown',-1.2889,36.7889),'Kileleshwa':N('uptown',-1.275,36.7861),'Lavington':N('uptown',-1.2795,36.7695),'Nairobi CBD':N('uptown',-1.2841,36.8233),'Upper Hill':N('uptown',-1.299,36.815),
  'Karen':N('south-langata',-1.3197,36.7073),"Lang'ata":N('south-langata',-1.3626,36.755),'South C':N('south-langata',-1.318,36.827),
  'Kasarani':N('thika-road',-1.2218,36.8987),'Roysambu':N('thika-road',-1.219,36.886),
  'Eastleigh':N('eastlands',-1.272,36.851),'Buruburu':N('eastlands',-1.286,36.877),
  'Tigoni':N('greater-nairobi',-1.14,36.67),'Ruiru':N('greater-nairobi',-1.148,36.96),
};

export const ORGANIZERS = [
  {handle:'lantern-room', name:'The Lantern Room', type:'Organisation', since:2023, bio:'Small-room music nights. Good sound, enough chairs, nobody shouting over the band.', instagram:'lanternroom.example'},
  {handle:'slow-sunday', name:'Slow Sunday Club', type:'Organisation', since:2024, bio:'Long tables and unhurried afternoons. Come alone, leave with a few names.', instagram:'slowsunday.example'},
  {handle:'green-steps', name:'Green Steps Walkers', type:'Organisation', since:2022, bio:'Walks and gentle hikes. We wait for the person at the back.', instagram:'greensteps.example'},
  {handle:'clay-and-co', name:'Clay & Co. Studio', type:'Individual', since:2025, bio:'Beginner workshops for people who say they are not creative.', instagram:'clayandco.example'},
];

const pad = n => String(n).padStart(2,'0');
export const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
// Dates are relative to today so the demo never goes stale.
const inDays = n => { const d = new Date(); d.setDate(d.getDate()+n); return isoDate(d); };

const hi = (icon,title,text) => ({icon,title,text});
function ev(id,title,hook,about,categories,moods,audiences,hood,venue,offset,time,price,capacity,going,organizer,popularity,highlights,extra={}) {
  const n = NEIGHBOURHOODS[hood];
  let k = 0; for (const c of id) k = (k*31 + c.charCodeAt(0)) % 997;
  return { id,title,hook,about,categories,moods,audiences,neighbourhood:hood,venue,
    lat:n.lat + ((k%13)-6)*0.0009, lng:n.lng + ((k%11)-5)*0.0009,
    date:inDays(offset), time, price, priceType: price ? 'paid' : 'free', capacity, going, organizer, popularity,
    highlights, visibility:'public', status:'live',
    ticketUrl: price ? `https://example.com/tickets/${id}` : '',
    paymentDetails: price ? 'Demo only: the organiser’s payment instructions would appear here. Do not send money.' : '', views:popularity*17, saves:Math.round(popularity*1.3), shares:Math.round(popularity/4), ...extra };
}

export const SAMPLE_EVENTS = [
  ev('golden-hour-jazz','Golden Hour Jazz & Mixology','Real jazz, real musicians, a real small room. Get there early.','A rooftop evening that starts while the light is still gold. A four-piece plays while the bar walks you through drinks made with hibiscus and baobab. It is a small room, so conversations carry and the solos land.',['Live Music','Food & Drink'],['Sophisticated','Intimate','Vibrant'],['solo','groups'],'Westlands','The Lantern Room Rooftop',0,'18:00',4500,40,31,'lantern-room',96,[hi('glass','Two drinks included','Both made with local botanicals'),hi('music','Live quartet','About 90 minutes of afro-jazz'),hi('food','Small plates','Kenyan bites to share')]),
  ev('afrobeats-dim-lights','Afrobeats & Dim Lights','Small crowd, real Afrobeat. A Friday you will remember.','Low light, a good floor and a DJ who reads the room. Capacity stays small on purpose, so you can actually dance.',['Nightlife','Live Music'],['Lively','Energetic','Vibrant'],['groups'],'Kilimani','Studio 14',1,'21:00',1500,120,88,'lantern-room',91,[hi('music','Two DJ sets','Afrobeats and amapiano'),hi('clock','Late finish','Runs until 2am')]),
  ev('forest-morning-walk','Morning Walk in Karura','Trees, birds, no agenda. Reset your head.','An easy forest loop at a talking pace, with a stop by the water. Wear shoes you do not mind getting muddy.',['Outdoors','Wellness'],['Chill','Relaxed'],['solo','family','beginners','muslim'],'Gigiri','Karura Forest gate',1,'07:00',0,30,17,'green-steps',74,[hi('leaf','About 5 km','Flat and unhurried'),hi('users','Come alone','Most people do')]),
  ev('long-table-sunday','Long Table Sunday Lunch','Long tables, good music, strangers welcome.','One long table in a garden, shared dishes and a playlist at talking volume. Sit anywhere. Someone will pass you the chapati.',['Food & Drink','Networking'],['Cozy','Casual','Relaxed'],['solo','groups','family'],'Karen','A garden off Karen Road',3,'12:30',2800,28,21,'slow-sunday',83,[hi('food','Shared lunch','Vegetarian options included'),hi('users','Hosted seating','No awkward standing around')]),
  ev('hand-built-pottery','Hand-built Pottery for Beginners','No experience needed. Just hands and curiosity.','Make a bowl or a mug by hand, with patient help. Pieces are fired and glazed, then ready to collect two weeks later.',['Workshops','Arts & Culture'],['Cozy','Chill','Eclectic'],['solo','beginners','muslim'],'Lavington','Clay & Co. Studio',2,'10:00',2000,12,9,'clay-and-co',79,[hi('palette','All materials','Clay, tools, firing and glaze'),hi('users','12 places','Enough help to go round')]),
  ev('rooftop-supper-club','Rooftop Supper Club','A chef’s table, 12 seats only. Genuinely special.','Five courses that change with the market, served on a roof with the city below. The chef explains what is on the plate if you ask.',['Food & Drink'],['Intimate','Sophisticated'],['groups'],'Upper Hill','A private rooftop',5,'18:30',5500,12,10,'slow-sunday',88,[hi('food','Five courses','Seasonal menu'),hi('users','12 seats','One table')]),
  ev('vinyl-listening-night','Vinyl Listening Night','Records played in full, by people who care about them.','Bring one record or just your ears. Each album side plays through, then there is time to talk about it.',['Live Music','Arts & Culture'],['Intimate','Cozy','Eclectic','Chill'],['solo'],'Parklands','A back room on 3rd Parklands',0,'19:30',500,25,14,'lantern-room',62,[hi('music','Bring a record','If you like'),hi('moon','Quiet room','Phones away during sides')]),
  ev('sunrise-ngong-hike','Ngong Hills Sunrise Hike','An early start that pays you back by seven.','Meet in the dark, climb at a steady pace and catch the sun over the ridge. Guides walk at the front and the back.',['Outdoors'],['Energetic','Relaxed'],['solo','groups','muslim'],'Karen','Meet at Karen shopping centre',4,'05:30',1200,24,19,'green-steps',81,[hi('sun','Sunrise on the ridge','Bring a warm layer'),hi('leaf','Moderate climb','Around 9 km')]),
  ev('open-mic-cbd','Open Mic, No Pressure','Same crew every week, but always room for one more.','Poetry, songs and the occasional very short comedy set. Sign up at the door or just listen.',['Arts & Culture','Nightlife'],['Casual','Eclectic','Lively'],['solo','beginners'],'Nairobi CBD','A first-floor café on Kimathi Street',2,'18:00',0,60,34,'slow-sunday',69,[hi('mic','Sign up at the door','Five minutes each')]),
  ev('park-yoga','Yoga on the Grass','It is a park session, not a bootcamp. Bring water.','A gentle hour outdoors for any level. Mats are available to borrow.',['Wellness','Outdoors'],['Chill','Relaxed'],['solo','beginners','family'],'Kileleshwa','Kileleshwa green',6,'08:00',600,35,12,'green-steps',55,[hi('leaf','All levels','Mats to borrow')]),
  ev('family-market-day','Makers’ Market & Kids’ Corner','A family thing that does not feel like a chore.','Local makers, good food stalls and a corner where children print their own tote bags.',['Arts & Culture','Food & Drink'],['Lively','Casual','Vibrant'],['family','pet','groups','muslim'],'Spring Valley','Spring Valley lawn',3,'10:00',0,400,162,'clay-and-co',77,[hi('palette','Print a tote','At the kids’ corner'),hi('food','Food stalls','Bring an appetite')]),
  ev('eastlands-mural-walk','Eastlands Mural Walk','See the walls with someone who knows who painted them.','A guided walk past murals and studios, with a chapati stop and time to ask questions.',['Arts & Culture','Outdoors'],['Eclectic','Vibrant','Casual'],['solo','beginners'],'Buruburu','Meet at the Buruburu stage',9,'15:00',800,18,7,'green-steps',58,[hi('palette','Studio visit','Meet a painter'),hi('food','Snack stop','Included')]),
  ev('founders-coffee','Low-key Founders’ Coffee','Talk about what you are building without the pitch voice.','A weekday morning table for people working on something. No slides, no name badges.',['Networking'],['Casual','Relaxed'],['solo'],'Westlands','A corner café near Sarit',5,'08:30',0,20,11,'slow-sunday',47,[hi('coffee','Buy your own coffee','Entry is free')]),
  ev('salsa-first-steps','Salsa: First Steps','Two left feet are very welcome.','A beginners’ class followed by a social hour. No partner needed; people rotate.',['Workshops','Nightlife'],['Energetic','Lively'],['solo','beginners','groups'],'Kilimani','Studio 14',7,'19:00',1000,40,23,'lantern-room',65,[hi('music','Class, then social','One hour each')]),
  ev('tigoni-tea-ride','Tigoni Tea Country Ride','Cool air, green hills, a long tea at the end.','A guided ride through tea country on quiet tracks. Bikes can be hired.',['Outdoors'],['Energetic','Chill'],['groups'],'Tigoni','Tigoni trailhead',10,'08:00',2500,16,8,'green-steps',60,[hi('leaf','About 22 km','Some hills'),hi('coffee','Tea at the end','Included')]),
  ev('gallery-late','Quiet Gallery Late','Good lighting, and nobody rushing you out.','The gallery stays open into the evening with a short artist talk and plenty of space to look.',['Arts & Culture'],['Sophisticated','Chill','Intimate'],['solo','muslim'],'Lavington','A Lavington gallery house',8,'17:30',0,50,18,'clay-and-co',53,[hi('mic','Artist talk','20 minutes')]),
];

// Extra moods and categories on a few samples, so the demo shows how the filter map grows.
const EXTRA = { 'afrobeats-dim-lights':{moods:['Late night']}, 'long-table-sunday':{moods:['Social','Slow Sunday']},
  'founders-coffee':{moods:['Social']}, 'open-mic-cbd':{moods:['Social','Hidden gem']}, 'salsa-first-steps':{moods:['Social']},
  'rooftop-supper-club':{moods:['Date night']}, 'golden-hour-jazz':{moods:['Date night']},
  'vinyl-listening-night':{moods:['Hidden gem']}, 'family-market-day':{categories:['Markets']} };
for (const e of SAMPLE_EVENTS) for (const [k,v] of Object.entries(EXTRA[e.id] || {})) e[k] = [...e[k], ...v];

// Sample guests used by the organiser guest list.
export const SAMPLE_GUESTS = ['Amani K.','Baraka O.','Chao M.','Dalia H.','Imani W.','Jomo N.','Kerubo A.','Lulu S.','Makena T.','Omar F.','Pendo R.','Zawadi L.'];
