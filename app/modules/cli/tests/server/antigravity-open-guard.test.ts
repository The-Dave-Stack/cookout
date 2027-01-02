import { Array as Arr, Effect, FileSystem, Option, Path, String as Str } from "effect";
import type { CommandLineNeeds, TestCookout, WakeBoard } from "../../../testing/server.ts";
import {
  TestCookout as Cookout,
  commandLineServices,
  eventsOfKind,
  fakeWakeCommand,
  flockBinIn,
  holdProcess,
  mention,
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
const LOCK_CONFLICT = 75;
const ONE = 1;
const TWO = 2;
const THREE = 3;
const START = 0;
const PRIVATE_FOLDER = 0o700;
const EXECUTABLE = 0o755;
const MAX_LOCK_STEM_LENGTH = 80;
const LOCK_SUFFIX = ".lock";
const BRIGID = "brigid";
const LONG_AGENT = "long-agent-name-for-lock-hash-collision-verification-01";
const OPEN_MENTION = "@brigid defer while interactive agy is open";

interface AgyEnvInput {
  readonly bin: string;
  readonly on: WakeBoard;
  readonly root: string;
  readonly token: string;
}

function agyWakeEnv({ bin, on, root, token }: AgyEnvInput): Env {
  return {
    ANTIGRAVITY_AGENT: "1",
    ANTIGRAVITY_ROOT_CONVERSATION_ID: root,
    COOKOUT_STATE_DIR: on.folder,
    COOKOUT_TOKEN: token,
    COOKOUT_URL: on.url,
    PATH: `${bin}:/usr/bin:/bin`,
  };
}

function writeExecutableScript(
  file: string,
  script: string,
): Effect.Effect<void, never, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* createExecutableScript() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* Effect.orDie(fs.makeDirectory(path.dirname(file), { mode: PRIVATE_FOLDER, recursive: true }));
    yield* Effect.orDie(fs.writeFileString(file, script));
    yield* Effect.orDie(fs.chmod(file, EXECUTABLE));
  });
}

function readNonEmptyLines(file: string): Effect.Effect<readonly string[], never, FileSystem.FileSystem> {
  return Effect.gen(function* loadNonEmptyLines() {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* Effect.orDie(fs.readFileString(file));
    return Arr.filter(Str.split("\n")(text), Str.isNonEmpty);
  });
}

function installInteractiveStubAgy(
  on: WakeBoard,
): Effect.Effect<{ readonly agyBin: string; readonly argsFile: string }, never, Needs> {
  return Effect.gen(function* writeInteractiveAgyStub() {
    const path = yield* Path.Path;
    const agyBin = path.join(on.folder, "bin", "agy");
    const argsFile = path.join(on.folder, "agy-wake-args.txt");
    const script = `#!/bin/sh
for arg in "$@"; do
  if [ "$arg" = "-p" ]; then printf '%s\\n' "$@" > '${argsFile}'; exit 0; fi
done
printf 'ready\\n'
trap 'exit 0' TERM INT
while :; do sleep 1; done
`;
    yield* writeExecutableScript(agyBin, script);
    return { agyBin, argsFile };
  });
}

interface StubAgy {
  readonly agyBin: string;
  readonly argsFile: string;
}

interface LongSequence {
  readonly afterFirst: readonly string[];
  readonly afterRepeat: readonly string[];
  readonly afterSecond: readonly string[];
}

function joinDefaultAgy(on: WakeBoard, root: string): Effect.Effect<StubAgy, never, Needs> {
  return Effect.gen(function* setupDefaultAgy() {
    const cookout = yield* Cookout;
    const path = yield* Path.Path;
    const stubs = yield* installInteractiveStubAgy(on);
    const agent = yield* cookout.createIdentity(BRIGID, { owner: "ada" });
    const bin = path.join(on.folder, "bin");
    yield* runCookout({
      args: ["join", "--as", BRIGID, "--wake"],
      env: agyWakeEnv({ bin, on, root, token: agent.token }),
    });
    return stubs;
  });
}

function runWhileInteractiveAgyOpen(agyBin: string, on: WakeBoard, root: string): Effect.Effect<void, never, Needs> {
  return Effect.scoped(
    Effect.gen(function* openAgyThenMention() {
      const interactive = yield* holdProcess({ args: ["--resume", root], program: agyBin });
      const runner = yield* startRunner({ COOKOUT_STATE_DIR: on.folder });
      yield* mention({ ada: on.ada, text: OPEN_MENTION });
      yield* untilRunnerEvents({ agent: BRIGID, count: ONE, on, type: "exit" });
      yield* runner.stop;
      yield* interactive.stop;
    }),
  );
}

function deliverAfterClose(
  on: WakeBoard,
  argsFile: string,
): Effect.Effect<{ readonly captured: readonly string[]; readonly exits: readonly unknown[] }, never, Needs> {
  return Effect.gen(function* resumeRunnerAfterClose() {
    const runner = yield* startRunner({ COOKOUT_STATE_DIR: on.folder });
    const events = yield* untilRunnerEvents({ agent: BRIGID, count: TWO, on, type: "exit" });
    yield* runner.stop;
    const captured = yield* readNonEmptyLines(argsFile);
    return { captured, exits: eventsOfKind({ agent: BRIGID, type: "exit" })(events) };
  });
}

