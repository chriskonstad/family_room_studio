/*
 * Phone screens a played game doesn't reach, drawn and held to the same layout rules as
 * every played screen (see harness/phone.mjs).
 *
 * A full (sixteen-seat) table with names wider than the harness's long roster, bidding and revealed:
 * the seat columns must ellipsize names rather than widen. The bug this guards was
 * Linux-only — CI's WebKit fonts are wider than macOS's, and a plain `1fr` column ran
 * the right-hand seats off a 375pt screen (macOS truncated in time), so the fix
 * (`minmax(0,1fr)`) is proven by CI's phone check; these states keep both layouts
 * honest on every machine for names longer than any the played games use.
 */
const NAMES = ['Wolfgang-Amadeus', 'Maximilianne W.', 'Bartholomew-Jo', 'Christopher M.',
               'Anastasia W.W.', 'Emmanuelle-Rose', 'Georgina Wray', 'MMMMMMMMMMMM',
               'Konstantin-Lee', 'Wilhelmina V.', 'Evangeline-Mae', 'Montgomery B.',
               'Persephone A.', 'Clementine-Jo', 'Sebastian D.D.', 'WWWWWWWWWWWW'];
const EMOJIS = ['🦊', '🐙', '🐸', '🦉', '🐝', '🦄', '🐳', '🦁', '🐼', '🐨', '🐰', '🦒', '🐧', '🐞', '🦖', '🐯'];
const ids = NAMES.map((_, i) => 'p' + i);
const each = (f) => Object.fromEntries(ids.map((id, i) => [id, f(id, i)]));

const view = (over) => ({
  phase: 'bidding', round: 1, names: each((id, i) => NAMES[i]), emojis: each((id, i) => EMOJIS[i]),
  order: ids.slice(), diceCount: each(() => 5), current: 'p1', lastBid: { qty: 24, face: 5 },
  lastBidder: 'p0', banner: 'Wolfgang-Amadeus bid 24 x 5. Maximilianne W. to bid or call.',
  totalDice: 80, loser: null, eliminated: [], reveal: null, ...over
});
/* Each phone is sent its own hand privately (before the table, as FR.mountGame does). */
const hand = (legalBids = []) => ({ t: 'private', p: { ownDice: [1, 3, 5, 5, 6], legalBids } });

export default [
  {
    name: 'sixteen wide names, bidding, your turn',
    as: 'p1', players: 16,
    messages: [hand([{ qty: 24, face: 6 }, { qty: 25, face: 2 }]), { t: 'state', s: view() }]
  },
  {
    name: 'sixteen wide names, the dice revealed',
    as: 'p1', players: 16,
    messages: [hand(), { t: 'state', s: view({
      phase: 'revealed', current: null, diceCount: each((id) => id === 'p0' ? 4 : 5),
      banner: 'Maximilianne W. caught the bluff. Wolfgang-Amadeus loses a die.',
      reveal: { challenger: 'p1', bid: { qty: 24, face: 5 }, actual: 19, bidWasTrue: false,
                dice: each(() => [1, 2, 4, 5, 6]) } }) }]
  }
];
