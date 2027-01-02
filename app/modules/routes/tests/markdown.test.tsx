import { adminClient, newIdentity } from "./identities.ts";
import { expect, it } from "vitest";
import { inPane } from "./regions.ts";
import { openAt } from "./render.tsx";

const LONG_LINE_WORDS = 60;

interface Shown {
  readonly texts: (selector: string) => readonly string[];
  readonly attributes: (selector: string, names: readonly string[]) => readonly (string | null)[];
  readonly close: () => void;
}

function shownOf(body: () => Element, close: () => void): Shown {
  return {
    attributes: (selector, names) => {
      const found = body().querySelector(selector);
      if (found === null) {
        return [];
      }
      return names.map((name) => found.getAttribute(name));
    },
    close,
    texts: (selector) => {
      const texts: string[] = [];
      for (const element of body().querySelectorAll(selector)) {
        texts.push(element.textContent);
      }
      return texts;
    },
  };
}

async function shownMessage(channel: string, text: string, seen: string): Promise<Shown> {
  const reader = await newIdentity({ kind: "human", name: `${channel}-reader` });
  await adminClient().createChannel({ name: channel });
  await adminClient().createMessage({ channel, text });
  const close = openAt({ client: reader.client, hash: `#/channels/${channel}` });
  const found = await inPane().findByText(seen);
  const body = found.closest("article");
  if (body === null) {
    throw new Error("The message is not in an article.");
  }
  return shownOf(() => body, close);
}

it("a bare URL in a message becomes a link that opens in a new tab", { timeout: 5000 }, async () => {
  expect.hasAssertions();

  const url = "https://github.com/mattpocock/cookout/issues/150";
  const shown = await shownMessage("web-md-url", `See ${url} please`, url);

  expect([shown.texts("p a"), shown.attributes("p a", ["href", "target", "rel"])]).toStrictEqual([
    [url],
    [url, "_blank", "noopener noreferrer"],
  ]);

  shown.close();
});

it("every newline in a message is a line break", { timeout: 5000 }, async () => {
  expect.hasAssertions();

  const shown = await shownMessage("web-md-breaks", "First line\nSecond line", "First line Second line");

  expect([shown.texts("p br"), shown.texts("p")]).toStrictEqual([[""], ["First line\nSecond line"]]);

  shown.close();
});

it("bold, inline code and a fenced code block render as formatting", { timeout: 5000 }, async () => {
  expect.hasAssertions();

  const shown = await shownMessage("web-md-format", "**loud** and `quiet`\n\n```\nconst done = true;\n```", "loud");

  expect([shown.texts("strong"), shown.texts("p code"), shown.texts("pre code")]).toStrictEqual([
    ["loud"],
    ["quiet"],
    ["const done = true;\n"],
  ]);

  shown.close();
});

it("a mention of me still shows marked inside formatting, but not inside code", { timeout: 5000 }, async () => {
  expect.hasAssertions();

  const shown = await shownMessage(
    "web-md-mention",
    "**ask @web-md-mention-reader** or `@web-md-mention-reader`",
    "ask",
  );

  expect([shown.texts("strong mark"), shown.texts("code"), shown.texts("code mark")]).toStrictEqual([
    ["@web-md-mention-reader"],
    ["@web-md-mention-reader"],
    [],
  ]);

  shown.close();
});

it("raw HTML in a message shows as text and a javascript: link does not link", { timeout: 5000 }, async () => {
  expect.hasAssertions();

  const shown = await shownMessage(
    "web-md-html",
    '<script>alert(1)</script>\n\nLook <img src="x" onerror="alert(2)"> [click](javascript:alert(3))',
    "<script>alert(1)</script>",
  );

  expect([shown.texts("script, img"), shown.texts("p"), shown.attributes("p a", ["href"])]).toStrictEqual([
    [],
    ["<script>alert(1)</script>", 'Look <img src="x" onerror="alert(2)"> click'],
    [""],
  ]);

  shown.close();
});

