// "Smart" banners — a cover value like `smart:auto` that is worked out each time
// the page renders, so the banner follows the clock, the festival calendar, the
// person's team and their own milestones without anybody picking it daily.
//
// Stored value is only the mode (smart:auto | day | festival | team); the art
// is a normal preset from public/covers, found by key.

export const SMART_MODES = [
  { value: 'smart:auto', label: 'Auto', hint: 'Birthday and festival art, your team in office hours, time of day otherwise', recommended: true },
  { value: 'smart:photo', label: 'Auto · Real photos', hint: 'Same rules as Auto, with real photographs where we have them' },
  { value: 'smart:day', label: 'Follows the clock', hint: 'Morning, noon, evening, night' },
  { value: 'smart:festival', label: 'Festivals', hint: 'Festival art around holidays, else time of day' },
  { value: 'smart:team', label: 'My team', hint: 'Themed to your department' },
];

export const isSmart = (v) => typeof v === 'string' && v.startsWith('smart:');

const FESTIVALS = [
  [/tamil\s*new\s*year|puthandu|varusha\s*pirappu|chithirai/i, 'fest-tamilnewyear'],
  [/pongal|sankranti|thai\s*pongal/i, 'fest-pongal'],
  [/diwali|deepavali|deepawali/i, 'fest-diwali'],
  [/christmas|xmas/i, 'fest-christmas'],
  [/new\s*year/i, 'fest-newyear'],
  [/republic|independence/i, 'fest-tricolour'],
  [/ayudha|saraswati|navaratri|navratri|dussehra|dasara|vijayadashami|durga/i, 'fest-ayudha'],
  [/eid|ramzan|ramadan|bakri|bakrid/i, 'fest-eid'],
  [/\bholi\b/i, 'fest-holi'],
  [/women/i, 'fest-womens'],
  [/may\s*day|labou?r|workers/i, 'fest-mayday'],
];

const TEAMS = [
  [/software|developer|development|engineer|programm|\bqa\b|testing|full\s*stack|front\s*end|back\s*end/i, 'team-software'],
  [/data|analytic|\bbi\b|report|\bai\b|\bml\b/i, 'team-data'],
  [/\bit\b|infra|network|system|devops|support|security/i, 'team-it'],
  [/content|design|creative|writ|media|marketing|social|brand/i, 'team-content'],
  [/\bhr\b|human\s*resource|people|talent|recruit|admin|culture/i, 'people-network'],
];

const dayKey = (now) => {
  const h = now.getHours();
  if (h >= 5 && h < 11) return 'day-morning';
  if (h >= 11 && h < 16) return 'day-noon';
  if (h >= 16 && h < 19) return 'day-evening';
  return 'day-night';
};

const ymd = (v) => {
  const m = String(v || '').match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
};

/** Milestone for today, if any: birthday, joining anniversary, first week. */
export function milestoneToday(ctx) {
  const now = ctx.now || new Date();
  const dob = ymd(ctx.dateOfBirth);
  const j = ymd(ctx.joiningDate);
  if (dob && dob.m === now.getMonth() + 1 && dob.d === now.getDate()) {
    return { key: 'moment-birthday', badge: '🎂 Happy Birthday!' };
  }
  if (j) {
    const joined = new Date(j.y, j.m - 1, j.d);
    const days = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - joined) / 864e5);
    if (days >= 0 && days <= 7) return { key: 'moment-welcome', badge: '👋 Welcome to the team!' };
    if (j.m === now.getMonth() + 1 && j.d === now.getDate() && j.y < now.getFullYear()) {
      const yrs = now.getFullYear() - j.y;
      return { key: 'moment-anniversary', badge: `🏅 ${yrs} year${yrs > 1 ? 's' : ''} with us!` };
    }
  }
  return null;
}

/** A festival within two days (including today), from the holiday list. */
export function festivalNow(ctx) {
  const now = ctx.now || new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (const h of ctx.holidays || []) {
    if (!h || h.type === 'working_day') continue;
    const p = ymd(h.date);
    if (!p) continue;
    const n = Math.round((new Date(p.y, p.m - 1, p.d) - today) / 864e5);
    if (n < 0 || n > 2) continue;
    const hit = FESTIVALS.find(([re]) => re.test(h.name || ''));
    if (hit) return { key: hit[1], badge: null };
  }
  return null;
}

export function teamKey(ctx) {
  const text = `${ctx.department || ''} ${ctx.designation || ''}`;
  const hit = TEAMS.find(([re]) => re.test(text));
  return hit ? hit[1] : null;
}

/** → { key, badge } for a smart:* value. */
export function resolveSmart(mode, ctx = {}) {
  const now = ctx.now || new Date();
  const c = { ...ctx, now };
  const fallback = { key: dayKey(now), badge: null };
  switch (mode) {
    case 'day': return fallback;
    case 'festival': return festivalNow(c) || fallback;
    case 'team': { const k = teamKey(c); return k ? { key: k, badge: null } : fallback; }
    default: // auto
    { // birthday / festival first; then team art in office hours, time-of-day otherwise
      const h = now.getHours();
      const t = h >= 9 && h < 18 ? teamKey(c) : null;
      return milestoneToday(c) || festivalNow(c) || (t ? { key: t, badge: null } : null) || fallback;
    }
  }
}
