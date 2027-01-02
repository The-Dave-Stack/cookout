import { Config, String as Str } from "effect";

const BOARD_GUIDELINES_MAX_BYTES = 32_768;

const encoder = new TextEncoder();

const boardGuidelinesSetting = Config.String("COOKOUT_BOARD_GUIDELINES").pipe(Config.withDefault(""));

const boardGuidelinesFileSetting = Config.String("COOKOUT_BOARD_GUIDELINES_FILE").pipe(Config.withDefault(""));

type GuidelinesSource = "COOKOUT_BOARD_GUIDELINES" | "COOKOUT_BOARD_GUIDELINES_FILE";

type BoardGuidelinesCheck =
  | { readonly ok: true; readonly guidelines: string | null }
  | { readonly ok: false; readonly message: string };

function utf8ByteLength(text: string): number {
  return encoder.encode(text).byteLength;
}

function checkedBoardGuidelines(text: string, source: GuidelinesSource): BoardGuidelinesCheck {
  const bytes = utf8ByteLength(text);
  if (bytes > BOARD_GUIDELINES_MAX_BYTES) {
    return {
      message: `${source} is ${String(bytes)} bytes, over the ${String(BOARD_GUIDELINES_MAX_BYTES)}-byte (32 KiB) limit.`,
      ok: false,
    };
  }
  if (Str.isEmpty(Str.trim(text))) {
    return { guidelines: null, ok: true };
  }
  return { guidelines: text, ok: true };
}

function boardGuidelinesUnreadable(filePath: string, reason: string): string {
  return `COOKOUT_BOARD_GUIDELINES_FILE (${filePath}) could not be read: ${reason}`;
}

const boardGuidelinesConfig = {
  check: checkedBoardGuidelines,
  file: boardGuidelinesFileSetting,
  inline: boardGuidelinesSetting,
  maxBytes: BOARD_GUIDELINES_MAX_BYTES,
  unreadable: boardGuidelinesUnreadable,
} as const;

export { boardGuidelinesConfig };
