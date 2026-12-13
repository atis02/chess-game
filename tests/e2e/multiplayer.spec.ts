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
  await host.getByLabel("Your name").fill("Atamyrat");
  await tid(host, "tc-3+2").click();
  await tid(host, "create-game").click();
  await expect(host).toHaveURL(/\/game\/[0-9a-f-]{36}$/);
  const invite = await tid(host, "invite-link").inputValue();
  expect(invite).toMatch(/\?invite=[A-Za-z0-9_-]{43}$/);
  await expect(tid(host, "status-line")).toHaveText(/Waiting for your opponent/);

  // Friend opens the link and joins as Black.
  await guest.goto(invite);
  await expect(guest.getByText("Atamyrat invites you to play")).toBeVisible();
  await guest.getByLabel("Your name").fill("Дмитрий");
  await tid(guest, "join-game").click();
  await expect(guest).toHaveURL(/\/game\/[0-9a-f-]{36}$/); // invite removed from the address bar
  await expect(tid(guest, "name-w")).toHaveText("Atamyrat");
  await expect(tid(host, "name-b")).toHaveText("Дмитрий");
  await expect(tid(host, "status-line")).toHaveText("Your move");
  await expect(tid(guest, "status-line")).toHaveText(/Waiting for opponent/);

  // Black cannot move out of turn: clicking its own pawn selects nothing.
  await clickMove(guest, "e7", "e5");
  await expect(moveList(guest)).toHaveText(/No moves yet/);

  // Moves propagate both ways.
  await clickMove(host, "e2", "e4");
  await expect(moveList(guest)).toContainText("e4");
  await expect(tid(guest, "status-line")).toHaveText("Your move");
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
  await expect(third.getByRole("heading", { name: /This game is full/ })).toBeVisible();
  await thirdCtx.close();

  // Refresh restores the game from the server.
  await guest.reload();
  await expect(moveList(guest)).toContainText("Nf3");
  await expect(tid(guest, "status-line")).toHaveText("Your move");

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
  await expect(tid(host2, "game-over")).toContainText("Draw by agreement");
  await expect(tid(guest, "game-over")).toContainText("Draw by agreement");

  // History shows the finished game and statistics.
  await host2.goto("/history");
  await expect(tid(host2, "history-row")).toHaveCount(1);
  await expect(tid(host2, "stat-draws")).toHaveText("1");
  await expect(tid(host2, "history-row")).toContainText("vs Дмитрий");

  await hostCtx.close();
  await guestCtx.close();
});

test("checkmate, rematch with swapped colours, resign and review", async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await a.goto("/");
  await a.getByLabel("Your name").fill("White");
  await tid(a, "tc-unlimited").click();
  await tid(a, "create-game").click();
  const invite = await tid(a, "invite-link").inputValue();
  await b.goto(invite);
  await b.getByLabel("Your name").fill("Black");
  await tid(b, "join-game").click();
  await expect(tid(a, "status-line")).toHaveText("Your move");

  // Scholar's-mate style quick game: 1.f3 e5 2.g4 Qh4#
  await clickMove(a, "f2", "f3");
  await expect(moveList(b)).toContainText("f3");
  await clickMove(b, "e7", "e5");
  await expect(moveList(a)).toContainText("e5");
  await clickMove(a, "g2", "g4");
  await expect(moveList(b)).toContainText("g4");
  await clickMove(b, "d8", "h4");
  await expect(tid(a, "game-over")).toContainText("You lost");
  await expect(tid(b, "game-over")).toContainText("You won!");
  await expect(tid(a, "status-line")).toHaveText(/Checkmate — Black wins/);

  // Rematch: colours swap.
  await tid(b, "rematch").click();
  await expect(b).toHaveURL(/\/game\//);
  await expect(tid(a, "accept-rematch")).toBeVisible();
  await tid(a, "accept-rematch").click();
  await expect(tid(b, "status-line")).toHaveText("Your move"); // Black player now has White
  await expect(tid(a, "name-w")).toHaveText("Black");

  // Resign in the rematch.
  await tid(a, "resign").click();
  await tid(a, "resign-confirm").click();
  await expect(tid(b, "game-over")).toContainText("You won!");

  // Review page steps through moves.
  await b.goto(b.url() + "/analysis");
  await expect(b.getByText("Game review")).toBeVisible();
});

test("invalid invitation and unknown game show friendly errors", async ({ page }) => {
  await page.goto("/game/00000000-0000-4000-8000-000000000000?invite=" + "x".repeat(43));
  await expect(page.getByRole("heading", { name: "Invitation not valid" })).toBeVisible();
  await page.goto("/game/not-a-game");
  await expect(page.getByRole("heading", { name: "Game not found" })).toBeVisible();
  await page.goto("/game/00000000-0000-4000-8000-000000000000");
  await expect(page.getByRole("heading", { name: "Private game" })).toBeVisible();
});
