import React from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { DingnGame, Locale, ShopItem } from "../sdk/dingn-sdk.js";
import { GemGame } from "../src/game";
import { DingnProvider } from "../src/dingn";
import { empty, type Saved } from "../src/save";
import { findHint, type Pos } from "../src/engine/board";
import { shopManifest } from "../src/upgrades";

// A stand-in for the three.js scene: every animation finishes at once.
const mocks = vi.hoisted(() => ({
  scene: null as null | { onSwap: (a: Pos, b: Pos) => void; boards: number },
  /** The scene's banner translator, as the game last set it. */
  translate: (s: string) => s,
}));
vi.mock("../src/gem-scene", () => ({
  GEM_CSS: ["#f00", "#fa0", "#0f0", "#00f", "#a0f", "#fff"],
  STONE_CSS: ["#f00", "#fa0", "#0f0", "#00f", "#a0f", "#fff"],
  GEM_OUTLINES: new Array(6).fill("M0 0Z"),
  CHEERS: new Set(),
  GemScene: class {
    boards = 0;
    onSwap: (a: Pos, b: Pos) => void;
    constructor(_host: HTMLElement, options: { onSwap: (a: Pos, b: Pos) => void }) {
      this.onSwap = options.onSwap;
      mocks.scene = this;
    }
    setBoard() {
      this.boards++;
    }
    setInput() {}
    showHint() {}
    setFever() {}
    banner() {}
    setBannerTranslator(t: (s: string) => string) {
      mocks.translate = t;
    }
    setBannerListener() {}
    async playInvalid() {}
    async playTurn() {}
    async celebrate() {}
    async splash() {}
    offerSpeedUp() {}
    dispose() {}
  },
}));

let sdk: DingnGame;
const calls = { save: vi.fn(), earn: vi.fn(), unlock: vi.fn(), spend: vi.fn(), link: vi.fn(), roundEnded: vi.fn(), result: vi.fn(), showSignIn: vi.fn(), hideSignIn: vi.fn() };
let owned: string[] = [];
let stored: Map<string, unknown>;
let account: unknown = null;
let setPlayer: (p: DingnGame["player"]) => void = () => {};
/** The game's language listeners, as dingn holds them. */
const languageListeners = new Set<(locale: Locale) => void>();
const setLanguage = (locale: Locale) => {
  for (const listener of languageListeners) listener(locale);
};
function fakeSdk(signedIn: boolean, locale: Locale = "en") {
  stored = new Map<string, unknown>();
  account = null;
  owned = [];
  calls.save.mockReset().mockResolvedValue(undefined);
  calls.earn.mockReset().mockImplementation(async (coins: number) => ({ coins, left: 100 }));
  calls.unlock.mockReset().mockResolvedValue({ new: true, coins: 10 });
  calls.link.mockReset().mockResolvedValue("https://dingn.com/play/gemsurge/?c=Xq3v9TzK1bWm");
  calls.roundEnded.mockReset();
  calls.showSignIn.mockReset();
  calls.hideSignIn.mockReset();
  calls.result.mockReset().mockImplementation(async (score: number) => ({
    beat: score > (sdk.challenge?.score ?? 0),
    posted: true,
    best: score,
    rank: 2,
    players: 5,
  }));
  calls.spend.mockReset().mockImplementation(async (id: string) => {
    owned.push(id);
    return { new: true, coins: 60 };
  });
  sdk = {
    gameId: "gemsurge",
    version: "1.0.0",
    locale,
    player: { signedIn, name: signedIn ? "Ada" : "", avatar: "" },
    embedded: true,
    onPlayer: (listener) => {
      setPlayer = listener;
      return () => {};
    },
    onLanguage: (listener) => {
      languageListeners.add(listener);
      return () => languageListeners.delete(listener);
    },
    storage: {
      get: async (key) => (stored.get(key) ?? null) as never,
      set: async (key, value) => void stored.set(key, value),
    },
    progress: { load: async () => account as never, save: calls.save },
    rewards: {
      unlock: calls.unlock,
      list: async () => [],
      spend: calls.spend,
      shop: async () =>
        shopManifest().map(
          (i): ShopItem => ({ id: i.id, price: i.price, title: i.title.en, owned: owned.includes(i.id) }),
        ),
      earn: calls.earn,
    },
    challenge: null,
    challengeLink: calls.link,
    challengeStanding: async () => null,
    challengeResult: calls.result,
    roundEnded: calls.roundEnded,
    requestSignIn: () => {},
    showSignIn: calls.showSignIn,
    hideSignIn: calls.hideSignIn,
    navigate: () => {},
    ready() {},
  };
}
const play = (saved: Saved = empty()) =>
  render(
    <DingnProvider sdk={sdk}>
      <GemGame initial={saved} prefs={{ muted: true }} />
    </DingnProvider>,
  );
