/* Thought for today — one short, positive line per calendar day.
 *
 * Picked by the local date, so it stays the same all day (every refresh, every
 * colleague) and changes at midnight. Lines with an author are well-documented
 * quotes; the rest are written for this app and carry no attribution. */

export const QUOTES = [
  { text: 'Well done is better than well said.', by: 'Benjamin Franklin' },
  { text: 'Small steps every day add up to big things.' },
  { text: 'The best way out is always through.', by: 'Robert Frost' },
  { text: 'Act as if what you do makes a difference. It does.', by: 'William James' },
  { text: 'Today is a fresh page. Write something good on it.' },
  { text: 'Nothing will work unless you do.', by: 'Maya Angelou' },
  { text: 'Alone we can do so little; together we can do so much.', by: 'Helen Keller' },
  { text: 'Progress, not perfection.' },
  { text: 'Do what you can, with what you have, where you are.', by: 'Theodore Roosevelt' },
  { text: 'Small deeds done are better than great deeds planned.', by: 'Peter Marshall' },
  { text: 'Great teams are built one kind word at a time.' },
  { text: 'You miss 100% of the shots you don’t take.', by: 'Wayne Gretzky' },
  { text: 'If you want to go far, go together.', by: 'African proverb' },
  { text: 'Focus on the step in front of you, not the whole staircase.' },
  { text: 'Be the reason someone smiles at work today.' },
  { text: 'Consistency beats intensity.' },
  { text: 'Every expert was once a beginner.' },
  { text: 'Start where you are. Use what you have. Do what you can.', by: 'Arthur Ashe' },
  { text: 'Done is better than perfect.' },
  { text: 'A little progress each day adds up to big results.' },
  { text: 'Celebrate small wins — they build big momentum.' },
  { text: 'Your attitude sets the tone for the whole day.' },
  { text: 'Curiosity is the engine of growth.' },
  { text: 'Ask for help early. Offer help often.' },
  { text: 'The secret of getting ahead is getting started.' },
  { text: 'Good work speaks for itself — let it.' },
  { text: 'Make today so good that yesterday gets jealous.' },
  { text: 'Hard work beats talent when talent doesn’t work hard.', by: 'Tim Notke' },
  { text: 'Rest is part of the work, not a break from it.' },
  { text: 'One focused hour beats a distracted day.' },
  { text: 'Kindness is free. Spend it generously.' },
];

const dayNumber = (d = new Date()) =>
  Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);

export function quoteForToday(d = new Date()) {
  return QUOTES[dayNumber(d) % QUOTES.length];
}
