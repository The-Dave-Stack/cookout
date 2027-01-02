import type { ShortcodeGlyph } from "../../views/shortcodes.ts";
import { matchingShortcodes } from "../../views/shortcodes.ts";

const START = 0;
const COLON = 1;

const typedShortcode = /(?<!\S):[a-z0-9_+-]{2,}$/iu;

interface Typed {
  readonly text: string;
  readonly caret: number;
}

interface Chosen extends Typed {
  readonly symbol: string;
}

function shortcodesTyped({ caret, text }: Typed): readonly ShortcodeGlyph[] {
  const found = typedShortcode.exec(text.slice(START, caret));
  if (found === null) {
    return [];
  }
  const query = found[START].slice(COLON).toLowerCase();
  return matchingShortcodes(query);
}

function withShortcode({ caret, symbol, text }: Chosen): Typed {
  const before = text.slice(START, caret).replace(typedShortcode, "");
  const inserted = `${symbol} `;
  return { caret: before.length + inserted.length, text: before + inserted + text.slice(caret) };
}

export { shortcodesTyped, withShortcode };