type Hook = { session: { current: import("../src/engine/session").Session | null } };
const session = () => (window as unknown as { gemsurge: Hook }).gemsurge.session.current!;

/** Plays the hinted swap until the level ends. */
async function playOut() {
  for (let n = 0; n < 60 && !session().outcome; n++) {
    const [a, b] = findHint(session().board)!;
    await act(async () => mocks.scene!.onSwap(a, b));
  }
}

beforeEach(() => fakeSdk(true));
afterEach(() => cleanup());

test("the menu opens levels up to the next one", () => {
  const saved = empty();
  saved.stars[0] = 3;
  saved.stars[1] = 1;
  play(saved);
  expect(screen.getByRole("heading", { name: /Gem Surge/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Play level 3" })).toBeTruthy();
  expect((screen.getByRole("button", { name: "Level 3" }) as HTMLButtonElement).disabled).toBe(false);
  expect((screen.getByRole("button", { name: "Level 4" }) as HTMLButtonElement).disabled).toBe(true);
});

test("a level plays to the end, saves and pays coins for a win", async () => {
  play();
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  expect(screen.getByRole("heading", { name: "Level 1" })).toBeTruthy();
  expect(screen.getByText("26")).toBeTruthy();
  await playOut();
  const s = session();
  if (s.outcome === "won") {
    expect(await screen.findByText("Level complete!")).toBeTruthy();
    expect(calls.earn).toHaveBeenCalledWith(2 + s.stars * 2);
    // Chain reactions are paid on top, in a call of their own.
    if (s.chainCoins) expect(calls.earn).toHaveBeenCalledWith(s.chainCoins);
    expect(calls.save).toHaveBeenCalledWith(expect.objectContaining({ stars: String(s.stars) }));
    expect(screen.getByRole("button", { name: "Next level" })).toBeTruthy();
  } else {
    expect(await screen.findAllByText("Out of moves")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  }
  expect(s.movesMade).toBeGreaterThan(0);
});

test("the daily board pays once a day", async () => {
  play();
  fireEvent.click(screen.getByRole("button", { name: "Daily board" }));
  await playOut();
  expect(session().movesLeft).toBe(0);
  if (session().outcome === "won") {
    await screen.findByText("Board complete!");
    expect(calls.earn).toHaveBeenCalledWith(10);
    calls.earn.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Play again" }));
    await playOut();
    await screen.findByText("Today's daily coins are already paid.");
    expect(calls.earn).not.toHaveBeenCalled();
  }
});

test("upgrades are bought with coins and start the next level", async () => {
  play();
  fireEvent.click(screen.getByRole("button", { name: "Upgrades" }));
  const buttons = await screen.findAllByRole("button", { name: /60/ });
  await act(async () => fireEvent.click(buttons[0]));
  expect(calls.spend).toHaveBeenCalledWith("moves-1");
  expect(await screen.findByText("Upgrade bought! It works from your next level.")).toBeTruthy();
  // The message follows a language switch while it is showing.
  act(() => setLanguage("es"));
  expect(screen.getByText("¡Mejora comprada! Funciona desde tu próximo nivel.")).toBeTruthy();
  act(() => setLanguage("en"));
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  expect(session().movesLeft).toBe(27);
});

test("a signed-out player's buy button asks dingn to sign them in", async () => {
  fakeSdk(false);
  const signIn = vi.fn();
  sdk.requestSignIn = signIn;
  play();
  fireEvent.click(screen.getByRole("button", { name: "Upgrades" }));
  const buttons = await screen.findAllByRole("button", { name: /60/ });
  await act(async () => fireEvent.click(buttons[0]));
  expect(signIn).toHaveBeenCalledTimes(1);
  expect(calls.spend).not.toHaveBeenCalled();
});

test("the game draws no sign-in prompt of its own; dingn's box shows on a signed-out result", async () => {
  fakeSdk(false);
  const view = play();
  // Nothing on the menu or in the shop.
  expect(view.container.textContent).not.toMatch(/sign in/i);
  fireEvent.click(screen.getByRole("button", { name: "Upgrades" }));
  expect(view.container.textContent).not.toMatch(/sign in/i);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(calls.showSignIn).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  await playOut();
  const won = session().outcome === "won";
  await screen.findByRole("button", { name: won ? "Play again" : "Try again" });
  expect(view.container.textContent).not.toMatch(/sign in/i);
  // dingn is asked once, with what signing in would have brought.
  expect(calls.showSignIn).toHaveBeenCalledTimes(1);
  const reasons = calls.showSignIn.mock.calls[0][0] as string[];
  expect(reasons).toContain("score");
  if (won) expect(reasons).toEqual(["score", "rewards"]);
  expect(calls.hideSignIn).not.toHaveBeenCalled();
  // The box goes when the result card closes.
  fireEvent.click(screen.getByRole("button", { name: won ? "Play again" : "Try again" }));
  expect(calls.hideSignIn).toHaveBeenCalledTimes(1);
  await playOut();
  await screen.findByRole("button", { name: /Play again|Try again/ });
  expect(calls.showSignIn).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getAllByRole("button", { name: "Menu" }).at(-1)!);
  expect(calls.hideSignIn).toHaveBeenCalledTimes(2);
});

test("a signed-in player's result asks for no sign-in box", async () => {
  play();
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  await playOut();
  await screen.findByRole("button", { name: session().outcome === "won" ? "Play again" : "Try again" });
  expect(calls.showSignIn).not.toHaveBeenCalled();
});

test("a dingn from before showSignIn still ends a signed-out round", async () => {
  fakeSdk(false);
  delete (sdk as Partial<DingnGame>).showSignIn;
  delete (sdk as Partial<DingnGame>).hideSignIn;
  play();
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  await playOut();
  const again = await screen.findByRole("button", { name: session().outcome === "won" ? "Play again" : "Try again" });
  fireEvent.click(again);
  expect(session().movesMade).toBe(0);
});

test("signing in brings back the account's levels", async () => {
  fakeSdk(false);
  play();
  expect((screen.getByRole("button", { name: "Level 3" }) as HTMLButtonElement).disabled).toBe(true);
  const saved = empty();
  saved.stars[0] = saved.stars[1] = 2;
  account = saved;
  sdk.player = { signedIn: true, name: "Ada", avatar: "" };
  await act(async () => setPlayer(sdk.player));
  await vi.waitFor(() =>
    expect((screen.getByRole("button", { name: "Level 3" }) as HTMLButtonElement).disabled).toBe(false),
  );
});

test("a signed-out daily win leaves today's coins to claim", async () => {
  fakeSdk(false);
  play();
  fireEvent.click(screen.getByRole("button", { name: "Daily board" }));
  await playOut();
  if (session().outcome === "won") {
    await screen.findByText("Board complete!");
    expect(stored.get("gemsurge")).toMatchObject({ daily: { paid: false } });
    expect(calls.earn).not.toHaveBeenCalled();
  }
});

test("speaks Chinese", () => {
  fakeSdk(false, "zh-CN");
  play();
  expect(screen.getByRole("button", { name: "开始" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "每日棋盘" })).toBeTruthy();
  expect(screen.getByText(/水晶森林/)).toBeTruthy();
});

test("speaks every language dingn gives it, in its own words", () => {
  const words: Record<string, [string, string, string]> = {
    es: ["Jugar", "Tablero diario", "Bosque de Cristal"],
    "pt-BR": ["Jogar", "Tabuleiro diário", "Floresta de Cristal"],
    id: ["Main", "Papan harian", "Hutan Kristal"],
    ja: ["プレイ", "デイリーボード", "クリスタルの森"],
    ko: ["플레이", "오늘의 보드", "수정 숲"],
    "zh-TW": ["開始", "每日棋盤", "水晶森林"],
    th: ["เล่น", "กระดานประจำวัน", "ป่าคริสตัล"],
    ms: ["Main", "Papan harian", "Hutan Kristal"],
    fil: ["Laro", "Board ng araw", "Kagubatang Kristal"],
    hi: ["खेलें", "डेली बोर्ड", "क्रिस्टल वन"],
    vi: ["Chơi", "Bàn chơi hằng ngày", "Rừng Pha Lê"],
    de: ["Spielen", "Tagesbrett", "Kristallwald"],
    fr: ["Jouer", "Plateau du jour", "Forêt de Cristal"],
  };
  for (const [locale, [playWord, daily, world]] of Object.entries(words)) {
    fakeSdk(false, locale);
    play();
    expect(screen.getByRole("button", { name: playWord }), locale).toBeTruthy();
    expect(screen.getByRole("button", { name: daily }), locale).toBeTruthy();
    expect(screen.getAllByText(new RegExp(world)).length, locale).toBeGreaterThan(0);
    // Never the Simplified Chinese text (Japanese and Traditional Chinese
    // write Chinese characters too, so look for the Simplified words).
    expect(document.body.textContent, locale).not.toMatch(
      locale === "ja" ? /开始|每日棋盘|水晶森林/ : locale === "zh-TW" ? /开始|每日棋盘|关卡|升级/ : /[\u4e00-\u9fff]/,
    );
    cleanup();
  }
});

test("switching language mid-level redraws everything in it and keeps the game going", async () => {
  fakeSdk(true, "en");
  const view = play();
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  const [a, b] = findHint(session().board)!;
  await act(async () => mocks.scene!.onSwap(a, b));
  const before = session();
  const moves = before.movesLeft;
  const score = before.score;
  const cells = JSON.stringify(before.board.cells);
  expect(screen.getByRole("heading", { name: "Level 1" })).toBeTruthy();
  expect(mocks.translate("Surge!")).toBe("Surge!");

  act(() => setLanguage("es"));
  expect(screen.getByRole("heading", { name: "Nivel 1" })).toBeTruthy();
  expect(screen.getByText("Movimientos")).toBeTruthy();
  expect(screen.queryByText("Moves")).toBeNull();
  // The same level, mid-play: nothing restarted.
  expect(session()).toBe(before);
  expect(session().movesLeft).toBe(moves);
  expect(session().score).toBe(score);
  expect(JSON.stringify(session().board.cells)).toBe(cells);
  // The banners on the board follow the new language too.
  expect(mocks.translate("Surge!")).toBe("¡Oleada!");
  expect(mocks.translate("Level 3")).toBe("Nivel 3");
  expect(document.documentElement.lang).toBe("es");

  act(() => setLanguage("ko"));
  expect(screen.getByRole("heading", { name: "레벨 1" })).toBeTruthy();
  expect(mocks.translate("Daily board")).toBe("오늘의 보드");
  expect(session()).toBe(before);

  // And back to the menu, still in Korean.
  fireEvent.click(screen.getByRole("button", { name: "메뉴" }));
  expect(screen.getByRole("button", { name: "레벨 2" })).toBeTruthy();

  // Leaving the game stops listening.
  expect(languageListeners.size).toBe(1);
  view.unmount();
  expect(languageListeners.size).toBe(0);
});

test("an older dingn without onLanguage still plays", () => {
  fakeSdk(false, "ja");
  delete (sdk as Partial<DingnGame>).onLanguage;
  play();
  expect(screen.getByRole("button", { name: "プレイ" })).toBeTruthy();
});

test("a charged Supernova clears the board without using a move", async () => {
  const saved = { ...empty(), earned: 130 };
  play(saved);
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  const nova = screen.getByRole("button", { name: /Supernova ×1/ }) as HTMLButtonElement;
  expect(nova.disabled).toBe(false);
  const moves = session().movesLeft;
  await act(async () => fireEvent.click(nova));
  expect(session().novas).toBe(1);
  expect(session().score).toBeGreaterThan(0);
  expect(session().outcome === "won" || session().movesLeft === moves).toBe(true);
  expect(calls.save).toHaveBeenCalledWith(expect.objectContaining({ novasUsed: 1 }));
  if (!session().outcome)
    expect((screen.getByRole("button", { name: /Supernova ×0/ }) as HTMLButtonElement).disabled).toBe(true);
});

test("finishing a round's last level holds the ceremony: a new title, a reward and a draw", async () => {
  const saved = { ...empty(), earned: 5000 };
  for (let i = 0; i < 9; i++) saved.stars[i] = 1;
  play(saved);
  // The menu shows the title held and what the round pays.
  expect(screen.getByText(/Novice Traveller/)).toBeTruthy();
  expect(screen.getByText(/Round 1 · 9 \/ 10/)).toBeTruthy();
  expect(screen.getAllByText(/Pebble Picker/).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole("button", { name: "Play level 10" }));
  for (let n = 0; n < 40 && !session().outcome; n++)
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Supernova ×/ })));
  expect(session().outcome).toBe("won");
  expect(await screen.findByRole("heading", { name: "Round 1 complete!" })).toBeTruthy();
  expect(screen.getByText("New title")).toBeTruthy();
  expect(screen.getAllByText(/Pebble Picker/).length).toBeGreaterThan(0);
  expect(screen.getByText(/Lucky draw/)).toBeTruthy();
  // The draw is owed until the player spins it: only the round's own prize is paid.
  expect(screen.queryByRole("button", { name: "Start round 2" })).toBeNull();
  const before = calls.save.mock.calls.at(-1)![0] as { novasWon: number; drawsDone: number };
  expect(before.drawsDone).toBe(0);
  // Holding the button charges the spin; letting go spins the wheel.
  const spin = screen.getByRole("button", { name: "Spin the wheel" });
  fireEvent.pointerDown(spin);
  expect(await screen.findByRole("button", { name: "Let go to spin!" })).toBeTruthy();
  await new Promise((r) => setTimeout(r, 300));
  fireEvent.pointerUp(spin);
  // The prize is paid the moment the wheel is let go, before it stops.
  await waitFor(() => expect((calls.save.mock.calls.at(-1)![0] as { drawsDone: number }).drawsDone).toBe(1));
  expect(screen.queryByRole("status")).toBeNull();
  const after = calls.save.mock.calls.at(-1)![0] as { novasWon: number; drawsDone: number };
  const won = after.novasWon - before.novasWon;
  expect([1, 2, 3, 5]).toContain(won);
  expect(await screen.findByRole("button", { name: "Start round 2" }, { timeout: 12000 })).toBeTruthy();
  // It shows the slice it came to rest on, which is what was paid.
  expect(screen.getByRole("status").textContent).toMatch(new RegExp(`You won.*Supernova ×${won}`));
  // The level's own coins, then 10 more for the round.
  expect(calls.earn).toHaveBeenLastCalledWith(10);
  expect(calls.earn.mock.calls.length).toBeGreaterThanOrEqual(2);
}, 20000);

