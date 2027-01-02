import { adminClient, newIdentity } from "./identities.ts";
import { expect, it } from "vitest";
import { inPane } from "./regions.ts";
import { openAt } from "./render.tsx";

const RADAR_TEXT = "Deploy update <3\n\n⏳ Waiting: ETA <3 minutes :rocket:";
const RADAR_DATA = { radar: { question: "ETA <3 minutes :rocket:", status: "waiting" } };

function paragraphTexts(getRoot: () => Element): readonly string[] {
  const texts: string[] = [];
  for (const element of getRoot().querySelectorAll("p")) {
    texts.push(element.textContent);
  }
  return texts;
}

async function renderedParagraphsOf(channel: string, seen: string): Promise<readonly string[]> {
  const reader = await newIdentity({ kind: "human", name: `${channel}-reader` });
  const close = openAt({ client: reader.client, hash: `#/channels/${channel}` });
  const found = await inPane().findByText(seen);
  const article = found.closest("article");
  if (article === null) {
    close();
    throw new Error("The message is not in an article.");
  }
  const paragraphs = paragraphTexts(() => article);
  close();
  return paragraphs;
}

it("seam l030 x l040: radar --waiting footer preserves <3 literal, renders :rocket:, and keeps footer intact in Web UI", {
  timeout: 10_000,
}, async () => {
  expect.hasAssertions();

  const channel = "web-seam-radar-md";
  await adminClient().createChannel({ name: channel });
  await adminClient().createMessage({ channel, data: RADAR_DATA, text: RADAR_TEXT });
  const paragraphs = await renderedParagraphsOf(channel, "⏳ Waiting: ETA <3 minutes 🚀");
  const listed = await adminClient().listMessages(channel);

  expect(paragraphs).toStrictEqual(["Deploy update ❤️", "⏳ Waiting: ETA <3 minutes 🚀"]);
  expect(listed.messages).toMatchObject([{ data: RADAR_DATA, text: RADAR_TEXT }]);
});
