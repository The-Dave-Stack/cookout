import type { Array as Arr } from "effect";

const SESSION_ID_PLACEHOLDER = "{session-id}";
const ANTIGRAVITY_HARNESS = "antigravity";
const CLAUDE_CODE_HARNESS = "claude-code";
const LOCK_CONFLICT_EXIT_CODE = 75;
const ANTIGRAVITY_WAKE_SETTINGS = '{"permissions":{"allow":["command(cookout)"]}}';
const ANTIGRAVITY_OPEN_GUARD_MATCH = String.raw`$1 != self && $1 != parent { is_agy = ($2 ~ /(^|\/)agy$/) || ($2 ~ /(^|\/)(sh|bash|dash|zsh|node|bun|deno)$/ && $3 != "-c" && $3 ~ /(^|\/)agy$/); if (is_agy) { for (i = 3; i <= NF; i++) { if ($i == sid || $i == "--resume=" sid) { found = 1; exit 0 } } } } END { exit(found ? 0 : 1) }`;
const ANTIGRAVITY_OPEN_GUARD = `if ps -ww -eo pid=,args= </dev/null 2>/dev/null | awk -v sid="$1" -v self="$$" -v parent="$PPID" '${ANTIGRAVITY_OPEN_GUARD_MATCH}'; then exit ${String(LOCK_CONFLICT_EXIT_CODE)}; fi`;
const ANTIGRAVITY_WAKE_SCRIPT = `${ANTIGRAVITY_OPEN_GUARD}; inbox=$(cat); exec agy --resume "$1" --settings '${ANTIGRAVITY_WAKE_SETTINGS}' -p "$inbox"`;

const antigravityWakeCommand: Arr.NonEmptyReadonlyArray<string> = [
  "sh",
  "-c",
  ANTIGRAVITY_WAKE_SCRIPT,
  "_",
  SESSION_ID_PLACEHOLDER,
];

const claudeCodeWakeCommand: Arr.NonEmptyReadonlyArray<string> = [
  "claude",
  "--bg",
  "--resume",
  SESSION_ID_PLACEHOLDER,
  "--allowedTools",
  "Bash(cookout:*)",
];

const oldClaudeCodeWakeCommand: Arr.NonEmptyReadonlyArray<string> = [
  "claude",
  "-p",
  "--resume",
  SESSION_ID_PLACEHOLDER,
  "--allowedTools",
  "Bash(cookout:*)",
];

function defaultWakeCommandFor(harness: string): Arr.NonEmptyReadonlyArray<string> {
  if (harness === ANTIGRAVITY_HARNESS) {
    return antigravityWakeCommand;
  }
  return claudeCodeWakeCommand;
}

export {
  CLAUDE_CODE_HARNESS,
  LOCK_CONFLICT_EXIT_CODE,
  SESSION_ID_PLACEHOLDER,
  claudeCodeWakeCommand,
  defaultWakeCommandFor,
  oldClaudeCodeWakeCommand,
};
