const START = 0;

const SHORTCODE_EMOJIS: ReadonlyMap<string, string> = new Map([
  ["+1", "👍"],
  ["-1", "👎"],
  ["100", "💯"],
  ["alarm_clock", "⏰"],
  ["alien", "👽"],
  ["angry", "😠"],
  ["apple", "🍎"],
  ["arrow_down", "⬇️"],
  ["arrow_left", "⬅️"],
  ["arrow_right", "➡️"],
  ["arrow_up", "⬆️"],
  ["astonished", "😲"],
  ["balloon", "🎈"],
  ["bee", "🐝"],
  ["beer", "🍺"],
  ["bell", "🔔"],
  ["black_circle", "⚫"],
  ["blue_heart", "💙"],
  ["blush", "😊"],
  ["book", "📖"],
  ["bookmark", "🔖"],
  ["books", "📚"],
  ["boom", "💥"],
  ["brain", "🧠"],
  ["broken_heart", "💔"],
  ["bug", "🐛"],
  ["bulb", "💡"],
  ["butterfly", "🦋"],
  ["cactus", "🌵"],
  ["cake", "🍰"],
  ["calendar", "📅"],
  ["cat", "🐱"],
  ["check", "✅"],
  ["clap", "👏"],
  ["clipboard", "📋"],
  ["clock", "🕒"],
  ["cloud", "☁️"],
  ["clown_face", "🤡"],
  ["coffee", "☕"],
  ["collision", "💥"],
  ["computer", "💻"],
  ["confetti_ball", "🎊"],
  ["confused", "😕"],
  ["construction", "🚧"],
  ["cookie", "🍪"],
  ["cross_mark", "❌"],
  ["crossed_fingers", "🤞"],
  ["crown", "👑"],
  ["cry", "😢"],
  ["disappointed", "😞"],
  ["dog", "🐶"],
  ["earth_americas", "🌎"],
  ["evergreen_tree", "🌲"],
  ["exclamation", "❗"],
  ["exploding_head", "🤯"],
  ["expressionless", "😑"],
  ["eyes", "👀"],
  ["fire", "🔥"],
  ["flushed", "😳"],
  ["four_leaf_clover", "🍀"],
  ["frowning", "😦"],
  ["gear", "⚙️"],
  ["gem", "💎"],
  ["ghost", "👻"],
  ["gift", "🎁"],
  ["globe_with_meridians", "🌐"],
  ["green_circle", "🟢"],
  ["green_heart", "💚"],
  ["grimacing", "😬"],
  ["grin", "😁"],
  ["grinning", "😀"],
  ["hammer", "🔨"],
  ["hammer_and_wrench", "🛠️"],
  ["handshake", "🤝"],
  ["heart", "❤️"],
  ["heart_eyes", "😍"],
  ["heavy_check_mark", "✔️"],
  ["herb", "🌿"],
  ["hourglass", "⏳"],
  ["house", "🏠"],
  ["hushed", "😯"],
  ["inbox_tray", "📥"],
  ["infinity", "♾️"],
  ["joy", "😂"],
  ["key", "🔑"],
  ["keyboard", "⌨️"],
  ["laptop", "💻"],
  ["large_blue_circle", "🔵"],
  ["link", "🔗"],
  ["lock", "🔒"],
  ["loudspeaker", "📢"],
  ["mag", "🔍"],
  ["mask", "😷"],
  ["medal", "🏅"],
  ["mega", "📣"],
  ["melting_face", "🫠"],
  ["memo", "📝"],
  ["mind_blown", "🤯"],
  ["muscle", "💪"],
  ["nerd_face", "🤓"],
  ["neutral_face", "😐"],
  ["no_entry", "⛔"],
  ["no_entry_sign", "🚫"],
  ["octopus", "🐙"],
  ["ok_hand", "👌"],
  ["open_mouth", "😮"],
  ["orange_heart", "🧡"],
  ["outbox_tray", "📤"],
  ["package", "📦"],
  ["paperclip", "📎"],
  ["partying_face", "🥳"],
  ["pencil", "📝"],
  ["pencil2", "✏️"],
  ["pensive", "😔"],
  ["pizza", "🍕"],
  ["pleading_face", "🥺"],
  ["point_down", "👇"],
  ["point_left", "👈"],
  ["point_right", "👉"],
  ["point_up", "☝️"],
  ["pray", "🙏"],
  ["purple_heart", "💜"],
  ["pushpin", "📌"],
  ["question", "❓"],
  ["rage", "😡"],
  ["rain_cloud", "🌧️"],
  ["rainbow", "🌈"],
  ["raised_hands", "🙌"],
  ["recycle", "♻️"],
  ["red_circle", "🔴"],
  ["red_heart", "❤️"],
  ["relaxed", "☺️"],
  ["relieved", "😌"],
  ["robot", "🤖"],
  ["robot_face", "🤖"],
  ["rocket", "🚀"],
  ["rofl", "🤣"],
  ["rolling_eyes", "🙄"],
  ["rotating_light", "🚨"],
  ["saluting_face", "🫡"],
  ["scream", "😱"],
  ["seedling", "🌱"],
  ["ship", "🚢"],
  ["shushing_face", "🤫"],
  ["skull", "💀"],
  ["sleeping", "😴"],
  ["sleepy", "😪"],
  ["slightly_frowning_face", "🙁"],
  ["slightly_smiling_face", "🙂"],
  ["smile", "😄"],
  ["smiley", "😃"],
  ["snowflake", "❄️"],
  ["sob", "😭"],
  ["sparkles", "✨"],
  ["speech_balloon", "💬"],
  ["star", "⭐"],
  ["star2", "🌟"],
  ["star_struck", "🤩"],
  ["stop_sign", "🛑"],
  ["stopwatch", "⏱️"],
  ["sun", "☀️"],
  ["sunglasses", "😎"],
  ["sunny", "☀️"],
  ["sweat", "😓"],
  ["sweat_smile", "😅"],
  ["tada", "🎉"],
  ["tea", "🍵"],
  ["thinking", "🤔"],
  ["thinking_face", "🤔"],
  ["thought_balloon", "💭"],
  ["thumbsdown", "👎"],
  ["thumbsup", "👍"],
  ["triumph", "😤"],
  ["trophy", "🏆"],
  ["truck", "🚚"],
  ["unamused", "😒"],
  ["unicorn", "🦄"],
  ["unlock", "🔓"],
  ["upside_down_face", "🙃"],
  ["v", "✌️"],
  ["warning", "⚠️"],
  ["wave", "👋"],
  ["whale", "🐳"],
  ["white_check_mark", "✅"],
  ["white_circle", "⚪"],
  ["wink", "😉"],
  ["worried", "😟"],
  ["wrench", "🔧"],
  ["x", "❌"],
  ["yellow_circle", "🟡"],
  ["yellow_heart", "💛"],
  ["zap", "⚡"],
]);

