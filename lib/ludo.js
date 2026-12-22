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
const LOG_CAP=100; // state JSON is returned on every poll; log must not grow forever
function validState(state){ return !!state&&Array.isArray(state.pieces)&&
  state.pieces.length===2&&state.pieces.every(ps=>Array.isArray(ps)&&ps.length===4&&
    ps.every(x=>Number.isInteger(x)&&x>=-1&&x<=FINISH))&&
  (state.turn===0||state.turn===1)&&
  (state.dice===null||(Number.isInteger(state.dice)&&state.dice>=1&&state.dice<=6))&&
  (state.winner===null||state.winner===0||state.winner===1); }
function legalMoves(state, player, dice) {
  if (!validState(state)||(player!==0&&player!==1)||
      !Number.isInteger(dice)||dice<1||dice>6||state.winner !== null) return [];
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
  if (!validState(state)) throw new Error('corrupt game state');
  if (state.winner !== null) throw new Error('game over');
  if (state.dice !== null) throw new Error('already rolled — move first');
  const s = structuredClone(state);
  if (!Array.isArray(s.log)) s.log=[];
  const r = rng();
  if (typeof r!=='number'||!Number.isFinite(r)) throw new Error('bad dice roll');
  const dice = 1 + Math.min(5, Math.max(0, Math.floor(r * 6))); // rng()=1 is a 6, never a 7
  s.sixStreak = dice === 6 ? s.sixStreak + 1 : 0;
  if (s.sixStreak >= 3) {
    s.log.push(`Player ${s.turn + 1} rolled three sixes — turn forfeited.`);
    s.turn = 1 - s.turn; s.dice = null; s.sixStreak = 0;
    s.log=s.log.slice(-LOG_CAP);
    return { state: s, dice, moves: [], passed: true, forfeited: true };
  }
  const moves = legalMoves(s, s.turn, dice);
  if (moves.length === 0) {
    s.log.push(`Player ${s.turn + 1} rolled ${dice} — no legal move.`);
    s.turn = 1 - s.turn; s.dice = null; s.sixStreak = 0;
    s.log=s.log.slice(-LOG_CAP);
    return { state: s, dice, moves, passed: true, forfeited: false };
  }
  s.dice = dice;
  return { state: s, dice, moves, passed: false, forfeited: false };
}
// Move piece index for current player using state.dice.
function move(state, player, pieceIdx) {
  if (!validState(state)) throw new Error('corrupt game state');
  if (state.winner !== null) throw new Error('game over');
  if (player !== state.turn) throw new Error('not your turn');
  if (state.dice === null) throw new Error('roll first');
  const dice = state.dice;
  if (!legalMoves(state, player, dice).includes(pieceIdx)) throw new Error('illegal move');
  const s = structuredClone(state);
  if (!Array.isArray(s.log)) s.log=[];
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
  s.log=s.log.slice(-LOG_CAP);
  return { state: s, captured, extraTurn: extra && s.winner === null };
}
module.exports = { newGame, legalMoves, roll, move, absSquare, validState, SAFE, FINISH, STARTS, LOG_CAP };
