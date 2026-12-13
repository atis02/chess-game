import { expect, test, type Page } from "@playwright/test";

const sq = (page: Page, square: string) => page.locator(`[data-square="${square}"]`).first();

async function clickMove(page: Page, from: string, to: string) {
  await sq(page, from).click();
  await sq(page, to).click();
}

/**
 * With Cache Components, Next.js keeps recently visited routes mounted but hidden
 * (React <Activity>), so always target the visible copy.
 */
const tid = (page: Page, id: string) => page.getByTestId(id).filter({ visible: true });
const moveList = (page: Page) => tid(page, "move-list");

test("two players create, join, play in sync, survive a refresh and agree a draw", async ({ browser }) => {
  const hostCtx = await browser.newContext();
  const guestCtx = await browser.newContext();
  const host = await hostCtx.newPage();
  const guest = await guestCtx.newPage();

  // Host creates a private game.
  await host.goto("/");
  await host.getByLabel("Ваше имя").fill("Atamyrat");
  await tid(host, "tc-3+2").click();
  await tid(host, "create-game").click();
  await expect(host).toHaveURL(/\/game\/[0-9a-f-]{36}$/);
  const invite = await tid(host, "invite-link").inputValue();
  expect(invite).toMatch(/\?invite=[A-Za-z0-9_-]{43}$/);
  await expect(tid(host, "status-line")).toHaveText(/Ожидаем подключения соперника/);

  // Friend opens the link and joins as Black.
  await guest.goto(invite);
  await expect(guest.getByText("Atamyrat приглашает вас сыграть")).toBeVisible();
  await guest.getByLabel("Ваше имя").fill("Дмитрий");
  await tid(guest, "join-game").click();
  await expect(guest).toHaveURL(/\/game\/[0-9a-f-]{36}$/); // invite removed from the address bar
  await expect(tid(guest, "name-w")).toHaveText("Atamyrat");
  await expect(tid(host, "name-b")).toHaveText("Дмитрий");
  await expect(tid(host, "status-line")).toHaveText("Ваш ход");
  await expect(tid(guest, "status-line")).toHaveText(/Ход соперника/);

  // Black cannot move out of turn: clicking its own pawn selects nothing.
  await clickMove(guest, "e7", "e5");
  await expect(moveList(guest)).toHaveText(/Ходов пока нет/);

  // Moves propagate both ways.
  await clickMove(host, "e2", "e4");
  await expect(moveList(guest)).toContainText("e4");
  await expect(tid(guest, "status-line")).toHaveText("Ваш ход");
  await clickMove(guest, "e7", "e5");
  await expect(moveList(host)).toContainText("e5");
  await clickMove(host, "g1", "f3");
  await expect(moveList(guest)).toContainText("Nf3");

  // Clocks are running for Black after White's move.
  await expect(tid(guest, "clock-b")).not.toHaveText("3:00", { timeout: 5_000 });

  // A third visitor with the same invitation is turned away.
  const thirdCtx = await browser.newContext();
  const third = await thirdCtx.newPage();
  await third.goto(invite);
  await expect(third.getByRole("heading", { name: /Партия заполнена/ })).toBeVisible();
  await thirdCtx.close();

  // Refresh restores the game from the server.
  await guest.reload();
  await expect(moveList(guest)).toContainText("Nf3");
  await expect(tid(guest, "status-line")).toHaveText("Ваш ход");

  // Close and reopen the host's browser tab entirely: the seat persists in localStorage.
  const url = host.url();
  await host.close();
  const host2 = await hostCtx.newPage();
  await host2.goto(url);
  await expect(moveList(host2)).toContainText("Nf3");

  // Draw offer → accept.
  await tid(guest, "offer-draw").click();
  await tid(guest, "offer-draw-confirm").click();
  await expect(tid(host2, "draw-offer")).toBeVisible();
  await tid(host2, "accept-draw").click();
  await expect(tid(host2, "game-over")).toContainText("Ничья по соглашению");
  await expect(tid(guest, "game-over")).toContainText("Ничья по соглашению");

  // History shows the finished game and statistics.
  await host2.goto("/history");
  await expect(tid(host2, "history-row")).toHaveCount(1);
  await expect(tid(host2, "stat-draws")).toHaveText("1");
  await expect(tid(host2, "history-row")).toContainText("против Дмитрий");

  await hostCtx.close();
  await guestCtx.close();
});