it("a long line in a plain-text code block wraps, and one in a ts block does not", { timeout: 5000 }, async () => {
  expect.hasAssertions();

  const long = Array.from({ length: LONG_LINE_WORDS }, () => "word").join(" ");
  const fence = "```";
  const text = [
    "Code blocks:",
    `${fence}\n${long}\n${fence}`,
    `${fence}text\n${long}\n${fence}`,
    `${fence}txt\n${long}\n${fence}`,
    `${fence}ts\nconst value = "${long}";\n${fence}`,
  ].join("\n\n");
  const shown = await shownMessage("web-md-wrap", text, "Code blocks:");

  expect([shown.texts("pre code[data-wrap]"), shown.texts("pre code:not([data-wrap])")]).toStrictEqual([
    [`${long}\n`, `${long}\n`, `${long}\n`],
    [`const value = "${long}";\n`],
  ]);

  shown.close();
});

const FENCE = "```";
const SHORTCODE_SAMPLE = [
  "Ship it :rocket: :thumbsup: :+1: :fire: :check: :warning: :tada: :eyes: :100: :heart: :smile:",
  "Emoticons :) :-) :D :-D :( :-( ;) ;-) :P :-P :O :-O and (:D)! <3",
  "Keep `inline :smile: :)` and https://example.com/:smile:/path and http://localhost:8080/:fire: and mailto:a@example.com",
  "Keep localhost:8080 127.0.0.1:3000 example.com:443 10:30 23:59:59 12:00 foo:)bar a:b foo:bar:baz foo:smile:bar :not_a_real_emoji:",
  `${FENCE}\nconst face = ":smile: :)";\n${FENCE}`,
].join("\n\n");

it("renders shortcode emojis and bounded ASCII emoticons while leaving code, URLs, host:port, timestamps and mid-word text untouched and storage lossless", {
  timeout: 5000,
}, async () => {
  expect.hasAssertions();

  const shown = await shownMessage("web-md-emoji", SHORTCODE_SAMPLE, "Ship it 🚀 👍 👍 🔥 ✅ ⚠️ 🎉 👀 💯 ❤️ 😄");
  const listed = await adminClient().listMessages("web-md-emoji");

  expect(shown.texts("p")).toStrictEqual([
    "Ship it 🚀 👍 👍 🔥 ✅ ⚠️ 🎉 👀 💯 ❤️ 😄",
    "Emoticons 🙂 🙂 😄 😄 🙁 🙁 😉 😉 😛 😛 😮 😮 and (😄)! ❤️",
    "Keep inline :smile: :) and https://example.com/:smile:/path and http://localhost:8080/:fire: and mailto:a@example.com",
    "Keep localhost:8080 127.0.0.1:3000 example.com:443 10:30 23:59:59 12:00 foo:)bar a:b foo:bar:baz foo:smile:bar :not_a_real_emoji:",
  ]);
  expect([shown.texts("p code"), shown.texts("pre code")]).toStrictEqual([
    ["inline :smile: :)"],
    ['const face = ":smile: :)";\n'],
  ]);
  expect(listed.messages.map((message) => message.text)).toStrictEqual([SHORTCODE_SAMPLE]);

  shown.close();
});

const HEART_SAMPLE = [
  "tarda <3 minutos",
  "<3 items",
  "<3 5",
  "<30",
  "<3.5",
  "gracias <3",
  "<3!",
  "<3.",
  "<3,",
  "<3)",
].join("\n\n");

it("keeps <3 literal before a word or number while rendering standalone <3 and punctuated <3 as a heart", {
  timeout: 5000,
}, async () => {
  expect.hasAssertions();

  const shown = await shownMessage("web-md-heart-literal", HEART_SAMPLE, "tarda <3 minutos");

  expect(shown.texts("p")).toStrictEqual([
    "tarda <3 minutos",
    "<3 items",
    "<3 5",
    "<30",
    "<3.5",
    "gracias ❤️",
    "❤️!",
    "❤️.",
    "❤️,",
    "❤️)",
  ]);

  shown.close();
});