const ASCII_EMOTICONS: ReadonlyMap<string, string> = new Map([
  [":)", "🙂"],
  [":-)", "🙂"],
  [":D", "😄"],
  [":-D", "😄"],
  [":(", "🙁"],
  [":-(", "🙁"],
  [";)", "😉"],
  [";-)", "😉"],
  [":P", "😛"],
  [":-P", "😛"],
  [":p", "😛"],
  [":-p", "😛"],
  [":O", "😮"],
  [":-O", "😮"],
  [":o", "😮"],
  [":-o", "😮"],
  [":/", "😕"],
  [":-/", "😕"],
  [":'(", "😢"],
  [":'-(", "😢"],
  [":|", "😐"],
  [":-|", "😐"],
  ["B-)", "😎"],
  ["8-)", "😎"],
  ["<3", "❤️"],
  ["</3", "💔"],
]);

const PROTECTED_SPAN =
  /[a-zA-Z][a-zA-Z0-9+.-]*:\/\/\S+|mailto:\S+|\b(?:localhost|(?:\d{1,3}\.){3}\d{1,3}|[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+):\d{1,5}\b|\b\d{1,2}:\d{2}(?::\d{2})?\b/gu;

const SHORTCODE_PATTERN = /(?<![A-Za-z0-9_]):(?<code>[a-z0-9_+-]+):(?![A-Za-z0-9_])/gu;

const EMOTICON_PATTERN =
  /(?<=^|[\s([{"'])(?:(?<emoticon>:-?\)|:-?D|:-?\(|;-?\)|:-?[Pp]|:-?[Oo]|:-?\/|:'-?\(|:-?\||[B8]-\)|<\/3)(?=$|[\s)\]},.!?;'"])|(?<heart><3)(?=[)\]},!?;'"]|\.(?!\d)|[ \t]*(?:$|\r?\n)|[ \t]+[^\p{L}\p{N}_\s]))/gu;

interface ShortcodeGlyph {
  readonly shortcode: string;
  readonly symbol: string;
}

function uniqueBySymbol(entries: readonly ShortcodeGlyph[]): readonly ShortcodeGlyph[] {
  const seen = new Set<string>();
  const unique: ShortcodeGlyph[] = [];
  for (const entry of entries) {
    if (!seen.has(entry.symbol)) {
      seen.add(entry.symbol);
      unique.push(entry);
    }
  }
  return unique;
}

function matchingShortcodes(query: string): readonly ShortcodeGlyph[] {
  const prefix: ShortcodeGlyph[] = [];
  const contains: ShortcodeGlyph[] = [];
  for (const [shortcode, symbol] of SHORTCODE_EMOJIS) {
    if (shortcode.startsWith(query)) {
      prefix.push({ shortcode, symbol });
    } else if (shortcode.includes(query)) {
      contains.push({ shortcode, symbol });
    }
  }
  return uniqueBySymbol([...prefix, ...contains]);
}

function replaceShortcode(match: string, code: string): string {
  return SHORTCODE_EMOJIS.get(code) ?? match;
}

function replaceEmoticon(match: string): string {
  return ASCII_EMOTICONS.get(match) ?? match;
}

function transformPlainSegment(segment: string): string {
  return segment.replaceAll(SHORTCODE_PATTERN, replaceShortcode).replaceAll(EMOTICON_PATTERN, replaceEmoticon);
}

function renderShortcodesInText(text: string): string {
  let result = "";
  let kept = START;
  for (const found of text.matchAll(PROTECTED_SPAN)) {
    const start = found.index;
    const [token] = found;
    result += transformPlainSegment(text.slice(kept, start)) + token;
    kept = start + token.length;
  }
  result += transformPlainSegment(text.slice(kept));
  return result;
}

export { type ShortcodeGlyph, matchingShortcodes, renderShortcodesInText };
