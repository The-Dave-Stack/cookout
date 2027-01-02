import { Array as Arr, Effect, FileSystem, Option, Path, String as Str } from "effect";
import type { CliResult, CommandLineNeeds, TestCookout, WakeBoard } from "../../../testing/server.ts";
import {
  TestCookout as Cookout,
  commandLineServices,
  eventsOfKind,
  freshStateFolder,
  mention,
  registeredAgentsIn,
  registrationIn,
  runCookout,
  startRunner,
  testCookout,
  untilRunnerEvents,
  wakeBoard,
} from "../../../testing/server.ts";
import { expect, it } from "@effect/vitest";
import type { Scope } from "effect";

type Env = Readonly<Record<string, string>>;
type Needs = CommandLineNeeds | TestCookout | Scope.Scope;

const EXIT_SUCCESS = 0;
const EXIT_FAILURE = 1;
const ONE = 1;
const PRIVATE_FOLDER = 0o700;
const PRIVATE_FILE = 0o600;
const EXECUTABLE = 0o755;
const DEAD_PID = 4_194_305;
const BRIGID = "brigid";
const ONE_AT_A_TIME = { concurrency: 1 } as const;
const ANTIGRAVITY_WAKE_SETTINGS = '{"permissions":{"allow":["command(cookout)"]}}';
const ANTIGRAVITY_OPEN_GUARD_MATCH = String.raw`$1 != self && $1 != parent { is_agy = ($2 ~ /(^|\/)agy$/) || ($2 ~ /(^|\/)(sh|bash|dash|zsh|node|bun|deno)$/ && $3 != "-c" && $3 ~ /(^|\/)agy$/); if (is_agy) { for (i = 3; i <= NF; i++) { if ($i == sid || $i == "--resume=" sid) { found = 1; exit 0 } } } } END { exit(found ? 0 : 1) }`;
const ANTIGRAVITY_OPEN_GUARD = `if ps -ww -eo pid=,args= </dev/null 2>/dev/null | awk -v sid="$1" -v self="$$" -v parent="$PPID" '${ANTIGRAVITY_OPEN_GUARD_MATCH}'; then exit 75; fi`;
const ANTIGRAVITY_WAKE_SCRIPT = `${ANTIGRAVITY_OPEN_GUARD}; inbox=$(cat); exec agy --resume "$1" --settings '${ANTIGRAVITY_WAKE_SETTINGS}' -p "$inbox"`;

interface AgyIds {
  readonly conversation?: string;
  readonly root?: string;
}

function agyEnv(shared: Env, { conversation, root }: AgyIds = {}): Env {
  const withRoot = Option.match(Option.fromNullishOr(root), {
    onNone: () => shared,
    onSome: (value) => ({ ...shared, ANTIGRAVITY_ROOT_CONVERSATION_ID: value }),
  });
  const withConversation = Option.match(Option.fromNullishOr(conversation), {
    onNone: () => withRoot,
    onSome: (value) => ({ ...withRoot, ANTIGRAVITY_CONVERSATION_ID: value }),
  });
  return { ...withConversation, ANTIGRAVITY_AGENT: "1" };
}

function runSteps(
  steps: readonly { readonly args: readonly string[]; readonly env: Env }[],
): Effect.Effect<readonly CliResult[], never, CommandLineNeeds> {
  return Effect.forEach(steps, runCookout, ONE_AT_A_TIME);
}

function joinAgyWake({
  on,
  root,
}: {
  readonly on: WakeBoard;
  readonly root: string;
}): Effect.Effect<{ readonly env: Env; readonly result: CliResult; readonly token: string }, never, Needs> {
  return Effect.gen(function* joinAntigravityAgent() {
    const cookout = yield* Cookout;
    const agent = yield* cookout.createIdentity(BRIGID, { owner: "ada" });
    const env = agyEnv(
      {
        COOKOUT_STATE_DIR: on.folder,
        COOKOUT_TOKEN: agent.token,
        COOKOUT_URL: on.url,
        PATH: `${on.folder}/bin:/usr/bin:/bin`,
      },
      { root },
    );
    const result = yield* runCookout({ args: ["join", "--as", BRIGID, "--wake"], env });
    return { env, result, token: agent.token };
  });
}

