import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { chooseMove, outcomeOf, parseChessSpec, wantsChess } from "./engine";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

describe("chess opponent", () => {
  it("always plays a legal move at every level", () => {
    for (const level of [1, 2, 3] as const) {
      const m = chooseMove(START, level, () => 0.5)!;
      expect(new Chess(START).moves({ verbose: true }).some((x) => x.san === m.san)).toBe(true);
    }
  });
  it("finds mate in one", () => {
    // White to move: Qh5xf7# (Scholar's mate)
    const fen = "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4";
    for (const level of [2, 3] as const) expect(chooseMove(fen, level)!.san).toBe("Qxf7#");
  });
  it("takes a free queen", () => {
    const fen = "4k3/8/8/3q4/8/8/8/3QK3 w - - 0 1"; // Qxd5 wins the queen
    for (const level of [2, 3] as const) expect(chooseMove(fen, level)!.san).toBe("Qxd5");
  });
  it("sees a threat: it moves the attacked queen instead of ignoring it", () => {
    const fen = "4k3/8/8/8/3q4/8/8/3QK3 b - - 0 1"; // black to move, white queen attacks d4 along the file
    const m = chooseMove(fen, 2)!;
    const c = new Chess(fen); c.move(m);
    // after its move, White must not be able to simply win the queen for nothing
    const wins = c.moves({ verbose: true }).filter((x) => x.captured === "q");
    expect(wins.length === 0 || m.san.includes("x")).toBe(true);
  });
  it("returns null when the game is over", () => {
    expect(chooseMove("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1", 2)).toBeNull(); // stalemate
  });
  it("thinks fast enough on Hard from the start position", () => {
    const t = Date.now();
    chooseMove(START, 3);
    expect(Date.now() - t).toBeLessThan(15000);
  });
  it("easy varies its play", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) seen.add(chooseMove(START, 1, () => (i % 6) / 6)!.san);
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe("game state and parsing", () => {
  it("recognises the end of a game", () => {
    expect(outcomeOf(new Chess("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1"))).toMatchObject({ over: true, result: "stalemate" });
    expect(outcomeOf(new Chess("rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3"))).toMatchObject({ over: true, result: "checkmate", winner: "b" });
    expect(outcomeOf(new Chess(START))).toEqual({ over: false });
  });
  it("reads a block: empty, a FEN or JSON, and ignores a bad FEN", () => {
    expect(parseChessSpec("")).toEqual({});
    expect(parseChessSpec(START)).toEqual({ fen: START });
    expect(parseChessSpec('{"you":"black","level":3}')).toEqual({ you: "black", level: 3 });
    expect(parseChessSpec('{"fen":"nonsense/","level":9}')).toEqual({});
    expect(parseChessSpec("{broken")).toEqual({});
  });
  it("recognises a request to play chess", () => {
    for (const t of ["let's play chess", "Lets play a game of chess", "can we play chess?", "I want to play chess with you", "start a chess game", "open a chess board", "play some chess"]) expect(wantsChess(t), t).toBe(true);
    for (const t of ["who invented chess", "explain the sicilian defence", "chess history", "I play piano"]) expect(wantsChess(t), t).toBe(false);
  });
});
