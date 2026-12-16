import React from 'react';

/* ─────────────────────────────────────────────────────────────────────────
 *  HolidayArt — a small illustrated scene for each festival.
 *
 *  No network images: every scene is a gradient sky in the festival's own
 *  colours with its symbols floating gently in it, plus one line on what the
 *  day is and how it is celebrated. Matched on the holiday's name, so a
 *  holiday HR adds later still gets the closest scene (or a neutral one).
 * ──────────────────────────────────────────────────────────────────────── */

export const HOLIDAYS = [
  { keys: ['thiruvalluvar'], photo: 'thiruvalluvar', pos: 'center 60%', art: ['📜', '🌊', '🪷', '✨', '🌿'], sky: ['#5b86e5', '#36d1dc'],
    about: 'Thiruvalluvar Day — honours the poet-saint who wrote the Thirukkural, 1,330 couplets on virtue, wealth and love still quoted every day.' },
  { keys: ['uzhavar', 'kaanum', 'kanum', 'mattu', 'jallikattu'], photo: 'uzhavar', art: ['🐂', '🌾', '🚜', '☀️', '🌱'], sky: ['#f7971e', '#56ab2f'],
    about: 'Uzhavar Thirunal — the farmers’ day of Pongal. Cattle are bathed and decorated, and villages hold Jallikattu and family outings.' },
  { keys: ['election', 'polling', 'voting'], photo: 'election', art: ['🗳️', '☝️', '🇮🇳', '✅', '🏛️'], sky: ['#2193b0', '#6dd5ed'],
    about: 'Election Day — a paid holiday so everyone can vote. Carry your voter ID and get the ink mark on your finger!' },
  { keys: ['aadi perukku', 'aadi', 'perukku'], photo: 'aadiperukku', art: ['🌊', '🪔', '🌼', '🍚', '🙏'], sky: ['#1cb5e0', '#000851'],
    about: 'Aadi Perukku — thanksgiving to the rivers on the 18th day of Aadi. Families offer lamps, flowers and rice by the Kaveri and pray for prosperity.' },
  { keys: ['vijaya', 'navaratri', 'dussehra', 'dasara', 'golu'], photo: 'navaratri', art: ['🪆', '🪔', '🌼', '📚', '✨'], sky: ['#8e2de2', '#f0a35e'],
    about: 'Vijaya Dashami — the victory of good over evil that ends Navaratri. Golu dolls are displayed and children begin learning (Vidyarambham).' },
  { keys: ['pongal', 'sankranti'], photo: 'pongal', pos: 'center 78%', art: ['🍚', '🌾', '☀️', '🐄', '🎋'], sky: ['#f9d976', '#f39f86'],
    about: 'Tamil harvest festival — fresh rice is boiled in clay pots until it overflows, a sign of plenty. Homes are decorated with kolam and sugarcane.' },
  { keys: ['deepavali', 'diwali'], photo: 'diwali', art: ['🪔', '✨', '🎆', '🪔', '🍬'], sky: ['#3a1c71', '#d76d77'],
    about: 'Festival of lights — oil lamps line every doorway, families share sweets, wear new clothes and light up the night with crackers.' },
  { keys: ['christmas'], photo: 'christmas', art: ['🎄', '⭐', '🎁', '❄️', '🔔'], sky: ['#134e5e', '#71b280'],
    about: 'Celebrates the birth of Jesus — trees are decorated with lights and stars, carols are sung and gifts are exchanged.' },
  { keys: ['new year', 'newyear'], photo: 'newyear', art: ['🎆', '🥂', '🎉', '✨', '🎇'], sky: ['#141e30', '#5b4a9e'],
    about: 'The first day of the year — welcomed at midnight with fireworks, countdowns and resolutions for the months ahead.' },
  { keys: ['tamil new year', 'puthandu', 'vishu', 'ugadi'], photo: 'puthandu', art: ['🥭', '🌼', '🪷', '🍃', '🌸'], sky: ['#f6d365', '#fda085'],
    about: 'Tamil New Year (Puthandu) — homes wake to a tray of fruits, flowers and gold, mango-leaf garlands hang at the door and a festive meal is shared.' },
  { keys: ['republic'], photo: 'republic', art: ['FLAG', '🏛️', '🎖️', '🕊️', '✨'], sky: ['#ff9933', '#138808'],
    about: 'Marks the day India\'s Constitution came into force in 1950 — celebrated with the parade on Kartavya Path and flag hoisting across the country.' },
  { keys: ['independence'], photo: 'independence', art: ['FLAG', '🪁', '🕊️', '🎖️', '✨'], sky: ['#ff9933', '#138808'],
    about: 'India\'s independence in 1947 — the flag is hoisted at the Red Fort, schools hold cultural programmes and kites fill the sky.' },
  { keys: ['may day', 'labour', 'labor'], photo: 'mayday', art: ['🛠️', '✊', '🚩', '⚙️', '🌹'], sky: ['#cb2d3e', '#ef473a'],
    about: 'International Workers\' Day — honours the labour movement and the hard work of people everywhere.' },
  { keys: ['vinayagar', 'ganesh', 'ganesha'], photo: 'ganesh', art: ['🐘', '🌺', '🍡', '🪔', '🌼'], sky: ['#f7971e', '#ffd200'],
    about: 'Vinayagar Chathurthi — the birth of Lord Ganesha. Clay idols are brought home, kozhukattai (modak) is offered and the idol is immersed in water.' },
  { keys: ['gandhi'], photo: 'gandhi', art: ['👓', '🕊️', '🧵', '🌿', '🤍'], sky: ['#bdc3c7', '#6e8b74'],
    about: 'Gandhi Jayanti — the birthday of Mahatma Gandhi, remembered with prayer meetings, clean-up drives and a call for non-violence.' },
  { keys: ['ayutha', 'ayudha'], photo: 'ayudha', art: ['🛠️', '🌼', '📚', '🪔', '🍌'], sky: ['#8e2de2', '#f0a35e'],
    about: 'Ayutha Pooja — tools, vehicles and books are cleaned, decorated with sandal and flowers, and worshipped to thank them for the year\'s work.' },
  { keys: ['eid', 'ramzan', 'ramadan', 'bakrid'], photo: 'eid', art: ['🌙', '⭐', '🕌', '🍲', '✨'], sky: ['#0f2027', '#2c5364'],
    about: 'Eid — prayers at the mosque, new clothes, biryani and sweets shared with family, friends and neighbours.' },
  { keys: ['good friday', 'easter'], photo: 'goodfriday', art: ['✝️', '🕊️', '🌷', '🥚', '🌿'], sky: ['#536976', '#bbd2c5'],
    about: 'Good Friday — Christians remember the crucifixion of Jesus with prayer and quiet reflection.' },
  { keys: ['holi'], photo: 'holi', art: ['🎨', '💦', '🌈', '🌸', '💛'], sky: ['#fc466b', '#3f5efb'],
    about: 'Holi — the festival of colours, celebrated by throwing coloured powder and water, music and sweets.' },
  { keys: ['onam'], photo: 'onam', art: ['🌼', '🚣', '🍌', '🌺', '🐘'], sky: ['#56ab2f', '#f8e71c'],
    about: 'Onam — Kerala\'s harvest festival with flower carpets (pookalam), snake-boat races and the grand Onam sadya.' },
];

