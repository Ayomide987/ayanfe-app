// Ayanfe Ludo — server-authoritative rules engine (pure, unit-tested).
// House rules (documented in README):
//  - 2 players, 4 pieces each. Roll a 6 to leave base.
//  - Progress per piece: -1 base, 0..50 shared track, 51..55 home column, 56 finished (exact roll).
//  - Landing on an opponent on a non-safe square captures them back to base.
//  - Safe squares (absolute): both starts (0, 26) and stars (8, 21, 34, 47).
//  - Extra turn on rolling 6, capturing, or bringing a piece home.
//  - Three consecutive sixes forfeit the turn (classic anti-abuse rule).
//  - First to bring all 4 pieces home wins.
const STARTS = [0, 26];
const SAFE = new Set([0, 8, 21, 34, 26, 47]);
const FINISH = 56;

function newGame() {
  return { pieces: [[-1,-1,-1,-1],[-1,-1,-1,-1]], turn: 0, dice: null, sixStreak: 0, winner: null, log: [] };
}
function absSquare(player, progress) {
  if (progress < 0 || progress > 50) return null;
  return (STARTS[player] + progress) % 52;
}
function legalMoves(state, player, dice) {
  if (state.winner !== null || dice == null) return [];
  const moves = [];
  state.pieces[player].forEach((p, i) => {
    if (p === FINISH) return;
    if (p === -1) { if (dice === 6) moves.push(i); return; }
    if (p + dice <= FINISH) moves.push(i);
  });
  return moves;
}
// Roll: mutates a copy, returns {state, dice, moves, passed, forfeited}
function roll(state, rng = Math.random) {
  if (state.winner !== null) throw new Error('game over');
  if (state.dice !== null) throw new Error('already rolled — move first');
  const s = structuredClone(state);
  const dice = 1 + Math.floor(rng() * 6);
  s.sixStreak = dice === 6 ? s.sixStreak + 1 : 0;
  if (s.sixStreak >= 3) {
    s.log.push(`Player ${s.turn + 1} rolled three sixes — turn forfeited.`);
    s.turn = 1 - s.turn; s.dice = null; s.sixStreak = 0;
    return { state: s, dice, moves: [], passed: true, forfeited: true };
  }
  const moves = legalMoves(s, s.turn, dice);
  if (moves.length === 0) {
    s.log.push(`Player ${s.turn + 1} rolled ${dice} — no legal move.`);
    s.turn = 1 - s.turn; s.dice = null; s.sixStreak = 0;
    return { state: s, dice, moves, passed: true, forfeited: false };
  }
  s.dice = dice;
  return { state: s, dice, moves, passed: false, forfeited: false };
}
// Move piece index for current player using state.dice.
function move(state, player, pieceIdx) {
  if (state.winner !== null) throw new Error('game over');
  if (player !== state.turn) throw new Error('not your turn');
  if (state.dice === null) throw new Error('roll first');
  const dice = state.dice;
  if (!legalMoves(state, player, dice).includes(pieceIdx)) throw new Error('illegal move');
  const s = structuredClone(state);
  const from = s.pieces[player][pieceIdx];
  const to = from === -1 ? 0 : from + dice;
  s.pieces[player][pieceIdx] = to;
  let captured = [], extra = dice === 6;
  const abs = absSquare(player, to);
  if (abs !== null && !SAFE.has(abs)) {
    const opp = 1 - player;
    s.pieces[opp].forEach((p, i) => {
      if (absSquare(opp, p) === abs) { s.pieces[opp][i] = -1; captured.push(i); }
    });
    if (captured.length) extra = true;
  }
  if (to === FINISH) extra = true;
  s.log.push(`Player ${player + 1} moved piece ${pieceIdx + 1} ${from === -1 ? 'out of base' : `to ${to}`}${captured.length ? ` and captured ${captured.length}!` : ''}`);
  s.dice = null;
  if (s.pieces[player].every(p => p === FINISH)) { s.winner = player; s.log.push(`Player ${player + 1} wins!`); }
  else if (!extra) { s.turn = 1 - s.turn; s.sixStreak = 0; }
  return { state: s, captured, extraTurn: extra && s.winner === null };
}
module.exports = { newGame, legalMoves, roll, move, absSquare, SAFE, FINISH, STARTS };
