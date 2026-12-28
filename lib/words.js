// Word Arch — Ayanfe's own tile-word game for two (pure, tested).
// Original name and 11x11 board; dictionary validation uses the open
// an-array-of-english-words list (274,937 words). Rules: 7 tiles each,
// first word covers the centre arch, every word formed must be in the
// dictionary, premium squares count only for newly placed tiles, using
// all 7 tiles in one play earns +35. Pass or exchange tiles to skip a
// turn; six scoreless turns in a row end the game. When the bag is empty
// and a player plays their last tile, the partner's leftover tile value
// moves to the finisher. Highest score wins; a tie is an honest draw.
const SIZE = 11, CENTRE = 5, RACK = 7, BINGO = 35, LOG_CAP = 100;
const VALUES = { a:1,b:3,c:3,d:2,e:1,f:4,g:2,h:4,i:1,j:8,k:5,l:1,m:3,n:1,o:1,
  p:3,q:10,r:1,s:1,t:1,u:1,v:4,w:4,x:8,y:4,z:10 };
const BAG_COUNTS = { a:8,b:2,c:2,d:3,e:10,f:2,g:3,h:2,i:8,j:1,k:1,l:4,m:2,
  n:6,o:7,p:2,q:1,r:6,s:4,t:6,u:4,v:2,w:2,x:1,y:2,z:1,'?':2 }; // 94 tiles
let DICT = null;
function dictionary() {
  if (!DICT) {
    const words = require('an-array-of-english-words');
    DICT = new Set(words.filter(w => /^[a-z]{2,11}$/.test(w)));
  }
  return DICT;
}
function isWord(w) { return typeof w === 'string' && dictionary().has(w.toLowerCase()); }

// Premium layout, symmetric. TW triple word, DW double word (centre too),
// TL triple letter, DL double letter.
const PREMIUM = (() => {
  const map = {};
  const put = (kind, cells) => cells.forEach(([r, c]) => { map[r + ',' + c] = kind; });
  put('TW', [[0,0],[0,5],[0,10],[5,0],[5,10],[10,0],[10,5],[10,10]]);
  put('DW', [[1,1],[2,2],[3,3],[4,4],[6,6],[7,7],[8,8],[9,9],
             [1,9],[2,8],[3,7],[4,6],[6,4],[7,3],[8,2],[9,1],[5,5]]);
  put('TL', [[1,5],[5,1],[5,9],[9,5],[3,5],[5,3],[5,7],[7,5]]);
  put('DL', [[0,3],[0,7],[3,0],[3,10],[7,0],[7,10],[10,3],[10,7],
             [2,5],[5,2],[5,8],[8,5],[4,1],[1,4],[1,6],[6,1],[9,4],[4,9],[9,6],[6,9]]);
  return map;
})();

function buildBag() {
  const bag = [];
  for (const [letter, n] of Object.entries(BAG_COUNTS))
    for (let i = 0; i < n; i++) bag.push(letter);
  return bag;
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
  const bag = shuffle(buildBag(), rng);
  const racks = [bag.splice(0, RACK), bag.splice(0, RACK)];
  return { board: Array.from({ length: SIZE }, () => Array(SIZE).fill(null)),
    racks, bag, scores: [0, 0], turn: firstTurn === 1 ? 1 : 0,
    winner: null, scoreless: 0, moves: 0, lastMove: null,
    log: [`Player ${(firstTurn === 1 ? 1 : 0) + 1} opens — first word covers the centre arch.`] };
}
function validTile(t) { return t === '?' || (typeof t === 'string' && /^[a-z]$/.test(t)); }
function validState(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return false;
  if (!Array.isArray(s.board) || s.board.length !== SIZE ||
      !s.board.every(row => Array.isArray(row) && row.length === SIZE &&
        row.every(cell => cell === null ||
          (cell && /^[a-z]$/.test(cell.l || '') && typeof cell.blank === 'boolean')))) return false;
  if (!Array.isArray(s.racks) || s.racks.length !== 2 ||
      !s.racks.every(r => Array.isArray(r) && r.length <= RACK && r.every(validTile))) return false;
  if (!Array.isArray(s.bag) || s.bag.length > 94 || !s.bag.every(validTile)) return false;
  if (!Array.isArray(s.scores) || s.scores.length !== 2 ||
      !s.scores.every(x => Number.isInteger(x) && x >= -200 && x <= 2000)) return false;
  if (s.turn !== 0 && s.turn !== 1) return false;
  if (!Number.isInteger(s.scoreless) || s.scoreless < 0 || s.scoreless > 6) return false;
  if (s.log !== undefined && !Array.isArray(s.log)) return false;
  if (s.winner === null) return true;
  return s.winner === 0 || s.winner === 1 || s.winner === 'draw';
}
function clone(s) {
  return { board: s.board.map(row => row.map(c => c ? { ...c } : null)),
    racks: s.racks.map(r => [...r]), bag: [...s.bag], scores: [...s.scores],
    turn: s.turn, winner: s.winner, scoreless: s.scoreless,
    moves: Number.isInteger(s.moves) ? s.moves : 0,
    lastMove: s.lastMove && typeof s.lastMove === 'object' ? { ...s.lastMove } : null,
    conceded: s.conceded === true,
    log: Array.isArray(s.log) ? s.log.slice(-LOG_CAP).map(x => String(x).slice(0, 300)) : [] };
}
function rackValue(rack) { return rack.reduce((a, t) => a + (VALUES[t] || 0), 0); }
function boardEmpty(s) { return s.board.every(row => row.every(c => !c)); }

