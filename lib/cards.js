// Shed & Spark — Ayanfe's own shedding card game for two (pure, tested).
// Original name, suits and design; not affiliated with any existing card game.
// Rules: 52 cards, 6 each. Match the top card's suit or number, or play a
// Spark (wild) and name the suit. 1 = play again, 2 = partner picks 2,
// 5 = partner picks 3 (pick cards stack: answer a pick with a 2 or 5 to pass
// a bigger pick back, or draw the total and lose the turn), 8 = partner
// skips (you play again), 14 = Market: partner draws 1, you play again.
// No play? Draw 1 and the turn passes. First to empty their hand wins;
// score is the value left in the partner's hand (Spark = 20).
const SUITS = ['arch', 'star', 'moon', 'heart'];
const NUMBERS = [1, 2, 3, 4, 5, 7, 8, 10, 11, 12, 13, 14];
const PLAIN = new Set([3, 4, 7, 10, 11, 12, 13]);
const LOG_CAP = 100;

function buildDeck() {
  const deck = [];
  for (const suit of SUITS) for (const n of NUMBERS) deck.push({ id: `${suit}-${n}`, suit, n });
  for (let i = 1; i <= 4; i++) deck.push({ id: `spark-${i}`, suit: 'spark', n: 20 });
  return deck;
}
function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) {
    const r = rng(); if (typeof r !== 'number' || !Number.isFinite(r)) throw new Error('bad shuffle');
    const j = Math.min(i, Math.max(0, Math.floor(r * (i + 1))));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function newGame(rng = Math.random, firstTurn = 0) {
  const deck = shuffle(buildDeck(), rng);
  const hands = [[], []];
  for (let k = 0; k < 6; k++) { hands[0].push(deck.pop()); hands[1].push(deck.pop()); }
  // Opening discard is always a plain card so nobody starts under a pick.
  let idx = deck.findIndex(c => PLAIN.has(c.n));
  if (idx < 0) idx = 0;
  const [top] = deck.splice(idx, 1);
  return { hands, deck, discard: [top], turn: firstTurn === 1 ? 1 : 0,
    activeSuit: top.suit, pendingDraw: 0, winner: null,
    log: [`First card: ${label(top)}. Player ${(firstTurn === 1 ? 1 : 0) + 1} to play.`] };
}
function label(card) {
  if (!card) return '—';
  if (card.suit === 'spark') return 'Spark';
  return `${card.n} of ${card.suit}s`;
}
function cardValue(card) { return card.suit === 'spark' ? 20 : card.n; }
function handValue(hand) { return hand.reduce((a, c) => a + cardValue(c), 0); }

function validCard(c) {
  if (!c || typeof c !== 'object') return false;
  if (c.suit === 'spark') return c.n === 20 && /^spark-[1-4]$/.test(c.id || '');
  return SUITS.includes(c.suit) && NUMBERS.includes(c.n) && c.id === `${c.suit}-${c.n}`;
}
function validState(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return false;
  if (!Array.isArray(s.hands) || s.hands.length !== 2 || !s.hands.every(Array.isArray)) return false;
  if (!Array.isArray(s.deck) || !Array.isArray(s.discard) || !s.discard.length) return false;
  const all = [...s.hands[0], ...s.hands[1], ...s.deck, ...s.discard];
  if (all.length > 52 || !all.every(validCard)) return false;
  if (new Set(all.map(c => c.id)).size !== all.length) return false;
  if (s.turn !== 0 && s.turn !== 1) return false;
  if (!SUITS.includes(s.activeSuit)) return false;
  if (!Number.isInteger(s.pendingDraw) || s.pendingDraw < 0 || s.pendingDraw > 40) return false;
  if (s.log !== undefined && !Array.isArray(s.log)) return false;
  const empty = s.hands.map(h => h.length === 0);
  if (s.winner === null) return !empty[0] && !empty[1];
  if (s.winner !== 0 && s.winner !== 1) return false;
  return empty[s.winner] && !empty[1 - s.winner] || (empty[s.winner] && s.conceded === true);
}
function clone(s) {
  return { hands: s.hands.map(h => h.map(c => ({ ...c }))),
    deck: s.deck.map(c => ({ ...c })), discard: s.discard.map(c => ({ ...c })),
    turn: s.turn, activeSuit: s.activeSuit, pendingDraw: s.pendingDraw,
    winner: s.winner, conceded: s.conceded === true,
    log: Array.isArray(s.log) ? s.log.slice(-LOG_CAP).map(x => String(x).slice(0, 300)) : [] };
}
function top(s) { return s.discard[s.discard.length - 1]; }
function playable(s, card) {
  if (s.pendingDraw > 0) return card.n === 2 || card.n === 5;
  return card.suit === 'spark' || card.suit === s.activeSuit || card.n === top(s).n;
}
function legalCards(s, player) {
  if (!validState(s) || s.winner !== null || player !== s.turn) return [];
  return s.hands[player].filter(c => playable(s, c)).map(c => c.id);
}
function drawInto(s, player, count, rng) {
  let drawn = 0;
  while (drawn < count) {
    if (!s.deck.length) { // recycle discard pile under the top card
      if (s.discard.length <= 1) break;
      const keep = s.discard.pop();
      s.deck = shuffle(s.discard, rng); s.discard = [keep];
      s.log.push('Discard pile shuffled back into the deck.');
    }
    s.hands[player].push(s.deck.pop()); drawn++;
  }
  return drawn;
}
function play(state, player, cardId, chosenSuit, rng = Math.random) {
  if (!validState(state)) throw new Error('corrupt game state');
  if (state.winner !== null) throw new Error('game over');
  if (player !== state.turn) throw new Error('not your turn');
  const s = clone(state);
  const idx = s.hands[player].findIndex(c => c.id === cardId);
  if (idx < 0) throw new Error('that card is not in your hand');
  const card = s.hands[player][idx];
  if (!playable(s, card))
    throw new Error(s.pendingDraw > 0
      ? `Answer the pick with a 2 or 5, or draw ${s.pendingDraw}.`
      : `Match ${s.activeSuit}s or ${top(s).n}, or play a Spark.`);
  if (card.suit === 'spark' && !SUITS.includes(chosenSuit))
    throw new Error('Name the suit for your Spark: arch, star, moon or heart.');
  s.hands[player].splice(idx, 1);
  s.discard.push(card);
  s.activeSuit = card.suit === 'spark' ? chosenSuit : card.suit;
  const opp = 1 - player;
  let note = `Player ${player + 1} played ${label(card)}${card.suit === 'spark' ? ` — ${chosenSuit}s now` : ''}.`;
  if (s.hands[player].length === 0) {
    s.winner = player; s.pendingDraw = 0;
    s.log.push(note, `Player ${player + 1} shed the last card and wins!`);
    s.log = s.log.slice(-LOG_CAP);
    return { state: s, card, effect: 'win' };
  }
  let effect = 'none', again = false;
  if (card.n === 2) { s.pendingDraw += 2; effect = 'pick2'; }
  else if (card.n === 5) { s.pendingDraw += 3; effect = 'pick3'; }
  else if (card.n === 1) { again = true; effect = 'again'; }
  else if (card.n === 8) { again = true; effect = 'skip'; }
  else if (card.n === 14) {
    const got = drawInto(s, opp, 1, rng);
    again = true; effect = 'market';
    note += ` Market — Player ${opp + 1} draws ${got}.`;
  }
  if (s.pendingDraw > 0 && (card.n === 2 || card.n === 5))
    note += ` Pick ${s.pendingDraw} is waiting.`;
  s.log.push(note);
  if (!again) s.turn = opp;
  else s.log.push(`Player ${player + 1} plays again.`);
  s.log = s.log.slice(-LOG_CAP);
  return { state: s, card, effect };
}
function draw(state, player, rng = Math.random) {
  if (!validState(state)) throw new Error('corrupt game state');
  if (state.winner !== null) throw new Error('game over');
  if (player !== state.turn) throw new Error('not your turn');
  const s = clone(state);
  const count = s.pendingDraw > 0 ? s.pendingDraw : 1;
  const got = drawInto(s, player, count, rng);
  s.pendingDraw = 0;
  s.log.push(`Player ${player + 1} drew ${got} card${got === 1 ? '' : 's'}.`);
  s.turn = 1 - player;
  s.log = s.log.slice(-LOG_CAP);
  return { state: s, drawn: got };
}
function concede(state, player) {
  if (!validState(state)) throw new Error('corrupt game state');
  if (state.winner !== null) throw new Error('game over');
  if (player !== 0 && player !== 1) throw new Error('not a player');
  const s = clone(state);
  s.winner = 1 - player; s.conceded = true; s.pendingDraw = 0;
  s.log.push(`Player ${player + 1} conceded. Player ${s.winner + 1} wins.`);
  return { state: s };
}
function scoreOf(s) {
  return { handCounts: s.hands.map(h => h.length),
    handValues: s.hands.map(handValue),
    points: s.winner === null ? [0, 0]
      : s.winner === 0 ? [handValue(s.hands[1]), 0] : [0, handValue(s.hands[0])] };
}
module.exports = { SUITS, NUMBERS, buildDeck, newGame, validState, legalCards,
  playable, play, draw, concede, label, cardValue, handValue, scoreOf, top };
