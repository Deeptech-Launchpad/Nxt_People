/* What the colleague on the sign-in screen says. One is picked at random on
 * every visit and they keep coming while the page is open.
 *   tip    — something this portal really does
 *   learn  — a small, well-known workplace habit worth knowing
 *   quote  — attributed
 * Keep each under ~110 characters so it fits the bubble. */
export const LOGIN_MESSAGES = [
  // Portal tips (all real features of this app)
  { kind: 'tip', text: 'Press Ctrl + K anywhere to search people or jump to any page.' },
  { kind: 'tip', text: 'Forgot to punch? Raise a regularization from Attendance — your manager approves it.' },
  { kind: 'tip', text: 'Need a couple of hours off? Apply a Permission instead of a half-day leave.' },
  { kind: 'tip', text: 'Managers can approve requests right from the bell — no need to open Approvals.' },
  { kind: 'tip', text: 'My Requests shows every request you raised and who has it right now.' },
  { kind: 'tip', text: 'Worked on a holiday? Claim it as a comp-off and use it later as leave.' },
  { kind: 'tip', text: 'Your Home banner is yours — change the cover image to anything you like.' },
  { kind: 'tip', text: 'The Team Calendar shows who is off this month before you plan your own leave.' },
  { kind: 'tip', text: 'Working from home today? Send a WFH request so your attendance counts.' },
  { kind: 'tip', text: 'Spotted something confusing? Use “Give feedback” at the bottom of any page.' },
  { kind: 'tip', text: 'Holidays are listed under Leave → Holidays. Plan long weekends early!' },
  { kind: 'tip', text: 'Your payslips and tax declaration live together under My Payroll.' },
  { kind: 'tip', text: 'Check out at the end of the day — an open session leaves your hours uncounted.' },
  { kind: 'tip', text: 'Need an HR letter? Request it from Services and track it in My Requests.' },
  { kind: 'tip', text: 'Approvers: tick several requests and approve them together in one go.' },
  { kind: 'tip', text: 'The Org Chart shows who reports to whom — handy on your first week.' },

  // Learn something
  { kind: 'learn', text: 'The 20-20-20 rule: every 20 minutes, look at something 20 feet away for 20 seconds.' },
  { kind: 'learn', text: 'Pomodoro: 25 minutes of focus, a 5 minute break. After four rounds, take a longer one.' },
  { kind: 'learn', text: 'Write tomorrow’s top three tasks before you log off. Mornings start faster.' },
  { kind: 'learn', text: 'The two-minute rule: if a task takes under two minutes, do it now.' },
  { kind: 'learn', text: 'Eisenhower box: do urgent+important, plan important, delegate urgent, drop the rest.' },
  { kind: 'learn', text: 'Stand up and stretch once an hour — your back and your focus will thank you.' },
  { kind: 'learn', text: 'Keep a water bottle on your desk. Even mild dehydration dulls concentration.' },
  { kind: 'learn', text: 'In meetings, end with: who does what, by when. Ten seconds that save a week.' },
  { kind: 'learn', text: 'Batch your email: check it at set times instead of all day long.' },
  { kind: 'learn', text: 'When giving feedback, describe the situation, the behaviour and its impact.' },
  { kind: 'learn', text: 'Learning a little every day beats cramming. Ten minutes daily adds up to 60 hours a year.' },
  { kind: 'learn', text: 'Single-tasking is faster: switching between tasks costs time to refocus each time.' },
  { kind: 'learn', text: 'Before a hard conversation, write down the one outcome you want from it.' },
  { kind: 'learn', text: 'Say thank you specifically: “thanks for X, it helped with Y” lands far better.' },
  { kind: 'learn', text: 'Use a strong password manager and never reuse your work password elsewhere.' },
  { kind: 'learn', text: 'Unsure about an email link? Hover to check the real address before you click.' },

  // Quotes
  { kind: 'quote', text: 'Alone we can do so little; together we can do so much.', by: 'Helen Keller' },
  { kind: 'quote', text: 'The secret of getting ahead is getting started.', by: 'Mark Twain' },
  { kind: 'quote', text: 'Quality is not an act, it is a habit.', by: 'Aristotle' },
  { kind: 'quote', text: 'Do what you can, with what you have, where you are.', by: 'Theodore Roosevelt' },
  { kind: 'quote', text: 'The best way to predict the future is to create it.', by: 'Peter Drucker' },
  { kind: 'quote', text: 'Act as if what you do makes a difference. It does.', by: 'William James' },
  { kind: 'quote', text: 'Coming together is a beginning; working together is success.', by: 'Henry Ford' },
  { kind: 'quote', text: 'Great things are done by a series of small things brought together.', by: 'Vincent van Gogh' },
  { kind: 'quote', text: 'It always seems impossible until it’s done.', by: 'Nelson Mandela' },
  { kind: 'quote', text: 'Well done is better than well said.', by: 'Benjamin Franklin' },
  { kind: 'quote', text: 'Learning never exhausts the mind.', by: 'Leonardo da Vinci' },
  { kind: 'quote', text: 'You don’t have to be great to start, but you have to start to be great.', by: 'Zig Ziglar' },
  { kind: 'quote', text: 'Talent wins games, but teamwork wins championships.', by: 'Michael Jordan' },
  { kind: 'quote', text: 'Believe you can and you’re halfway there.', by: 'Theodore Roosevelt' },
  { kind: 'quote', text: 'Small steps today, a stronger tomorrow.', by: 'AltiusNxt' },
  { kind: 'quote', text: 'People are the power behind progress.', by: 'AltiusNxt' },
];

export const KIND_LABEL = { tip: '💡 Portal tip', learn: '📚 Learn something', quote: '✨ Thought for today' };