test("a lucky draw left unspun waits on the menu", async () => {
  // Round 1 finished, but the game was closed before its wheel was spun.
  const saved = { ...empty(), earned: 100, drawsDone: 0 };
  for (let i = 0; i < 10; i++) saved.stars[i] = 1;
  play(saved);
  expect(await screen.findByText("A lucky draw is waiting for you")).toBeTruthy();
  const spin = screen.getByRole("button", { name: "Spin the wheel" });
  fireEvent.pointerDown(spin);
  await new Promise((r) => setTimeout(r, 100));
  fireEvent.pointerUp(spin);
  await waitFor(() => expect((calls.save.mock.calls.at(-1)![0] as { drawsDone: number }).drawsDone).toBe(1));
  // It stays open to show the prize, then closes for good.
  fireEvent.click(await screen.findByRole("button", { name: "Close" }, { timeout: 12000 }));
  expect(screen.queryByText("A lucky draw is waiting for you")).toBeNull();
  expect(screen.getByRole("button", { name: "Play level 11" })).toBeTruthy();
}, 20000);

test("a click alone spins the wheel too, and each waiting draw gets its own", async () => {
  // Two rounds finished with neither wheel spun.
  const saved = { ...empty(), earned: 100, drawsDone: 0 };
  for (let i = 0; i < 20; i++) saved.stars[i] = 1;
  play(saved);
  for (const spun of [1, 2]) {
    expect(await screen.findByText("A lucky draw is waiting for you")).toBeTruthy();
    // A screen reader activates the button with a click, no press or release.
    fireEvent.click(screen.getByRole("button", { name: "Spin the wheel" }));
    await waitFor(() => expect((calls.save.mock.calls.at(-1)![0] as { drawsDone: number }).drawsDone).toBe(spun));
    fireEvent.click(await screen.findByRole("button", { name: "Close" }, { timeout: 12000 }));
  }
  expect(screen.queryByText("A lucky draw is waiting for you")).toBeNull();
}, 30000);

