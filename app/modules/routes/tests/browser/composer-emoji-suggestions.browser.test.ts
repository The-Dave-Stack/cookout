import type { Locator, Page } from "@playwright/test";
import { adminClient, newIdentity } from "./people.ts";
import { expect, test as playwrightTest } from "@playwright/test";
import { inPane } from "./regions.ts";
import { logIn } from "./login.ts";
import { probeFixtures } from "./probe.ts";
import { unique } from "./names.ts";

const test = playwrightTest.extend(probeFixtures);

interface SentExpectation {
  readonly channel: string;
  readonly page: Page;
  readonly raw: string;
  readonly shown: string;
}

async function messageBoxIn(page: Page, channel: string): Promise<Locator> {
  await adminClient().createChannel({ name: channel });
  const { token } = await newIdentity({ kind: "human", name: `${channel}-writer` });
  await logIn({ page, token, url: `/#/channels/${channel}` });
  return inPane(page).getByLabel("Message", { exact: true });
}

function shortcodeList(page: Page): Locator {
  return inPane(page).getByRole("listbox", { exact: true, name: "Emoji suggestions" });
}

function feed(page: Page): Locator {
  return inPane(page).getByRole("feed", { exact: true, name: "Messages" });
}

async function expectSent({ channel, page, raw, shown }: SentExpectation): Promise<void> {
  await page.keyboard.press("Enter");

  await expect(feed(page).getByRole("article").first()).toContainText(shown);

  const listed = await adminClient().listMessages(channel);

  expect(listed.messages.map((message) => message.text)).toStrictEqual([raw]);
}

test("typing :roc opens emoji suggestions and selecting inserts the Unicode rocket emoji", async ({ page }) => {
  const channel = unique("browser-shortcode-suggest");
  const box = await messageBoxIn(page, channel);
  await box.pressSequentially("Ship :roc");

  await expect(shortcodeList(page)).toBeVisible();
  await expect(shortcodeList(page).getByRole("option", { selected: true })).toHaveText("🚀:rocket:");

  await page.keyboard.press("Enter");

  await expect(shortcodeList(page)).toBeHidden();
  await expect(box).toHaveValue("Ship 🚀 ");
  await expect(box).toBeFocused();

  await expectSent({ channel, page, raw: "Ship 🚀 ", shown: "Ship 🚀" });
});

test("typing :) and pressing Enter sends the message without opening emoji suggestions", async ({ page }) => {
  const channel = unique("browser-shortcode-emoticon-send");
  const box = await messageBoxIn(page, channel);
  await box.pressSequentially("hello :)");

  await expect(shortcodeList(page)).toBeHidden();

  await expectSent({ channel, page, raw: "hello :)", shown: "hello 🙂" });
});