test("checkmate, rematch with swapped colours, resign and review", async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await a.goto("/");
  await a.getByLabel("Ваше имя").fill("White");
  await tid(a, "tc-unlimited").click();
  await tid(a, "create-game").click();
  const invite = await tid(a, "invite-link").inputValue();
  await b.goto(invite);
  await b.getByLabel("Ваше имя").fill("Black");
  await tid(b, "join-game").click();
  await expect(tid(a, "status-line")).toHaveText("Ваш ход");

  // Scholar's-mate style quick game: 1.f3 e5 2.g4 Qh4#
  await clickMove(a, "f2", "f3");
  await expect(moveList(b)).toContainText("f3");
  await clickMove(b, "e7", "e5");
  await expect(moveList(a)).toContainText("e5");
  await clickMove(a, "g2", "g4");
  await expect(moveList(b)).toContainText("g4");
  await clickMove(b, "d8", "h4");
  await expect(tid(a, "game-over")).toContainText("Вы проиграли");
  await expect(tid(b, "game-over")).toContainText("Вы победили!");
  await expect(tid(a, "status-line")).toHaveText(/Мат — победа чёрных/);

  // Rematch: colours swap.
  await tid(b, "rematch").click();
  await expect(b).toHaveURL(/\/game\//);
  await expect(tid(a, "accept-rematch")).toBeVisible();
  await tid(a, "accept-rematch").click();
  await expect(tid(b, "status-line")).toHaveText("Ваш ход"); // Black player now has White
  await expect(tid(a, "name-w")).toHaveText("Black");

  // Resign in the rematch.
  await tid(a, "resign").click();
  await tid(a, "resign-confirm").click();
  await expect(tid(b, "game-over")).toContainText("Вы победили!");

  // Review page steps through moves.
  await b.goto(b.url() + "/analysis");
  await expect(b.getByText("Разбор партии").first()).toBeVisible();
});

test("invalid invitation and unknown game show friendly errors", async ({ page }) => {
  await page.goto("/game/00000000-0000-4000-8000-000000000000?invite=" + "x".repeat(43));
  await expect(page.getByRole("heading", { name: "Приглашение недействительно" })).toBeVisible();
  await page.goto("/game/not-a-game");
  await expect(page.getByRole("heading", { name: "Партия не найдена" })).toBeVisible();
  await page.goto("/game/00000000-0000-4000-8000-000000000000");
  await expect(page.getByRole("heading", { name: "Частная партия" })).toBeVisible();
});

async function startPair(browser: import("@playwright/test").Browser, guestViewport?: { width: number; height: number }) {
  const host = await (await browser.newContext()).newPage();
  const guest = await (await browser.newContext(guestViewport ? { viewport: guestViewport, hasTouch: true, isMobile: true } : {})).newPage();
  await host.goto("/");
  await host.getByLabel("Ваше имя").fill("Хозяин");
  await host.getByTestId("tc-unlimited").click();
  await host.getByTestId("create-game").click();
  const invite = await tid(host, "invite-link").inputValue();
  await guest.goto(invite);
  await guest.getByLabel("Ваше имя").fill("Гость");
  await guest.getByTestId("join-game").click();
  await expect(tid(host, "status-line")).toHaveText("Ваш ход");
  return { host, guest };
}

async function play(pages: Page[], moves: [string, string][]) {
  for (let i = 0; i < moves.length; i++) {
    const p = pages[i % 2];
    await expect(tid(p, "status-line")).toHaveText("Ваш ход");
    await clickMove(p, moves[i][0], moves[i][1]);
  }
}

const squareBg = (page: Page, square: string) =>
  sq(page, square).evaluate((el) => (el.lastElementChild as HTMLElement | null)?.getAttribute("style") ?? "");