function runRootPrecedenceSteps(
  shared: Env,
  token: string,
): Effect.Effect<readonly CliResult[], never, CommandLineNeeds> {
  const parent = agyEnv(shared, { conversation: "child-1", root: "root-1" });
  const sibling = agyEnv(shared, { conversation: "child-2", root: "root-1" });
  const otherRoot = agyEnv(shared, { conversation: "child-1", root: "root-2" });
  const fallbackOnly = agyEnv(shared, { conversation: "solo-conv" });
  const noId = agyEnv(shared);
  return runSteps([
    { args: ["join", "--as", BRIGID], env: { ...parent, COOKOUT_TOKEN: token } },
    { args: ["whoami"], env: sibling },
    { args: ["whoami"], env: otherRoot },
    { args: ["join", "--as", BRIGID], env: { ...noId, COOKOUT_TOKEN: token } },
    { args: ["leave"], env: sibling },
    { args: ["whoami"], env: parent },
    { args: ["join", "--as", BRIGID], env: { ...fallbackOnly, COOKOUT_TOKEN: token } },
    { args: ["whoami"], env: fallbackOnly },
  ]);
}

function joinLockPathIn(folder: string): Effect.Effect<string, never, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* findJoinLockPath() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const sessionsDir = path.join(folder, "agent-sessions");
    const entries = yield* Effect.orDie(fs.readDirectory(sessionsDir));
    const stateFile = Option.getOrElse(Arr.findFirst(entries, Str.endsWith(".json")), () => "");
    return path.join(sessionsDir, Str.replace(".json", ".join.lock")(stateFile));
  });
}

function countRegistrationsIn(folder: string): Effect.Effect<number, never, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* countRegistrationFiles() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const files = yield* Effect.orDie(fs.readDirectory(path.join(folder, "agent-sessions")));
    return Arr.filter(files, Str.endsWith(".registration.json")).length;
  });
}

function startAndCheckAgyRunner(
  on: WakeBoard,
): Effect.Effect<{ readonly said: readonly unknown[]; readonly status: CliResult }, never, Needs> {
  return Effect.gen(function* checkDefaultAgyRunner() {
    const runner = yield* startRunner({ COOKOUT_STATE_DIR: on.folder });
    const said = yield* runner.wakeCommandLines;
    const status = yield* runCookout({ args: ["runner", "status", "--json"], env: { COOKOUT_STATE_DIR: on.folder } });
    yield* runner.stop;
    return { said, status };
  });
}

it.effect(
  "antigravity prefers ANTIGRAVITY_ROOT_CONVERSATION_ID over ANTIGRAVITY_CONVERSATION_ID for join, whoami, and leave",
  () =>
    Effect.gen(function* rootConversationPrecedence() {
      const cookout = yield* Cookout;
      const aide = yield* cookout.createIdentity(BRIGID);
      const folder = yield* freshStateFolder;
      const results = yield* runRootPrecedenceSteps(
        { COOKOUT_STATE_DIR: folder, COOKOUT_URL: cookout.url },
        aide.token,
      );

      expect(results).toMatchObject([
        { exitCode: EXIT_SUCCESS, stdoutJson: { identity: BRIGID } },
        { exitCode: EXIT_SUCCESS, stdoutJson: { identity: { name: BRIGID }, source: "agent session token" } },
        { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "not_joined" } } },
        { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "harness_session_missing" } } },
        { exitCode: EXIT_SUCCESS, stdoutJson: { revoked: true } },
        { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "not_joined" } } },
        { exitCode: EXIT_SUCCESS, stdoutJson: { identity: BRIGID } },
        { exitCode: EXIT_SUCCESS, stdoutJson: { identity: { name: BRIGID } } },
      ]);
    }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

it.effect(
  "antigravity default wake command uses headless agy -p with scoped cookout allowlist, and runner emits no Claude warning",
  () =>
    Effect.gen(function* defaultAgyWake() {
      const path = yield* Path.Path;
      const on = yield* wakeBoard;
      const { env, result } = yield* joinAgyWake({ on, root: "conv-42" });
      const file = yield* registrationIn(on.folder);
      const { said, status } = yield* startAndCheckAgyRunner(on);

      expect(result).toMatchObject({ exitCode: EXIT_SUCCESS });
      expect(file).toStrictEqual({
        content: {
          agent: BRIGID,
          directory: path.resolve("."),
          harness: "antigravity",
          path: env["PATH"],
          sessionId: "conv-42",
          url: on.url,
          wakeCommand: ["sh", "-c", ANTIGRAVITY_WAKE_SCRIPT, "_", "conv-42"],
        },
        mode: PRIVATE_FILE,
        stateFileExists: true,
      });
      expect(said).toStrictEqual([]);
      expect(status.stdoutJson).not.toHaveProperty("registrations.0.liveDelivery");
    }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

function installStubAgy(on: WakeBoard): Effect.Effect<string, never, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* writeStubAgy() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const bin = path.join(on.folder, "bin");
    const argsFile = path.join(on.folder, "agy-args.txt");
    const stub = path.join(bin, "agy");
    yield* Effect.orDie(fs.makeDirectory(bin, { mode: PRIVATE_FOLDER, recursive: true }));
    yield* Effect.orDie(fs.writeFileString(stub, `#!/bin/sh\nprintf '%s\\n' "$@" > '${argsFile}'\n`));
    yield* Effect.orDie(fs.chmod(stub, EXECUTABLE));
    return argsFile;
  });
}

