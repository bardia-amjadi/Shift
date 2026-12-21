import { Chess, type Color, type Move, type PieceSymbol } from "chess.js";

/**
 * Shift's own chess opponent: a small alpha-beta search over material and piece positions. It is not an AI model,
 * so it works offline and never makes an illegal move. Levels only change how deep it looks and how much it varies.
 */
export type Level = 1 | 2 | 3;
export const LEVELS: { level: Level; name: string; text: string }[] = [
  { level: 1, name: "Easy", text: "Looks one move ahead and sometimes picks a weaker move." },
  { level: 2, name: "Medium", text: "Looks two moves ahead." },
  { level: 3, name: "Hard", text: "Looks three moves ahead. Takes a moment per move." },
];

const VALUE: Record<PieceSymbol, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

// Piece-square tables from White's point of view, a8 first (as chess.js board() lists the squares).
const PST: Record<PieceSymbol, number[]> = {
  p: [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
  n: [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
  b: [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
  r: [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
  q: [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
  k: [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
};

const MATE = 100000;

/** Score for the side to move: positive is good for it. */
function evaluate(chess: Chess): number {
  let score = 0;
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = board[r][f];
      if (!sq) continue;
      // White reads the table as listed; Black reads it mirrored top to bottom.
      const idx = sq.color === "w" ? r * 8 + f : (7 - r) * 8 + f;
      const v = VALUE[sq.type] + PST[sq.type][idx];
      score += sq.color === "w" ? v : -v;
    }
  }
  return chess.turn() === "w" ? score : -score;
}

const order = (a: Move, b: Move) => rank(b) - rank(a);
const rank = (m: Move) => (m.captured ? 10 * VALUE[m.captured] - VALUE[m.piece] : 0) + (m.promotion ? VALUE[m.promotion] : 0);

function search(chess: Chess, depth: number, alpha: number, beta: number, ply: number, budget: { nodes: number }): number {
  budget.nodes++;
  const moves = chess.moves({ verbose: true });
  if (moves.length === 0) return chess.inCheck() ? -MATE + ply : 0;
  if (depth === 0) return evaluate(chess);
  moves.sort(order);
  let best = -Infinity;
  for (const m of moves) {
    chess.move(m);
    const score = -search(chess, depth - 1, -beta, -alpha, ply + 1, budget);
    chess.undo();
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

/** Picks the opponent's move for the side to move, or null when the game is over. `random` is injectable for tests. */
export function chooseMove(fen: string, level: Level, random: () => number = Math.random): Move | null {
  const chess = new Chess(fen);
  const moves = chess.moves({ verbose: true });
  if (moves.length === 0) return null;
  const depth = level;
  moves.sort(order);
  const scored: { move: Move; score: number }[] = [];
  let alpha = -Infinity;
  for (const m of moves) {
    chess.move(m);
    // At the root the window cannot be narrowed on equal scores, or ties would be lost and the choice would never vary.
    const score = -search(chess, depth - 1, -Infinity, -(alpha - 1), 1, { nodes: 0 });
    chess.undo();
    scored.push({ move: m, score });
    if (score > alpha) alpha = score;
  }
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0].score;
  // Easy sometimes plays a reasonable but weaker move; the others vary only between equally good ones.
  const slack = level === 1 ? 120 : 0;
  const pool = scored.filter((s) => s.score >= best - slack && (best < MATE / 2 || s.score === best));
  if (level === 1 && random() < 0.25 && scored.length > 1) return scored[Math.min(scored.length - 1, 1 + Math.floor(random() * Math.min(3, scored.length - 1)))].move;
  return pool[Math.floor(random() * pool.length)].move;
}

export type Outcome = { over: false } | { over: true; result: "checkmate" | "stalemate" | "threefold" | "insufficient" | "fifty" | "draw"; winner?: Color };

export function outcomeOf(chess: Chess): Outcome {
  if (chess.isCheckmate()) return { over: true, result: "checkmate", winner: chess.turn() === "w" ? "b" : "w" };
  if (chess.isStalemate()) return { over: true, result: "stalemate" };
  if (chess.isInsufficientMaterial()) return { over: true, result: "insufficient" };
  if (chess.isThreefoldRepetition()) return { over: true, result: "threefold" };
  if (chess.isDrawByFiftyMoves()) return { over: true, result: "fifty" };
  if (chess.isDraw()) return { over: true, result: "draw" };
  return { over: false };
}

/** Parses the contents of a ```chess block: empty for a new game, a FEN, or JSON like {"fen":"…","you":"black","level":3}. */
export interface ChessSpec { fen?: string; you?: "white" | "black"; level?: Level }
export function parseChessSpec(code: string): ChessSpec {
  const t = code.trim();
  if (!t) return {};
  let spec: ChessSpec = {};
  if (t.startsWith("{")) {
    try {
      const o = JSON.parse(t) as { fen?: unknown; you?: unknown; level?: unknown };
      if (typeof o.fen === "string") spec.fen = o.fen;
      if (o.you === "white" || o.you === "black") spec.you = o.you;
      if (o.level === 1 || o.level === 2 || o.level === 3) spec.level = o.level;
    } catch { return {}; }
  } else if (t.includes("/")) spec = { fen: t.split("\n")[0].trim() };
  if (spec.fen) { try { new Chess(spec.fen); } catch { delete spec.fen; } }
  return spec;
}

/** Whether a message is asking to play chess (English). */
export const CHESS_INTENT = /\b(let'?s\s+play|lets\s+play|play|start|open|want\s+to\s+play|can\s+we\s+play|shall\s+we\s+play)\b[^.?!\n]{0,40}\bchess\b|\bchess\s+(game|board|match)\b/i;
export const wantsChess = (text: string) => CHESS_INTENT.test(text);
