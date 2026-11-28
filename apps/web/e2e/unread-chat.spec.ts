import { expect, test } from "@playwright/test";

test("opens at the unread boundary, groups speakers and acknowledges the end of the conversation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 660 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await page.route(/\/src\/preview\.tsx(?:\?.*)?$/u, (route) => route.fulfill({
    contentType: "text/javascript", body: 'import "/e2e/fixtures/unread-chat.tsx";'
  }));
  await page.goto("/preview.html");
  await page.evaluate(() => { document.documentElement.dataset["theme"] = "system"; });
  const row = page.getByRole("button", { name: /Субботняя прогулка/u }).and(page.locator(".chat-row"));
  await expect(row.locator(".chat-row__name")).toHaveCSS("font-weight", "700");
  await expect(row.locator(".chat-row__unread")).toHaveCSS("color", "rgb(14, 26, 40)");
  const color = await row.locator(".chat-row__avatar").evaluate((el) => getComputedStyle(el).backgroundColor);
  await row.click();
  const divider = page.getByRole("separator", { name: "Новые сообщения" });
  await expect(divider).toBeInViewport();
  expect(await divider.evaluate((el) => el.nextElementSibling?.getAttribute("data-message-id"))).toBe("2");
  const list = page.locator(".conversation__messages");
  const distance = await list.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  expect(distance).toBeGreaterThan(2);
  await expect(row).toHaveAttribute("data-unread", "true");
  await expect(page.locator(".conversation__avatar")).toHaveCSS("background-color", color);
  const gap = (id: string) => page.locator('[data-message-id="' + id + '"]').evaluate((el) =>
    el.getBoundingClientRect().top - (el.previousElementSibling?.getBoundingClientRect().bottom ?? 0)
  );
  expect(await gap("3")).toBeCloseTo(12, 0);
  expect(await gap("4")).toBeCloseTo(4, 0);
  expect(await gap("5")).toBeCloseTo(4, 0);
  await expect(page.getByText("0:00 / 0:24")).toBeVisible();
  await page.getByRole("button", { name: "К последним сообщениям" }).click();
  await expect(row).not.toHaveAttribute("data-unread");
  await expect(divider).toHaveCount(1);
  await page.getByRole("button", { name: "К списку чатов" }).click();
  await expect(row.locator(".chat-row__name")).toHaveCSS("font-weight", "500");
  await row.click();
  await expect(divider).toHaveCount(0);
  await expect(page.getByRole("button", { name: "К последним сообщениям" })).toHaveCount(0);
});