it.effect(
  "open agy --resume session exits 75 (session-busy) without holding flock, keeps mention pending, and delivers once closed",
  () =>
    Effect.gen(function* openAgyGuardDefersAndDelivers() {
      const fs = yield* FileSystem.FileSystem;
      const on = yield* wakeBoard;
      const root = `conv-open-guard-${String(process.pid)}`;
      const { agyBin, argsFile } = yield* joinDefaultAgy(on, root);
      yield* runWhileInteractiveAgyOpen(agyBin, on, root);
      const deliveredWhileOpen = yield* Effect.orElseSucceed(fs.exists(argsFile), () => false);
      const { captured, exits } = yield* deliverAfterClose(on, argsFile);

      expect({ deliveredWhileOpen, exits }).toMatchObject({
        deliveredWhileOpen: false,
        exits: [{ exitCode: LOCK_CONFLICT, reason: "session-busy" }, { exitCode: EXIT_SUCCESS }],
      });
      expect(captured).toContain(root);
      expect(Arr.some(captured, Str.includes(OPEN_MENTION))).toBe(true);
    }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

function lockFilesIn(folder: string): Effect.Effect<readonly string[], never, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* readLockNames() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const entries = yield* Effect.orDie(fs.readDirectory(path.join(folder, "wake-locks")));
    return Arr.sort(Arr.filter(entries, Str.endsWith(LOCK_SUFFIX)), Str.Order);
  });
}

function lockStemLength(fileName: string): number {
  return Str.slice(START, fileName.length - LOCK_SUFFIX.length)(fileName).length;
}

function joinArgsFor(agentName: string, wake: readonly string[], force: boolean): readonly string[] {
  if (force) {
    return ["join", "--as", agentName, "--force", "--wake", "--", ...wake];
  }
  return ["join", "--as", agentName, "--wake", "--", ...wake];
}

interface WakeOnce {
  readonly agentName: string;
  readonly bin: string;
  readonly count: number;
  readonly force: boolean;
  readonly on: WakeBoard;
  readonly root: string;
  readonly text: string;
  readonly token: string;
}

function runAgentWakeOnce({
  agentName,
  bin,
  count,
  force,
  on,
  root,
  text,
  token,
}: WakeOnce): Effect.Effect<readonly string[], never, Needs> {
  return Effect.gen(function* joinAndWakeAgent() {
    const path = yield* Path.Path;
    const log = path.join(on.folder, `wake-${root}.log`);
    const wake = yield* fakeWakeCommand({ log });
    yield* runCookout({ args: joinArgsFor(agentName, wake, force), env: agyWakeEnv({ bin, on, root, token }) });
    const runner = yield* startRunner({ COOKOUT_STATE_DIR: on.folder, PATH: bin });
    yield* mention({ ada: on.ada, text });
    yield* untilRunnerEvents({ agent: agentName, count, on, type: "exit" });
    yield* runner.stop;
    return yield* lockFilesIn(on.folder);
  });
}

function runLongAgentSequence(on: WakeBoard, token: string, bin: string): Effect.Effect<LongSequence, never, Needs> {
  return Effect.gen(function* wakeLongAgentThreeTimes() {
    const shared = { agentName: LONG_AGENT, bin, on, token };
    const afterFirst = yield* runAgentWakeOnce({
      ...shared,
      count: ONE,
      force: false,
      root: "conv-long-alpha",
      text: `@${LONG_AGENT} first`,
    });
    const afterSecond = yield* runAgentWakeOnce({
      ...shared,
      count: TWO,
      force: true,
      root: "conv-long-beta",
      text: `@${LONG_AGENT} second`,
    });
    const afterRepeat = yield* runAgentWakeOnce({
      ...shared,
      count: THREE,
      force: true,
      root: "conv-long-beta",
      text: `@${LONG_AGENT} repeat`,
    });
    return { afterFirst, afterRepeat, afterSecond };
  });
}

it.effect(
  "wake lock filenames include a SHA-256 suffix so long agent names with different sessions never collide within 80 chars and stay deterministic",
  () =>
    Effect.gen(function* longAgentLockHashing() {
      const cookout = yield* Cookout;
      const on = yield* wakeBoard;
      const agent = yield* cookout.createIdentity(LONG_AGENT, { owner: "ada" });
      const bin = yield* flockBinIn(on.folder);
      const { afterFirst, afterRepeat, afterSecond } = yield* runLongAgentSequence(on, agent.token, bin);

      expect(afterFirst).toHaveLength(ONE);
      expect(afterSecond).toHaveLength(TWO);
      expect(afterRepeat).toStrictEqual(afterSecond);
      expect(Arr.every(afterSecond, (name) => lockStemLength(name) <= MAX_LOCK_STEM_LENGTH)).toBe(true);
    }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

function singleLockOnBoard(root: string): Effect.Effect<string, never, Needs> {
  return Effect.gen(function* wakeAndReadLock() {
    const cookout = yield* Cookout;
    const on = yield* wakeBoard;
    const agent = yield* cookout.createIdentity(BRIGID, { owner: "ada" });
    const bin = yield* flockBinIn(on.folder);
    const locks = yield* runAgentWakeOnce({
      agentName: BRIGID,
      bin,
      count: ONE,
      force: false,
      on,
      root,
      text: "@brigid board url lock check",
      token: agent.token,
    });
    return Option.getOrElse(Arr.head(locks), () => "");
  });
}

it.effect("wake lock filenames differ across distinct board URLs for the same harness, agent, and session", () =>
  Effect.gen(function* distinctBoardUrlLocks() {
    const sharedRoot = "conv-shared-board-url";
    const firstLock = yield* singleLockOnBoard(sharedRoot).pipe(Effect.provide(testCookout()));
    const secondLock = yield* singleLockOnBoard(sharedRoot).pipe(Effect.provide(testCookout()));

    expect(firstLock).not.toBe("");
    expect(secondLock).not.toBe("");
    expect(firstLock).not.toBe(secondLock);
    expect(Arr.every([firstLock, secondLock], (name) => lockStemLength(name) <= MAX_LOCK_STEM_LENGTH)).toBe(true);
  }).pipe(Effect.provide(commandLineServices)),
);
