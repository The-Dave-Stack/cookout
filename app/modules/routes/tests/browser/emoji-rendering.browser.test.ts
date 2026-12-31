import type { Locator, Page } from "@playwright/test";
import { adminClient, newIdentity } from "./people.ts";
import { test as base, expect } from "@playwright/test";
import type { MessageId } from "../../../sdk/index.ts";
import { inPane } from "./regions.ts";
import { logInToChannels } from "./login.ts";
import { probeFixtures } from "./probe.ts";
import { unique } from "./names.ts";

const test = base.extend(probeFixtures);

const FENCE = "```";
const RAW_MESSAGE = [
  "Ship :rocket: :smile: :+1: and hello :) <3!",
  "Keep `code :fire: :)` and https://example.com/:smile:/path and localhost:8080 and 10:30 and foo:)bar",
  `${FENCE}\nconst raw = ":rocket: :)";\n${FENCE}`,
].join("\n\n");

function feed(page: Page): Locator {
  return inPane(page).getByRole("feed", { exact: true, name: "Messages" });
}

async function openMessage(page: Page, channel: string): Promise<MessageId> {
  await adminClient().createChannel({ name: channel });
  const posted = await adminClient().createMessage({ channel, text: RAW_MESSAGE });
  const { token } = await newIdentity({ kind: "human", name: `${channel}-reader` });
  await logInToChannels({ page, token });
  await page.goto(`/#/channels/${channel}`);
  return posted.message.id;
}

test("renders shortcode emojis and bounded emoticons while preserving code, URLs, host:port, timestamps and raw storage", async ({
  page,
}) => {
  const id = await openMessage(page, unique("browser-emoji"));
  const article = feed(page).getByRole("article").first();

  await expect(article).toContainText("Ship 🚀 😄 👍 and hello 🙂 ❤️!");
  await expect(article.locator("p code")).toHaveText("code :fire: :)");
  await expect(article.locator("p a")).toHaveText("https://example.com/:smile:/path");
  await expect(article).toContainText("localhost:8080 and 10:30 and foo:)bar");
  await expect(article.locator("pre code")).toHaveText('const raw = ":rocket: :)";\n');

  const stored = await adminClient().getThread(id);

  expect(stored.parent.text).toBe(RAW_MESSAGE);
});