// placements: [{r,c,letter,blank}] — letter is the face shown; blank=true
// spends a '?' tile. Returns {state, words:[{word,score}], score, bingo}.
function play(state, player, placements, rng = Math.random) {
  if (!validState(state)) throw new Error('corrupt game state');
  if (state.winner !== null) throw new Error('game over');
  if (player !== state.turn) throw new Error('not your turn');
  if (!Array.isArray(placements) || !placements.length || placements.length > RACK)
    throw new Error('Place at least one tile.');
  const s = clone(state);
  const seen = new Set();
  for (const p of placements) {
    if (!p || !Number.isInteger(p.r) || !Number.isInteger(p.c) ||
        p.r < 0 || p.r >= SIZE || p.c < 0 || p.c >= SIZE)
      throw new Error('A tile is off the board.');
    if (!/^[a-z]$/.test(p.letter || '')) throw new Error('Tiles are single letters a-z.');
    const key = p.r + ',' + p.c;
    if (seen.has(key)) throw new Error('Two tiles cannot share a square.');
    seen.add(key);
    if (s.board[p.r][p.c]) throw new Error('That square is already taken.');
  }
  // Rack must hold the tiles (blank spends '?').
  const rack = [...s.racks[player]];
  for (const p of placements) {
    const need = p.blank ? '?' : p.letter;
    const i = rack.indexOf(need);
    if (i < 0) throw new Error(p.blank
      ? 'You have no blank tile for that letter.'
      : `You do not hold the letter ${p.letter.toUpperCase()}.`);
    rack.splice(i, 1);
  }
  const rows = new Set(placements.map(p => p.r)), cols = new Set(placements.map(p => p.c));
  if (rows.size > 1 && cols.size > 1) throw new Error('Tiles must sit in one row or one column.');
  const horizontal = rows.size === 1;
  const first = boardEmpty(s);
  if (first) {
    if (placements.length < 2) throw new Error('The first word needs at least two tiles.');
    if (!placements.some(p => p.r === CENTRE && p.c === CENTRE))
      throw new Error('The first word must cover the centre arch.');
  }
  // Tentative board, then collect every word the play forms.
  const placed = new Map(placements.map(p => [p.r + ',' + p.c, p]));
  const cellAt = (r, c) => {
    if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) return null;
    const p = placed.get(r + ',' + c);
    if (p) return { l: p.letter, blank: !!p.blank, fresh: true };
    const b = s.board[r][c];
    return b ? { l: b.l, blank: b.blank, fresh: false } : null;
  };
  // Contiguity along the main line + connection to existing tiles.
  const line = horizontal
    ? placements.map(p => p.c).sort((a, b) => a - b)
    : placements.map(p => p.r).sort((a, b) => a - b);
  const fixed = horizontal ? placements[0].r : placements[0].c;
  for (let i = line[0]; i <= line[line.length - 1]; i++) {
    const cell = horizontal ? cellAt(fixed, i) : cellAt(i, fixed);
    if (!cell) throw new Error('Tiles must connect with no gaps.');
  }
  if (!first) {
    const touches = placements.some(p =>
      [[1,0],[-1,0],[0,1],[0,-1]].some(([dr, dc]) => {
        const n = cellAt(p.r + dr, p.c + dc);
        return n && !n.fresh;
      }));
    if (!touches) throw new Error('Your word must touch the tiles already on the board.');
  }
  const collect = (r, c, dr, dc) => {
    let sr = r, sc = c;
    while (cellAt(sr - dr, sc - dc)) { sr -= dr; sc -= dc; }
    const cells = [];
    let cr = sr, cc = sc;
    while (cellAt(cr, cc)) { cells.push({ r: cr, c: cc, ...cellAt(cr, cc) }); cr += dr; cc += dc; }
    return cells;
  };
  const wordCells = [];
  const main = horizontal ? collect(fixed, line[0], 0, 1) : collect(line[0], fixed, 1, 0);
  if (main.length >= 2) wordCells.push(main);
  for (const p of placements) {
    const cross = horizontal ? collect(p.r, p.c, 1, 0) : collect(p.r, p.c, 0, 1);
    if (cross.length >= 2) wordCells.push(cross);
  }
  if (!wordCells.length) throw new Error('That does not form a word.');
  let total = 0; const words = [];
  for (const cells of wordCells) {
    const word = cells.map(c => c.l).join('');
    if (!isWord(word)) throw new Error(`"${word.toUpperCase()}" is not in the dictionary.`);
    let sum = 0, mult = 1;
    for (const cell of cells) {
      let v = cell.blank ? 0 : VALUES[cell.l];
      if (cell.fresh) {
        const prem = PREMIUM[cell.r + ',' + cell.c];
        if (prem === 'DL') v *= 2; else if (prem === 'TL') v *= 3;
        else if (prem === 'DW') mult *= 2; else if (prem === 'TW') mult *= 3;
      }
      sum += v;
    }
    const score = sum * mult;
    total += score; words.push({ word, score });
  }
  const bingo = placements.length === RACK;
  if (bingo) total += BINGO;
  // Commit.
  for (const p of placements)
    s.board[p.r][p.c] = { l: p.letter, blank: !!p.blank };
  s.racks[player] = rack;
  s.scores[player] += total;
  s.scoreless = 0; s.moves++;
  s.lastMove = { by: player, words: words.map(w => w.word), score: total, bingo };
  s.log.push(`Player ${player + 1} played ${words.map(w => w.word.toUpperCase()).join(' + ')} for ${total}${bingo ? ' (all 7 tiles!)' : ''}.`);
  // Refill, then end-of-game checks.
  while (s.racks[player].length < RACK && s.bag.length)
    s.racks[player].push(s.bag.pop());
  if (!s.bag.length && s.racks[player].length === 0) {
    const opp = 1 - player, left = rackValue(s.racks[opp]);
    s.scores[player] += left; s.scores[opp] -= left;
    s.winner = s.scores[0] === s.scores[1] ? 'draw' : (s.scores[0] > s.scores[1] ? 0 : 1);
    s.log.push(`Player ${player + 1} played the last tile. Leftover value ${left} moves across. ` +
      (s.winner === 'draw' ? 'A draw — perfectly matched.' : `Player ${s.winner + 1} wins ${s.scores[s.winner]}–${s.scores[1 - s.winner]}!`));
  } else s.turn = 1 - player;
  s.log = s.log.slice(-LOG_CAP);
  return { state: s, words, score: total, bingo };
}
function endByScoreless(s) {
  for (let p = 0; p < 2; p++) s.scores[p] -= rackValue(s.racks[p]);
  s.winner = s.scores[0] === s.scores[1] ? 'draw' : (s.scores[0] > s.scores[1] ? 0 : 1);
  s.log.push('Six scoreless turns — game ends. ' +
    (s.winner === 'draw' ? 'A draw — perfectly matched.'
      : `Player ${s.winner + 1} wins ${s.scores[s.winner]}–${s.scores[1 - s.winner]}!`));
}
function pass(state, player) {
  if (!validState(state)) throw new Error('corrupt game state');
  if (state.winner !== null) throw new Error('game over');
  if (player !== state.turn) throw new Error('not your turn');
  const s = clone(state);
  s.scoreless++; s.moves++; s.lastMove = { by: player, words: [], score: 0, passed: true };
  s.log.push(`Player ${player + 1} passed.`);
  if (s.scoreless >= 6) endByScoreless(s); else s.turn = 1 - player;
  s.log = s.log.slice(-LOG_CAP);
  return { state: s };
}
function exchange(state, player, letters, rng = Math.random) {
  if (!validState(state)) throw new Error('corrupt game state');
  if (state.winner !== null) throw new Error('game over');
  if (player !== state.turn) throw new Error('not your turn');
  if (!Array.isArray(letters) || !letters.length || letters.length > RACK ||
      !letters.every(validTile)) throw new Error('Pick tiles from your rack to exchange.');
  if (state.bag.length < letters.length)
    throw new Error('Not enough tiles left in the bag to exchange.');
  const s = clone(state);
  const rack = [...s.racks[player]];
  for (const t of letters) {
    const i = rack.indexOf(t);
    if (i < 0) throw new Error('That tile is not in your rack.');
    rack.splice(i, 1);
  }
  const fresh = s.bag.splice(0, letters.length);
  s.bag.push(...letters); shuffle(s.bag, rng);
  s.racks[player] = [...rack, ...fresh];
  s.scoreless++; s.moves++; s.lastMove = { by: player, words: [], score: 0, exchanged: letters.length };
  s.log.push(`Player ${player + 1} exchanged ${letters.length} tile${letters.length === 1 ? '' : 's'}.`);
  if (s.scoreless >= 6) endByScoreless(s); else s.turn = 1 - player;
  s.log = s.log.slice(-LOG_CAP);
  return { state: s };
}
function concede(state, player) {
  if (!validState(state)) throw new Error('corrupt game state');
  if (state.winner !== null) throw new Error('game over');
  if (player !== 0 && player !== 1) throw new Error('not a player');
  const s = clone(state);
  s.winner = 1 - player; s.conceded = true;
  s.log.push(`Player ${player + 1} conceded. Player ${s.winner + 1} wins.`);
  return { state: s };
}
function scoreOf(s) {
  return { points: [...s.scores], rackCounts: s.racks.map(r => r.length),
    bagCount: s.bag.length };
}
module.exports = { SIZE, CENTRE, RACK, BINGO, VALUES, PREMIUM, buildBag, newGame,
  validState, play, pass, exchange, concede, isWord, rackValue, scoreOf };
