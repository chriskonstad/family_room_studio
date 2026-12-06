/*
 * Phone screens a played game rarely reaches, drawn and held to the same layout rules as
 * every played screen (see harness/phone.mjs).
 *
 * STREAK seats sixteen. A played game at that size reaches the full board only by luck,
 * and rarely the target sheet with fifteen names on it. These are the two crowded
 * screens: every line holding seven numbers, two modifiers and a second chance with the
 * widest names; and the "choose who gets it" sheet with everyone else eligible.
 */
const NAMES = ['Alexandra', 'Christopher', 'Emmanuelle', 'Bartholomew', 'Georgina',
               'Maximilian', 'Anastasia', 'Hal', 'Konstantin', 'Wilhelmina', 'Jo',
               'Evangeline', 'Montgomery', 'Persephone', 'Sebastian', 'Clementine'];
const EMOJIS = ['🦊', '🐙', '🐸', '🦉', '🐝', '🦄', '🐳', '🦁', '🐼', '🐨', '🐯', '🐰', '🦒', '🐧', '🦖', '🐞'];
const ids = NAMES.map((_, i) => 'p' + i);

const player = (id, i, line) => ({
  id, name: NAMES[i], emoji: EMOJIS[i], total: 188, status: 'active', lastRound: null,
  nums: [], mods: [], hasSave: false, bust: null, unique: 0, roundPts: 0, ...line
});
const full = { nums: [12, 11, 10, 9, 8, 7, 6], mods: [{ mod: 'x2' }, { mod: 'plus', v: 10 }],
               hasSave: true, unique: 7, roundPts: 156 };
const state = (over) => ({ t: 'state', s: {
  phase: 'playing', round: 9, banner: 'Christopher flips…', winner: null, resolving: false,
  ending: false, deckLeft: 7, discardLeft: 80, turn: 'p1', pending: null, ...over } });

export default [
  {
    name: 'sixteen full lines, the widest names',
    as: 'p1', players: 16,
    messages: [state({ players: ids.map((id, i) => player(id, i, i % 3 === 2
      ? { ...full, nums: [12, 11, 10, 9, 8, 7], unique: 6, status: 'busted', bust: 9, hasSave: false }
      : full)) })]
  },
  {
    name: 'sixteen at the table, choose who gets it',
    as: 'p1', players: 16,
    messages: [state({
      banner: 'Christopher drew Flip 3 — choosing a target…',
      pending: { chooserId: 'p1', action: 'triple', eligible: ids.slice() },
      players: ids.map((id, i) => player(id, i, { nums: [3, 5], unique: 2, roundPts: 8 }))
    })]
  }
];
