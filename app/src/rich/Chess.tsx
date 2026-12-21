import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess, type Color, type Move, type PieceSymbol, type Square } from "chess.js";
import { LEVELS, chooseMove, outcomeOf, parseChessSpec, type Level } from "./chess/engine";

const GLYPH: Record<PieceSymbol, string> = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
const NAME: Record<PieceSymbol, string> = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };
const FILES = "abcdefgh";

interface Saved { start: string; moves: string[]; you: "white" | "black"; level: Level }

function load(key: string): Saved | null {
  try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as Saved) : null; } catch { return null; }
}
function store(key: string, s: Saved) { try { localStorage.setItem(key, JSON.stringify(s)); } catch { /* the game just will not survive a reload */ } }

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function replay(s: Saved): Chess {
  const c = new Chess(s.start);
  for (const san of s.moves) { try { c.move(san); } catch { break; } }
  return c;
}

/** A playable chess board in the conversation. The rules come from chess.js; the opponent is Shift's own search, not an AI model. */
export function ChessGame({ code, storageKey, onAsk }: { code: string; storageKey: string; onAsk?: (text: string) => void }) {
  const spec = useMemo(() => parseChessSpec(code), [code]);
  const initial = useMemo<Saved>(() => load(storageKey) ?? { start: spec.fen ?? START_FEN, moves: [], you: spec.you ?? "white", level: spec.level ?? 2 }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [saved, setSaved] = useState<Saved>(initial);
  const [fen, setFen] = useState(() => replay(initial).fen());
  const [selected, setSelected] = useState<Square | null>(null);
  const [promo, setPromo] = useState<{ from: Square; to: Square } | null>(null);
  const [thinking, setThinking] = useState(false);
  const [flipped, setFlipped] = useState(initial.you === "black");
  const [next, setNext] = useState<{ you: "white" | "black"; level: Level }>({ you: initial.you, level: initial.level });
  const game = useRef(replay(initial));
  const you: Color = saved.you === "white" ? "w" : "b";

  const chess = useMemo(() => new Chess(fen), [fen]);
  const outcome = outcomeOf(chess);
  const turn = chess.turn();
  const last = useMemo(() => { const h = game.current.history({ verbose: true }); return h[h.length - 1] ?? null; }, [fen]); // eslint-disable-line react-hooks/exhaustive-deps

  const commit = useCallback((m: Move | string) => {
    const made = game.current.move(m as never);
    setFen(game.current.fen());
    setSaved((s) => { const n = { ...s, moves: [...s.moves, made.san] }; store(storageKey, n); return n; });
    setSelected(null); setPromo(null);
  }, [storageKey]);

  // Shift's turn.
  useEffect(() => {
    if (outcome.over || turn === you) return;
    setThinking(true);
    let cancelled = false;
    const t = setTimeout(() => {
      if (cancelled) return;
      const m = chooseMove(game.current.fen(), saved.level);
      if (m) commit(m.san);
      setThinking(false);
    }, 450);
    return () => { cancelled = true; clearTimeout(t); setThinking(false); };
  }, [fen, you, saved.level, outcome.over]); // eslint-disable-line react-hooks/exhaustive-deps

  const targets = useMemo(() => (selected ? chess.moves({ square: selected, verbose: true }) : []), [chess, selected]);

  function clickSquare(sq: Square) {
    if (outcome.over || thinking || turn !== you || promo) return;
    const piece = chess.get(sq);
    if (selected) {
      const hits = targets.filter((m) => m.to === sq);
      if (hits.length > 0) {
        if (hits.some((m) => m.promotion)) { setPromo({ from: selected, to: sq }); return; }
        commit(hits[0].san); return;
      }
    }
    setSelected(piece && piece.color === you ? sq : null);
  }

  function newGame(keepPosition: boolean) {
    const s: Saved = { start: keepPosition ? saved.start : START_FEN, moves: [], you: next.you, level: next.level };
    game.current = new Chess(s.start);
    setSaved(s); store(storageKey, s); setFen(game.current.fen()); setSelected(null); setPromo(null); setFlipped(s.you === "black");
  }
  function undo() {
    if (thinking) return;
    const g = game.current;
    // Take back Shift's reply and the player's move, so it is the player's turn again.
    if (g.turn() === you && g.history().length >= 2) { g.undo(); g.undo(); }
    else if (g.turn() !== you && g.history().length >= 1) g.undo();
    else return;
    setFen(g.fen());
    setSaved((s) => { const n = { ...s, moves: g.history() }; store(storageKey, n); return n; });
    setSelected(null);
  }
  // Resigning ends the game and starts a fresh one with the same settings.
  const resign = () => newGame(false);

  const rows = flipped ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const cols = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const checkSq = useMemo(() => {
    if (!chess.inCheck()) return null;
    for (const r of chess.board()) for (const c of r) if (c && c.type === "k" && c.color === turn) return c.square;
    return null;
  }, [chess, turn]);

  const status = outcome.over
    ? outcome.result === "checkmate" ? (outcome.winner === you ? "Checkmate. You win!" : "Checkmate. Shift wins.")
      : outcome.result === "stalemate" ? "Stalemate. It's a draw."
      : outcome.result === "threefold" ? "Draw by repetition."
      : outcome.result === "insufficient" ? "Draw: not enough pieces to checkmate."
      : outcome.result === "fifty" ? "Draw by the fifty-move rule." : "It's a draw."
    : thinking ? "Shift is thinking…"
    : turn === you ? (chess.inCheck() ? "Your move. You are in check." : "Your move.") : "Shift's move.";

  const pairs: [string, string | undefined][] = [];
  for (let i = 0; i < saved.moves.length; i += 2) pairs.push([saved.moves[i], saved.moves[i + 1]]);
  const levelName = LEVELS.find((l) => l.level === saved.level)!.name;
  const sqName = (r: number, c: number) => `${FILES[c]}${r + 1}` as Square;

  return (
    <div className="chess viz" role="group" aria-label="Chess game">
      <div className="chess-head">
        <b>Chess</b>
        <span className="muted small">You play {saved.you === "white" ? "White" : "Black"} · Shift, {levelName}</span>
        <span className="grow" />
        <button type="button" className="icon" title="Flip the board" aria-label="Flip the board" onClick={() => setFlipped((f) => !f)}>⇅</button>
      </div>
      <div className="chess-body">
        <div className="board-wrap">
          <div className="board" role="grid" aria-label="Chess board">
            {rows.map((r) => cols.map((c) => {
              const sq = sqName(r, c);
              const p = chess.get(sq);
              const dark = (r + c) % 2 === 0;
              const target = targets.find((m) => m.to === sq);
              const cls = ["sq", dark ? "dark" : "light", selected === sq ? "sel" : "", target ? (p ? "cap" : "dot") : "", last && (last.from === sq || last.to === sq) ? "last" : "", checkSq === sq ? "check" : ""].filter(Boolean).join(" ");
              return (
                <button key={sq} type="button" role="gridcell" className={cls} onClick={() => clickSquare(sq)}
                  aria-label={`${sq}${p ? `, ${p.color === "w" ? "white" : "black"} ${NAME[p.type]}` : ", empty"}${target ? ", legal move" : ""}`}>
                  {p && <span className={`pc ${p.color === "w" ? "white" : "black"}`} aria-hidden>{GLYPH[p.type]}{"\uFE0E"}</span>}
                  {c === (flipped ? 7 : 0) && <i className="rk" aria-hidden>{r + 1}</i>}
                  {r === (flipped ? 7 : 0) && <i className="fl" aria-hidden>{FILES[c]}</i>}
                </button>
              );
            }))}
          </div>
          {promo && (
            <div className="promo" role="dialog" aria-label="Promote the pawn">
              <span className="small">Promote to</span>
              {(["q", "r", "b", "n"] as PieceSymbol[]).map((t) => (
                <button key={t} type="button" aria-label={NAME[t]} onClick={() => commit(targets.find((m) => m.to === promo.to && m.promotion === t)!.san)}>
                  <span className={`pc ${you === "w" ? "white" : "black"}`}>{GLYPH[t]}{"\uFE0E"}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="chess-side">
          <p className={`chess-status ${outcome.over ? "over" : turn === you ? "you" : ""}`} role="status" aria-live="polite">{status}</p>
          <ol className="moves" aria-label="Moves">
            {pairs.length === 0 && <li className="muted small">No moves yet.</li>}
            {pairs.map(([w, b], i) => <li key={i}><span className="n">{i + 1}.</span> <span>{w}</span> <span>{b ?? ""}</span></li>)}
          </ol>
          <div className="chess-actions">
            <button type="button" onClick={undo} disabled={thinking || saved.moves.length === 0}>Take back</button>
            {!outcome.over && saved.moves.length > 0 && <button type="button" onClick={resign}>Resign</button>}
            {onAsk && <button type="button" onClick={() => onAsk(`Here is our chess position (FEN): ${fen}\nWhat is going on, and what would you suggest for ${turn === "w" ? "White" : "Black"}?`)}>Ask Shift about this position</button>}
          </div>
          <details className="chess-new">
            <summary>New game</summary>
            <label>Play as
              <select value={next.you} onChange={(e) => setNext({ ...next, you: e.target.value as "white" | "black" })} aria-label="Play as">
                <option value="white">White</option><option value="black">Black</option>
              </select>
            </label>
            <label>Level
              <select value={next.level} onChange={(e) => setNext({ ...next, level: Number(e.target.value) as Level })} aria-label="Level">
                {LEVELS.map((l) => <option key={l.level} value={l.level}>{l.name}</option>)}
              </select>
            </label>
            <p className="muted small">{LEVELS.find((l) => l.level === next.level)!.text}</p>
            <button type="button" className="primary" onClick={() => newGame(false)}>Start</button>
          </details>
          <p className="muted small">The opponent is Shift's built-in chess engine, not an AI model. It works offline.</p>
        </div>
      </div>
    </div>
  );
}
