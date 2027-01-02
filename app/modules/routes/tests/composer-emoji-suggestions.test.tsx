import { expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { adminClient } from "./identities.ts";
import { openAt } from "./render.tsx";

const SHORTCODES = { name: "Emoji suggestions" };

async function openChannel(channel: string): Promise<() => void> {
  await adminClient().createChannel({ name: channel });
  const close = openAt({ client: adminClient(), hash: `#/channels/${channel}` });
  await screen.findByLabelText("Message");
  return close;
}

function box(): HTMLTextAreaElement {
  return screen.getByLabelText<HTMLTextAreaElement>("Message");
}

function type(text: string): void {
  fireEvent.change(box(), { target: { selectionStart: text.length, value: text } });
}

function press(key: string): void {
  fireEvent.keyDown(box(), { key });
}

function selectedOption(): string | null {
  return within(screen.getByRole("listbox", SHORTCODES)).getByRole("option", { selected: true }).textContent;
}

function moveAndRead(key: string): string | null {
  press(key);
  return selectedOption();
}

it("suggests Unicode emojis after : with at least two shortcode characters and inserts the emoji on Enter", {
  timeout: 5000,
}, async () => {
  expect.hasAssertions();

  const close = await openChannel("web-shortcode-enter");
  type("Ship it :roc");
  await screen.findByRole("listbox", SHORTCODES);

  expect(selectedOption()).toBe("🚀:rocket:");

  press("Enter");

  expect([box().value, screen.queryByRole("listbox", SHORTCODES)]).toStrictEqual(["Ship it 🚀 ", null]);

  close();
});

it("navigates shortcode suggestions with ArrowDown and ArrowUp and inserts with Tab", { timeout: 5000 }, async () => {
  expect.hasAssertions();

  const close = await openChannel("web-shortcode-arrows");
  type(":ro");
  await screen.findByRole("listbox", SHORTCODES);
  const steps = [selectedOption(), moveAndRead("ArrowDown"), moveAndRead("ArrowUp")];

  expect(steps).toStrictEqual(["🤖:robot:", "🚀:rocket:", "🤖:robot:"]);

  press("ArrowDown");
  press("Tab");

  expect(box().value).toBe("🚀 ");

  close();
});

it("dismisses shortcode suggestions with Escape", { timeout: 5000 }, async () => {
  expect.hasAssertions();

  const close = await openChannel("web-shortcode-escape");
  type("Next :ro");
  await screen.findByRole("listbox", SHORTCODES);
  press("Escape");

  expect([screen.queryByRole("listbox", SHORTCODES), box().value]).toStrictEqual([null, "Next :ro"]);

  close();
});

it("inserts the clicked shortcode suggestion", { timeout: 5000 }, async () => {
  expect.hasAssertions();

  const close = await openChannel("web-shortcode-click");
  type("Next :roc");
  const list = await screen.findByRole("listbox", SHORTCODES);
  fireEvent.mouseDown(within(list).getByRole("option", { selected: true }));

  expect(box().value).toBe("Next 🚀 ");

  close();
});

const NON_TRIGGERS = [
  ":",
  ":r",
  ":)",
  ":(",
  ":D",
  ":P",
  ":-)",
  "10:30",
  "12:45:00",
  "https://example.com",
  "http://localhost:3000",
  "foo:bar",
  ":zzz",
];

it("does not open shortcode suggestions for fewer than two chars, emoticons, timestamps, URLs or mid-word colons", {
  timeout: 5000,
}, async () => {
  expect.hasAssertions();

  const close = await openChannel("web-shortcode-non-triggers");
  const opened = NON_TRIGGERS.filter((sample) => {
    type(sample);
    return screen.queryByRole("listbox", SHORTCODES) !== null;
  });

  expect(opened).toStrictEqual([]);

  close();
});

it("still sends the message on Enter after typing an emoticon or timestamp", { timeout: 5000 }, async () => {
  expect.hasAssertions();

  const close = await openChannel("web-shortcode-send");
  type("See you at 10:30 :)");
  press("Enter");
  await waitFor(async () => {
    const listed = await adminClient().listMessages("web-shortcode-send");

    expect(listed.messages.map((message) => message.text)).toStrictEqual(["See you at 10:30 :)"]);
  });

  close();
});