const FALLBACK = { art: ['🎉', '✨', '🌿', '🎈', '⭐'], sky: ['#2a2260', '#4f4880'], about: 'A company holiday — enjoy the day off with family and friends.' };

export function holidayInfo(name = '') {
  const n = String(name).toLowerCase();
  // longest key first, so "tamil new year" wins over "new year"
  const hits = HOLIDAYS.flatMap(h => h.keys.filter(k => n.includes(k)).map(k => ({ h, k })));
  hits.sort((a, b) => b.k.length - a.k.length);
  return hits[0]?.h || FALLBACK;
}

/* Drawn rather than an emoji — Windows shows the flag emoji as the letters "IN". */
function IndiaFlag({ w = 60 }) {
  const h = w * 2 / 3;
  return (
    <svg width={w} height={h + 6} viewBox="0 0 60 46" style={{ display: 'block' }}>
      <rect x="0" y="0" width="2" height="46" rx="1" fill="#6b4a2b" />
      <g transform="translate(2 1)">
        <rect width="56" height="13" fill="#FF9933" rx="1.5" />
        <rect y="13" width="56" height="13" fill="#ffffff" />
        <rect y="26" width="56" height="13" fill="#138808" rx="1.5" />
        <circle cx="28" cy="19.5" r="5" fill="none" stroke="#000080" strokeWidth="1" />
        {Array.from({ length: 12 }).map((_, i) => <line key={i} x1="28" y1="19.5" x2="28" y2="14.5" stroke="#000080" strokeWidth=".5" transform={`rotate(${i * 30} 28 19.5)`} />)}
      </g>
    </svg>
  );
}

/* The scene. `size` = 'card' (wide banner) or 'hero' (tall square). */
export default function HolidayArt({ name, faded = false, className = '', size = 'card' }) {
  const info = holidayInfo(name);
  const [a, b] = info.sky;
  const big = size === 'hero';
  const spots = big
    ? [[50, 52, 64, 0], [18, 28, 30, 1.2], [80, 24, 34, .6], [22, 80, 26, 1.8], [82, 78, 28, 2.4]]
    : [[50, 55, 40, 0], [14, 34, 20, 1.2], [86, 30, 22, .6], [30, 82, 16, 1.8], [72, 84, 17, 2.4]];
  return (
    <div className={`relative overflow-hidden ${className}`}
      style={{ background: `radial-gradient(120% 90% at 30% 10%, ${a}, ${b})`, filter: faded ? 'grayscale(.55) opacity(.75)' : 'none' }}>
      {info.photo && (
        <img src={`/holidays/${info.photo}.jpg`} alt={name} loading="lazy" draggable={false}
          style={{ objectPosition: info.pos || "center" }} className="absolute inset-0 w-full h-full object-cover hol-kenburns" title="Photo: Wikimedia Commons (free licence — see /holidays/credits.json)"
          onError={e => { e.currentTarget.style.display = 'none'; }} />
      )}
      {info.photo ? <span className="absolute inset-0 bg-gradient-to-t from-black/45 via-black/5 to-transparent" /> : <>
      {/* soft light + sparkle field */}
      <span className="absolute -top-1/3 -left-1/4 w-3/4 h-3/4 rounded-full bg-white/20 blur-2xl" />
      <span className="absolute inset-0 opacity-30" style={{ backgroundImage: 'radial-gradient(rgba(255,255,255,.7) 1px, transparent 1.4px)', backgroundSize: '18px 18px' }} />
      {info.art.map((e, i) => {
        const [x, y, s, d] = spots[i % spots.length];
        return (
          <span key={i} className="hol-float absolute select-none"
            style={{ left: `${x}%`, top: `${y}%`, fontSize: s, animationDelay: `${d}s`, transform: 'translate(-50%,-50%)',
              filter: i === 0 ? 'drop-shadow(0 8px 14px rgba(0,0,0,.28))' : 'drop-shadow(0 4px 8px rgba(0,0,0,.2))', opacity: i === 0 ? 1 : .9 }}>
            {e === 'FLAG' ? <IndiaFlag w={s * 1.5} /> : e}
          </span>
        );
      })}
      <span className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/20 to-transparent" />
      </>}
    </div>
  );
}
