/*
 * Screen frames a quick played run may not hit at full capacity: a 16-player
 * tally with per-round + total scores and live re-ranking, and game over with
 * confetti in flight. Held to the same fit/overlap rules at all six shapes.
 */
const NAMES = [
  'Christopher', 'Alexandria', 'Bartholomew', 'Genevieve',
  'Sebastian', 'Evangeline', 'Nathaniel', 'Josephine',
  'Maximilian', 'Penelope', 'Theodore', 'Valentina',
  'Benjamin', 'Gabrielle', 'Harrison', 'Madeleine'
];
const EMOJIS = ['🦊','🐙','🐢','🦉','🐸','🦁','🐨','🦄','🐼','🦩','🐧','🐝','🐳','🦔','🐰','🐯'];
const SEATS = NAMES.map((_, i) => 'p' + i);
const names = Object.fromEntries(SEATS.map((id, i) => [id, NAMES[i]]));
const emojis = Object.fromEntries(SEATS.map((id, i) => [id, EMOJIS[i]]));
const counts = Object.fromEntries(SEATS.map((id, i) => [id, (i * 5 + 3) % 19]));
const done = Object.fromEntries(SEATS.map((id, i) => [id, i % 3 === 0]));
const points = Object.fromEntries(SEATS.map((id, i) => [id, ((i * 11 + 7) % 34)]));
const totals = Object.fromEntries(SEATS.map((id, i) => [id, 40 + ((i * 23 + 13) % 95)]));

const PALETTE = {
  glow: '#1d4d33', bg1: '#10331f', bg2: '#0c2a19',
  panel: '#19402a', line: '#2b6340',
  text: '#f2f8ee', muted: '#9dc0a6',
  accent: '#f6c854', accentLit: '#fff0bd',
  good: '#76dd9a', bad: '#ff6f6f',
  tile: '#f7efdd', tileInk: '#10331f',
  spark: '#ff6f6f'
};

const BASE = {
  round: 2, rounds: 3, names, emojis, seats: SEATS, counts, done,
  grid: ['s','t','a','r','n','o','e','l','c','a','r','d','b','e','l','l'],
  possible: 180, theme: 'christmas', themeOnGrid: 9,
  themeName: 'Christmas', themeEmoji: '🎄', palette: PALETTE,
  themeBonus: 2, themeChoices: null, secondsLeft: 5,
  totals, points, revealed: 2, totalRows: 24, unique: 2,
  rows: [
    { w: 'star', pts: 1, value: 2, dup: true, theme: true, by: ['p0', 'p4'] },
    { w: 'snowflake', pts: 11, value: 44, dup: false, theme: true, by: ['p11'] }
  ]
};

export default [
  { name: '16-player tally with round scores and live ranking', payload: { t: 'state', s: { ...BASE, phase: 'tally' } } },
  { name: '16-player game over', payload: { t: 'state', s: { ...BASE, phase: 'gameOver' } } }
];
