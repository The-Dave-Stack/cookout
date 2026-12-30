import type { Array as Arr } from "effect";

const SESSION_ID_PLACEHOLDER = "{session-id}";
const ANTIGRAVITY_HARNESS = "antigravity";
const CLAUDE_CODE_HARNESS = "claude-code";

const antigravityWakeCommand: Arr.NonEmptyReadonlyArray<string> = ["agy", "--resume", SESSION_ID_PLACEHOLDER];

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
  SESSION_ID_PLACEHOLDER,
  claudeCodeWakeCommand,
  defaultWakeCommandFor,
  oldClaudeCodeWakeCommand,
};