test("castling squares are highlighted in their own colour and clicking the rook castles", async ({ browser }) => {
  const { host, guest } = await startPair(browser);
  await play([host, guest], [["e2", "e4"], ["e7", "e5"], ["g1", "f3"], ["b8", "c6"], ["f1", "c4"], ["g8", "f6"]]);
  await expect(tid(host, "status-line")).toHaveText("Ваш ход");
  await sq(host, "e1").click();
  await expect.poll(() => squareBg(host, "g1")).toContain("255, 186, 40"); // castling destination (amber)
  await expect.poll(() => squareBg(host, "h1")).toContain("255, 186, 40"); // rook to castle with
  await expect.poll(() => squareBg(host, "e2")).toContain("20, 85, 30"); // ordinary king move stays green
  await sq(host, "h1").click(); // tap the rook to castle
  await expect(moveList(guest)).toContainText("O-O");
  for (const s of ["e1", "g1", "h1", "f1"]) await expect.poll(() => squareBg(guest, s)).toContain("255, 170, 30");
});

test("3D board: tap-to-move works and the preference persists", async ({ browser }) => {
  const { host, guest } = await startPair(browser);
  await tid(host, "toggle-3d").click();
  await expect(tid(host, "chessboard")).toHaveAttribute("data-view", "3d");
  await clickMove(host, "e2", "e4");
  await expect(moveList(guest)).toContainText("e4");
  await host.reload();
  await expect(tid(host, "chessboard")).toHaveAttribute("data-view", "3d");
});

test("mobile: the page does not scroll when moves are played", async ({ browser }) => {
  const { host, guest } = await startPair(browser, { width: 390, height: 844 });
  const scrollY = () => guest.evaluate(() => window.scrollY);
  expect(await scrollY()).toBe(0);
  const moves: [string, string][] = [["e2", "e4"], ["e7", "e5"], ["g1", "f3"], ["b8", "c6"], ["f1", "c4"], ["g8", "f6"], ["d2", "d3"], ["f8", "c5"]];
  for (let i = 0; i < moves.length; i++) {
    const p = i % 2 === 0 ? host : guest;
    await expect(tid(p, "status-line")).toHaveText("Ваш ход");
    await clickMove(p, moves[i][0], moves[i][1]);
    await expect(tid(guest, "move-strip")).toContainText(i === 2 ? "Nf3" : i === 4 ? "Bc4" : "");
    expect(await scrollY()).toBe(0);
  }
});

test("engine analysis, AI coach review, head-to-head score and lessons in history", async ({ browser }) => {
  test.setTimeout(180_000);
  const { host, guest } = await startPair(browser);
  // Fool's mate: the host (White) blunders with g4 and is mated.
  await play([host, guest], [["f2", "f3"], ["e7", "e5"], ["g2", "g4"], ["d8", "h4"]]);
  await expect(tid(host, "game-over")).toContainText("Вы проиграли");

  await host.goto(host.url().replace(/#.*$/, "") + "/analysis");
  await tid(host, "run-engine").click();
  await expect(tid(host, "accuracy-w")).toBeVisible({ timeout: 120_000 });
  await expect(tid(host, "move-list")).toContainText("g4??");
  await host.getByRole("button", { name: /g4/ }).click();
  await expect(tid(host, "move-verdict")).toContainText("Зевок");

  await tid(host, "ask-coach").click();
  await expect(tid(host, "coach-report")).toContainText("Тестовый разбор партии против Гость");
  await expect(tid(host, "coach-report")).toContainText("Запомни на следующие партии");
  // The report is saved: it is there again after a reload, without asking.
  await host.reload();
  await expect(tid(host, "coach-report")).toBeVisible();

  await host.goto("/history");
  await expect(tid(host, "h2h-score").first()).toHaveText(/0\s*:\s*1/);
  await expect(tid(host, "h2h-draws").first()).toContainText("ничьих: 0");
  await expect(tid(host, "lessons")).toContainText("Перед каждым ходом проверяй");
  await expect(tid(host, "account-banner")).toBeVisible();
});
