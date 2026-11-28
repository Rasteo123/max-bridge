import { expect, test } from "@playwright/test";

test("keeps the reader in place while photos load and plays voice only on tap", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/\/src\/preview\.tsx(?:\?.*)?$/u, (route) => route.fulfill({
    contentType: "text/javascript", body: 'import "/e2e/fixtures/media-chat.tsx";'
  }));
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/media/photo-*", async (route) => {
    await delayed;
    await route.fulfill({
      contentType: "image/png",
      body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgWLcTAAIZAWjYmy12AAAAAElFTkSuQmCC", "base64")
    });
  });
  let voiceRequests = 0;
  await page.route("**/api/media/voice-sample", async (route) => {
    voiceRequests++;
    await route.fulfill({ contentType: "audio/wav", body: silentWav() });
  });
  await page.goto("/preview.html");
  const frames = page.locator(".media-frame");
  await expect(frames).toHaveCount(12);
  const list = page.locator(".conversation__messages");
  await list.evaluate((el) => { el.scrollTop = el.scrollHeight / 2; });
  const geometry = () => list.evaluate((el) => [
    el.scrollTop, el.scrollHeight,
    ...Array.from(el.querySelectorAll(".media-frame"), (node) => node.getBoundingClientRect().height)
  ]);
  const before = await geometry();
  expect(Math.min(...before.slice(2))).toBeGreaterThan(70);
  release();
  await expect.poll(() => page.locator('.media-frame[data-ready="true"]').count()).toBeGreaterThan(0);
  expect(await geometry()).toEqual(before);
  expect(voiceRequests).toBe(0);
  await page.getByRole("button", { name: "К последним сообщениям" }).click();
  await page.getByRole("button", { name: "Прослушать голосовое сообщение" }).click();
  const pause = page.getByRole("button", { name: "Приостановить голосовое сообщение" });
  await expect(pause).toBeVisible();
  expect(voiceRequests).toBeGreaterThan(0);
  await expect.poll(() => page.locator("audio").evaluate((audio) => audio instanceof HTMLAudioElement ? audio.currentTime : 0)).toBeGreaterThan(0);
  await pause.click();
  await expect(page.getByRole("button", { name: "Прослушать голосовое сообщение" })).toBeVisible();
});

function silentWav(): Buffer {
  const samples = 8000 * 4;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples * 2, 40);
  return wav;
}