function runStubAgyWake(
  on: WakeBoard,
  root: string,
  text: string,
): Effect.Effect<{ readonly captured: readonly string[]; readonly exits: readonly unknown[] }, never, Needs> {
  return Effect.gen(function* executeStubAgyWake() {
    const fs = yield* FileSystem.FileSystem;
    const argsFile = yield* installStubAgy(on);
    yield* joinAgyWake({ on, root });
    const runner = yield* startRunner({ COOKOUT_STATE_DIR: on.folder });
    yield* mention({ ada: on.ada, text });
    const events = yield* untilRunnerEvents({ agent: BRIGID, on, type: "exit" });
    yield* runner.stop;
    const raw = yield* Effect.orDie(fs.readFileString(argsFile));
    return {
      captured: Arr.filter(Str.split("\n")(raw), Str.isNonEmpty),
      exits: eventsOfKind({ agent: BRIGID, type: "exit" })(events),
    };
  });
}

it.effect("antigravity default wake command forwards stdin to agy -p with --resume and scoped cookout settings", () =>
  Effect.gen(function* defaultWakeForwardsStdin() {
    const on = yield* wakeBoard;
    const { captured, exits } = yield* runStubAgyWake(on, "conv-default-wake", "@brigid hello default wake");

    expect(exits).toMatchObject([{ exitCode: EXIT_SUCCESS }]);
    expect(captured).toStrictEqual([
      "--resume",
      "conv-default-wake",
      "--settings",
      ANTIGRAVITY_WAKE_SETTINGS,
      "-p",
      expect.stringContaining("@brigid hello default wake"),
    ]);
    expect(captured).not.toContain("--dangerously-skip-permissions");
  }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

it.effect("duplicate join is prevented for an active session and force-rejoin replaces the stale registration", () =>
  Effect.gen(function* duplicatePrevention() {
    const on = yield* wakeBoard;
    const { env: firstEnv, token } = yield* joinAgyWake({ on, root: "conv-1" });
    const secondEnv = agyEnv(
      { COOKOUT_STATE_DIR: on.folder, COOKOUT_TOKEN: token, COOKOUT_URL: on.url, PATH: firstEnv["PATH"] ?? "" },
      { root: "conv-2" },
    );
    const [secondJoin, forced] = yield* runSteps([
      { args: ["join", "--as", BRIGID], env: firstEnv },
      { args: ["join", "--as", BRIGID, "--force", "--wake"], env: secondEnv },
    ]);
    const agents = yield* registeredAgentsIn(on.folder);
    const registrationCount = yield* countRegistrationsIn(on.folder);

    expect({ agents, forced, registrationCount, secondJoin }).toMatchObject({
      agents: [BRIGID],
      forced: { exitCode: EXIT_SUCCESS },
      registrationCount: ONE,
      secondJoin: { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "already_joined" } } },
    });
  }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

function joinWithPresetLock(
  lockFile: string,
  content: string,
  env: Env,
): Effect.Effect<CliResult, never, CommandLineNeeds> {
  return Effect.gen(function* writeLockAndJoin() {
    const fs = yield* FileSystem.FileSystem;
    yield* Effect.orDie(fs.writeFileString(lockFile, content, { mode: PRIVATE_FILE }));
    return yield* runCookout({ args: ["join", "--as", BRIGID], env });
  });
}

it.effect("a live join lock refuses concurrent join, while stale or corrupt join locks are cleared", () =>
  Effect.gen(function* joinLockGuard() {
    const on = yield* wakeBoard;
    const { env } = yield* joinAgyWake({ on, root: "conv-lock" });
    const lockFile = yield* joinLockPathIn(on.folder);
    yield* runCookout({ args: ["leave"], env });
    const blocked = yield* joinWithPresetLock(lockFile, `${String(process.pid)}\n`, env);
    const recoveredDead = yield* joinWithPresetLock(lockFile, `${String(DEAD_PID)}\n`, env);
    yield* runCookout({ args: ["leave"], env });
    const recoveredCorrupt = yield* joinWithPresetLock(lockFile, "not-a-pid\n", env);

    expect({ blocked, recoveredCorrupt, recoveredDead }).toMatchObject({
      blocked: { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "already_joined" } } },
      recoveredCorrupt: { exitCode: EXIT_SUCCESS, stdoutJson: { identity: BRIGID } },
      recoveredDead: { exitCode: EXIT_SUCCESS, stdoutJson: { identity: BRIGID } },
    });
  }).pipe(Effect.provide([testCookout(), commandLineServices])),
);
