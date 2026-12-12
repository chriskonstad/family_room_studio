/*
 * TV frames a played game doesn't reach in screen.mjs's run (see harness/screen.mjs):
 * the end of a sixteen-seat game, held to the same layout rules as every played frame.
 * The winner's celebration is the frame that most often breaks a layout — confetti in
 * flight — and a played game at sixteen takes longer than the screen check plays.
 */
const NAMES = ['Wolfgang-Amadeus', 'Maximilianne W.', 'Bartholomew-Jo', 'Christopher M.',
               'Anastasia W.W.', 'Emmanuelle-Rose', 'Georgina Wray', 'MMMMMMMMMMMM',
               'Konstantin-Lee', 'Wilhelmina V.', 'Evangeline-Mae', 'Montgomery B.',
               'Persephone A.', 'Clementine-Jo', 'Sebastian D.D.', 'WWWWWWWWWWWW'];
const EMOJIS = ['🦊', '🐙', '🐸', '🦉', '🐝', '🦄', '🐳', '🦁', '🐼', '🐨', '🐰', '🦒', '🐧', '🐞', '🦖', '🐯'];
const ids = NAMES.map((_, i) => 'p' + i);
const each = (f) => Object.fromEntries(ids.map((id, i) => [id, f(id, i)]));
const base = {
  round: 61, names: each((id, i) => NAMES[i]), emojis: each((id, i) => EMOJIS[i]), order: ids.slice(),
  current: null, lastBid: { qty: 2, face: 3 }, lastBidder: 'p7', totalDice: 2, eliminated: ids.slice(1)
};

export default [
  {
    name: 'sixteen seats, the bluff that ends it',
    payload: { t: 'state', s: { ...base, phase: 'gameOver',
      diceCount: each((id) => id === 'p0' ? 2 : 0), loser: 'p7',
      banner: 'Wolfgang-Amadeus caught the bluff. MMMMMMMMMMMM loses a die.',
      reveal: { challenger: 'p0', bid: { qty: 2, face: 3 }, actual: 1, bidWasTrue: false,
                dice: each((id) => id === 'p0' ? [1, 5] : id === 'p7' ? [6] : []) } } }
  },
  {
    name: 'sixteen seats, opening bid, every cup full',
    payload: { t: 'state', s: { ...base, phase: 'bidding', round: 1, totalDice: 80, eliminated: [],
      diceCount: each(() => 5), current: 'p15', lastBid: null, lastBidder: null, loser: null, reveal: null,
      banner: 'Round 1: WWWWWWWWWWWW opens the bidding' } }
  }
];