test("undo takes the last move back, three times a level", async () => {
  play();
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  const undo = () => screen.getByRole("button", { name: /Undo ×/ }) as HTMLButtonElement;
  expect(undo().disabled).toBe(true);
  const moves = session().movesLeft;
  const cells = JSON.stringify(session().board.cells);
  const [a, b] = findHint(session().board)!;
  await act(async () => mocks.scene!.onSwap(a, b));
  expect(session().movesLeft).toBe(moves - 1);
  expect(undo().textContent).toContain("×3");
  await act(async () => fireEvent.click(undo()));
  expect(session().movesLeft).toBe(moves);
  expect(JSON.stringify(session().board.cells)).toBe(cells);
  expect(undo().textContent).toContain("×2");
  expect(undo().disabled).toBe(true);
});

test("restart plays the level again from the start, asking first once a move is made", async () => {
  play();
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  const first = session();
  const moves = first.movesLeft;
  const cells = JSON.stringify(first.board.cells);
  // Nothing to lose yet: it restarts straight away.
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Restart" })));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(session()).not.toBe(first);
  const [a, b] = findHint(session().board)!;
  await act(async () => mocks.scene!.onSwap(a, b));
  const played = session();
  expect(played.movesLeft).toBe(moves - 1);
  // After a move it asks, and "Keep playing" leaves the play as it was.
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Restart" })));
  expect(screen.getByRole("heading", { name: "Restart level 1?" })).toBeTruthy();
  expect((screen.getByRole("button", { name: /Undo ×/ }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Keep playing" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(session()).toBe(played);
  expect(session().movesLeft).toBe(moves - 1);
  // Confirming starts the same level afresh, with the same board.
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Restart" })));
  const dialog = screen.getByRole("dialog");
  await act(async () => fireEvent.click(dialog.querySelector("button")!));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(session()).not.toBe(played);
  expect(session().spec.level).toBe(1);
  expect(session().movesLeft).toBe(moves);
  expect(session().score).toBe(0);
  expect(JSON.stringify(session().board.cells)).toBe(cells);
  expect(screen.getByRole("heading", { name: "Level 1" })).toBeTruthy();
  // Abandoning a level mid-play pays and saves nothing.
  expect(calls.earn).not.toHaveBeenCalled();
});

test("after a round, a player challenges a friend to beat the score", async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  play();
  fireEvent.click(screen.getByRole("button", { name: "Daily board" }));
  await playOut();
  // Each finished round is reported to dingn once.
  expect(calls.roundEnded).toHaveBeenCalledTimes(1);
  // No challenge was opened, so there is no result to report.
  expect(calls.result).not.toHaveBeenCalled();
  const score = session().score;
  const button = await screen.findByRole("button", { name: /Challenge anyone/ });
  await act(async () => fireEvent.click(button));
  const today = new Date().toISOString().slice(0, 10);
  // The daily board is played without upgrades or Supernovas, for everyone.
  expect(calls.link).toHaveBeenCalledWith({ mode: "daily", seed: today, score, unit: "points", rules: "u0-0-0-0-0-0.n0" });
  // No share sheet here, so the link is copied with a line to send.
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining("https://dingn.com/play/gemsurge/?c=Xq3v9TzK1bWm"));
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Can you beat the score?"));
  expect(await screen.findByText("Link copied. Send it to anyone!")).toBeTruthy();
});

test("a friend's challenge opens that daily board and says whether it was beaten", async () => {
  sdk.challenge = { mode: "daily", seed: "2026-11-01", score: 999999, unit: "points", rules: "u0-0-0-0-0-0.n0" };
  play();
  // Straight into the friend's board: the daily board of that day, not today's.
  expect(screen.getByRole("heading", { name: "2026-11-01" })).toBeTruthy();
  await playOut();
  expect(await screen.findByText(/The score to beat is 999,999\./)).toBeTruthy();
  // dingn is told the score, and its ranking is shown.
  expect(calls.result).toHaveBeenCalledTimes(1);
  expect(calls.result).toHaveBeenCalledWith(session().score);
  expect(screen.getByText("Place 2 of 5")).toBeTruthy();
  // An older day's board is played for the score alone: no coins or badges,
  // and it is not saved as today's (the save on sign-in has no daily board).
  expect(calls.earn).not.toHaveBeenCalled();
  expect(calls.unlock).not.toHaveBeenCalled();
  expect((stored.get("gemsurge") as { daily: unknown }).daily).toBeNull();
});

test("a friend's challenge on a level not reached yet plays it without unlocking anything", async () => {
  sdk.challenge = { mode: "level", seed: "40", score: 1, unit: "points", rules: "u0-0-0-0-0-0.n0" };
  play();
  expect(await screen.findByRole("heading", { name: "Level 40" })).toBeTruthy();
  await playOut();
  if (session().score > 1) expect(await screen.findByText("You beat the challenge's 1!")).toBeTruthy();
  // A challenge is that one round: it offers no next level.
  expect(await screen.findByText(/^(Play again|Try again)$/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Next level" })).toBeNull();
  expect(calls.earn).not.toHaveBeenCalled();
  // Nor badges, during play or after it.
  expect(calls.unlock).not.toHaveBeenCalled();
  // No level is cleared or unlocked by it.
  expect((stored.get("gemsurge") as { stars: string }).stars).toBe("");
});

test("a challenge for another game, or a malformed one, opens the menu", () => {
  for (const challenge of [
    { mode: "ladder", seed: "2026-11-16", score: 10, unit: "digits" as const },
    // Without the rules it was played with, it can't be a fair match.
    { mode: "level", seed: "1", score: 10, unit: "points" as const },
  ]) {
    sdk.challenge = challenge;
    play();
    expect(screen.getByRole("heading", { name: /Gem Surge/ })).toBeTruthy();
    cleanup();
  }
});


test("a friend's level challenge is played with the friend's upgrades, not the player's", async () => {
  // The player owns +1 move; the friend had none.
  owned.push("moves-1");
  sdk.challenge = { mode: "level", seed: "1", score: 100, unit: "points", rules: "u0-0-0-0-0-0.n0" };
  play();
  await screen.findByRole("heading", { name: "Level 1" });
  await waitFor(() => expect(screen.getByText(/so it's a fair match/)).toBeTruthy());
  // Level 1 has 26 moves, and no Supernova to set off.
  expect(session().movesLeft).toBe(26);
  expect((screen.getByRole("button", { name: /Supernova/ }) as HTMLButtonElement).disabled).toBe(true);
});

test("a friend's upgrades last for retries of the challenge, and end at the menu", async () => {
  owned.push("moves-1");
  sdk.challenge = { mode: "level", seed: "1", score: 100, unit: "points", rules: "u2-0-0-0-0-0.n0" };
  play();
  await screen.findByRole("heading", { name: "Level 1" });
  // The player's own upgrades are known before they are compared.
  await waitFor(() => expect(screen.getByText(/so it's a fair match/)).toBeTruthy());
  expect(session().movesLeft).toBe(28);
  await playOut();
  // Trying the challenge again keeps the friend's upgrades.
  fireEvent.click(await screen.findByRole("button", { name: /Try again|Play again/ }));
  expect(session().movesLeft).toBe(28);
  // Back at the menu, the same level is played with the player's own.
  fireEvent.click(screen.getByRole("button", { name: "Menu" }));
  fireEvent.click(screen.getByRole("button", { name: "Level 1" }));
  expect(session().movesLeft).toBe(27);
  expect(screen.queryByText(/so it's a fair match/)).toBeNull();
});

test("a friend's better upgrades and Supernovas are lent for the round, which pays nothing", async () => {
  const saved = empty();
  saved.novasWon = 0;
  sdk.challenge = { mode: "level", seed: "1", score: 100, unit: "points", rules: "u2-0-0-0-0-0.n1" };
  play(saved);
  await screen.findByRole("heading", { name: "Level 1" });
  expect(session().movesLeft).toBe(28);
  // The friend set off one Supernova, so the player may too, without one of their own.
  const nova = () => screen.getByRole("button", { name: /Supernova/ }) as HTMLButtonElement;
  await waitFor(() => expect(nova().disabled).toBe(false));
  expect(nova().getAttribute("aria-label")).toBe("Supernova ×1");
  await act(async () => fireEvent.click(nova()));
  expect(session().novas).toBe(1);
  expect(nova().getAttribute("aria-label")).toBe("Supernova ×0");
  await playOut();
  // More than the player owns, so the round is for the score alone.
  expect(calls.earn).not.toHaveBeenCalled();
  expect(calls.unlock).not.toHaveBeenCalled();
  // The score is posted under the friend's challenge, so the round offers
  // no challenge of its own: that would be the same one again.
  await vi.waitFor(() => expect(calls.result).toHaveBeenCalledTimes(1));
  await screen.findByRole("button", { name: /Play again|Try again/ });
  expect(screen.queryByRole("button", { name: /Challenge anyone/ })).toBeNull();
  expect(calls.link).not.toHaveBeenCalled();
});

test("the player's own challenge is their score to beat", async () => {
  sdk.challenge = { mode: "level", seed: "1", score: 999999, unit: "points", rules: "u0-0-0-0-0-0.n0", mine: true };
  play();
  await screen.findByRole("heading", { name: "Level 1" });
  await waitFor(() => expect(screen.getByText("Your upgrades and Supernovas from that round.")).toBeTruthy());
  expect(screen.queryByText(/so it's a fair match/)).toBeNull();
  await playOut();
  expect(await screen.findByText(/^Your score to beat: 999,999\. [\d,]+ more to beat it\.$/)).toBeTruthy();
});

test("an older dingn without challengeResult still ends a challenge round", async () => {
  delete (sdk as Partial<DingnGame>).challengeResult;
  sdk.challenge = { mode: "daily", seed: "2026-11-01", score: 999999, unit: "points", rules: "u0-0-0-0-0-0.n0" };
  play();
  await playOut();
  expect(await screen.findByText(/The score to beat is 999,999\./)).toBeTruthy();
  expect(screen.queryByText(/Place \d+ of/)).toBeNull();
});

test("a round away from the friend's challenge reports no result", async () => {
  sdk.challenge = { mode: "level", seed: "1", score: 100, unit: "points", rules: "u0-0-0-0-0-0.n0" };
  play();
  await act(async () => {});
  fireEvent.click(screen.getAllByRole("button", { name: "Menu" })[0]);
  fireEvent.click(screen.getByRole("button", { name: /Daily board/ }));
  await playOut();
  await vi.waitFor(() => expect(calls.roundEnded).toHaveBeenCalledTimes(1));
  expect(calls.result).not.toHaveBeenCalled();
});

test("a signed-out visitor who takes a challenge gets dingn's sign-in box, not a link of the game's", async () => {
  fakeSdk(false);
  sdk.challenge = { mode: "daily", seed: "2026-11-01", score: 999999, unit: "points", rules: "u0-0-0-0-0-0.n0" };
  // dingn holds a visitor's score until they sign in, and may not rank it yet.
  calls.result.mockResolvedValue({ beat: false, posted: false, best: 0, rank: null, players: 4 });
  play();
  await playOut();
  await screen.findByRole("button", { name: /Play again|Try again/ });
  // dingn adds the challenge's own line to its box after challengeResult.
  expect(calls.showSignIn).toHaveBeenCalledWith(["score"]);
  expect(document.body.textContent).not.toMatch(/sign in/i);
  cleanup();
  // When dingn says where the score would stand, the place is shown too.
  calls.result.mockResolvedValue({ beat: false, posted: false, best: 0, rank: 3, players: 4 });
  play();
  await playOut();
  expect(await screen.findByText("You would be No. 3 of 4.")).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/sign in/i);
});

test("Challenge anyone asks dingn to sign a visitor in before challenging", async () => {
  fakeSdk(false);
  const signIn = vi.fn();
  sdk.requestSignIn = signIn;
  play();
  fireEvent.click(screen.getByRole("button", { name: "Daily board" }));
  await playOut();
  // A challenge belongs to an account, so a visitor's button opens dingn's sign-in.
  fireEvent.click(await screen.findByRole("button", { name: /Challenge anyone/ }));
  expect(signIn).toHaveBeenCalledTimes(1);
  expect(calls.link).not.toHaveBeenCalled();
});

test("a round that already has someone's challenge offers to join it", async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  const standing = vi.fn(async () => ({ name: "Ada", score: 2110, mine: false, rank: 2, players: 5 }));
  sdk.challengeStanding = standing;
  play();
  fireEvent.click(screen.getByRole("button", { name: "Daily board" }));
  await playOut();
  // dingn is asked about this round and score; nothing is posted by asking.
  expect(await screen.findByText("Ada already has a challenge on this round. You would be No. 2 of 5.")).toBeTruthy();
  expect(standing).toHaveBeenCalledWith(expect.objectContaining({ mode: "daily", score: session().score, unit: "points" }));
  expect(calls.link).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /Challenge anyone/ })).toBeNull();
  // Joining is the player's choice: the button posts the score and gives the link.
  await act(async () => fireEvent.click(screen.getByRole("button", { name: /Join the challenge/ })));
  expect(calls.link).toHaveBeenCalledTimes(1);
});

test("the player's own challenge, or a dingn that can't say, leaves Challenge anyone", async () => {
  sdk.challengeStanding = async () => ({ name: "Ada", score: 10, mine: true, rank: 1, players: 1 });
  play();
  fireEvent.click(screen.getByRole("button", { name: "Daily board" }));
  await playOut();
  expect(await screen.findByRole("button", { name: /Challenge anyone/ })).toBeTruthy();
  expect(screen.queryByText(/already has a challenge/)).toBeNull();
  cleanup();
  sdk.challengeStanding = async () => {
    throw Object.assign(new Error("old"), { code: "unknown_method" });
  };
  play();
  fireEvent.click(screen.getByRole("button", { name: "Daily board" }));
  await playOut();
  expect(await screen.findByRole("button", { name: /Challenge anyone/ })).toBeTruthy();
});

test("a visitor is told about the round's challenge and can ask to join it", async () => {
  fakeSdk(false);
  sdk.challengeStanding = async () => ({ name: "Ada", score: 2110, mine: false, rank: null, players: 60 });
  play();
  fireEvent.click(screen.getByRole("button", { name: "Daily board" }));
  await playOut();
  expect(await screen.findByText("Ada already has a challenge on this round.")).toBeTruthy();
  expect(screen.getByRole("button", { name: /Join the challenge/ })).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/sign in/i);
});
