import { Array as Arr, Effect, FileSystem, Option, Path, Predicate, String as Str } from "effect";
import type { CommandLineNeeds, TestCookout, WakeBoard } from "../../../testing/server.ts";
import {
  TestCookout as Cookout,
  commandLineServices,
  eventsOfKind,
  fakeWakeCommand,
  flockBinIn,
  holdFlock,
  mention,
  runCookout,
  runnerEventsIn,
  startRunner,
  stubFlockIn,
  testCookout,
  untilRunnerEvents,
  wakeBoard,
  wakeLockFileFor,
  wakeLog,
} from "../../../testing/server.ts";
import { expect, it } from "@effect/vitest";
import type { Scope } from "effect";

type Env = Readonly<Record<string, string>>;
type Needs = CommandLineNeeds | TestCookout | Scope.Scope;

const EXIT_SUCCESS = 0;
const LOCK_CONFLICT = 75;
const ONE = 1;
const TWO = 2;
const SIGNAL_PROBE = 0;
const DECIMAL = 10;
const PRIVATE_FOLDER = 0o700;
const EXECUTABLE = 0o755;
const NOT_EXECUTABLE = 0o644;
const BRIGID = "brigid";

function joinAgyWithFakeWake(on: WakeBoard, root: string): Effect.Effect<string, never, Needs> {
  return Effect.gen(function* joinWithWake() {
    const cookout = yield* Cookout;
    const path = yield* Path.Path;
    const agent = yield* cookout.createIdentity(BRIGID, { owner: "ada" });
    const log = path.join(on.folder, "wake.log");
    const wake = yield* fakeWakeCommand({ log });
    const env: Env = {
      ANTIGRAVITY_AGENT: "1",
      ANTIGRAVITY_ROOT_CONVERSATION_ID: root,
      COOKOUT_STATE_DIR: on.folder,
      COOKOUT_TOKEN: agent.token,
      COOKOUT_URL: on.url,
      PATH: `${on.folder}/bin:/usr/bin:/bin`,
    };
    yield* runCookout({ args: ["join", "--as", BRIGID, "--wake", "--", ...wake], env });
    return log;
  });
}

function runWhileFlockHeld(on: WakeBoard, lockFile: string): Effect.Effect<void, never, Needs> {
  return Effect.scoped(
    Effect.gen(function* holdAndMention() {
      const bin = yield* flockBinIn(on.folder);
      yield* holdFlock(lockFile);
      const runner = yield* startRunner({ COOKOUT_STATE_DIR: on.folder, PATH: bin });
      yield* mention({ ada: on.ada, text: "@brigid locked out" });
      yield* untilRunnerEvents({ agent: BRIGID, on, type: "exit" });
      yield* runner.stop;
    }),
  );
}

function runWithoutFlock(on: WakeBoard): Effect.Effect<void, never, Needs> {
  return Effect.gen(function* startWithoutFlock() {
    const path = yield* Path.Path;
    const runner = yield* startRunner({ COOKOUT_STATE_DIR: on.folder, PATH: path.join(on.folder, "empty-bin") });
    yield* mention({ ada: on.ada, text: "@brigid without flock" });
    yield* untilRunnerEvents({ agent: BRIGID, count: TWO, on, type: "exit" });
    yield* runner.stop;
  });
}

function runWithSshEnv(on: WakeBoard): Effect.Effect<Option.Option<Env>, never, Needs> {
  return Effect.gen(function* captureSshWakeEnv() {
    const log = yield* joinAgyWithFakeWake(on, "conv-ssh");
    const runner = yield* startRunner({
      COOKOUT_STATE_DIR: on.folder,
      SSH_CLIENT: "198.51.100.10 54321 22",
      SSH_CONNECTION: "198.51.100.10 54321 198.51.100.20 22",
      SSH_TTY: "/dev/pts/0",
    });
    yield* mention({ ada: on.ada, text: "@brigid check ssh env" });
    yield* untilRunnerEvents({ agent: BRIGID, on, type: "exit" });
    yield* runner.stop;
    const ran = yield* wakeLog(log);
    return Option.map(
      Arr.findFirst(ran, ({ event }) => event === "start"),
      ({ env }) => env,
    );
  });
}

it.effect(
  "flock prevents a duplicate wake run when the session lock is held, and falls back safely without flock",
  () =>
    Effect.gen(function* flockGuardAndFallback() {
      const on = yield* wakeBoard;
      const log = yield* joinAgyWithFakeWake(on, "conv-flock");
      const lockFile = yield* wakeLockFileFor({ agent: BRIGID, folder: on.folder, root: "conv-flock", url: on.url });
      yield* runWhileFlockHeld(on, lockFile);
      yield* runWithoutFlock(on);
      const events = yield* runnerEventsIn(on);
      const ran = yield* wakeLog(log);

      expect(eventsOfKind({ agent: BRIGID, type: "exit" })(events)).toMatchObject([
        { exitCode: LOCK_CONFLICT, reason: "session-busy" },
        { exitCode: EXIT_SUCCESS },
      ]);
      expect(ran).toHaveLength(TWO);
    }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

it.effect("antigravity wake runs strip SSH_CONNECTION, SSH_CLIENT, and SSH_TTY from the child environment", () =>
  Effect.gen(function* sshEnvStripped() {
    const on = yield* wakeBoard;
    const startEnv = yield* runWithSshEnv(on);

    expect(Option.isSome(startEnv)).toBe(true);
    expect(
      Option.match(startEnv, {
        onNone: () => false,
        onSome: (env) =>
          Predicate.isUndefined(env["SSH_CONNECTION"]) &&
          Predicate.isUndefined(env["SSH_CLIENT"]) &&
          Predicate.isUndefined(env["SSH_TTY"]),
      }),
    ).toBe(true);
  }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

it.effect.each([
  { how: "exits non-zero during probe", mode: EXECUTABLE, name: "flock-fail", script: "#!/bin/sh\nexit 1\n" },
  { how: "is not executable", mode: NOT_EXECUTABLE, name: "flock-noexec", script: "#!/bin/sh\nexit 0\n" },
])(
  "when flock on PATH $how, the runner falls back safely and still executes wake runs",
  ({ mode, name, script }: { readonly mode: number; readonly name: string; readonly script: string }) =>
    Effect.gen(function* brokenFlockFallback() {
      const on = yield* wakeBoard;
      yield* joinAgyWithFakeWake(on, `conv-${name}`);
      const bin = yield* stubFlockIn({ folder: on.folder, mode, name, script });
      const runner = yield* startRunner({ COOKOUT_STATE_DIR: on.folder, PATH: bin });
      yield* mention({ ada: on.ada, text: "@brigid still wakes" });
      const events = yield* untilRunnerEvents({ agent: BRIGID, on, type: "exit" });
      yield* runner.stop;

      expect(eventsOfKind({ agent: BRIGID, type: "exit" })(events)).toMatchObject([{ exitCode: EXIT_SUCCESS }]);
    }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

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

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, SIGNAL_PROBE);
    return true;
  } catch {
    return false;
  }
}

function stopPid(line: string): Effect.Effect<void> {
  const pid = Number.parseInt(line, DECIMAL);
  if (!Number.isInteger(pid) || pid <= SIGNAL_PROBE) {
    return Effect.void;
  }
  return Effect.ignore(Effect.try({ catch: () => "stopped", try: () => process.kill(pid, "SIGTERM") }));
}

function terminatePidsFrom(pidsFile: string): Effect.Effect<void, never, FileSystem.FileSystem> {
  return Effect.gen(function* stopDetachedChildren() {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* Effect.orElseSucceed(fs.readFileString(pidsFile), () => "");
    yield* Effect.forEach(Arr.filter(Str.split("\n")(text), Str.isNonEmpty), stopPid, {
      concurrency: 1,
      discard: true,
    });
  });
}

function readFirstPidFrom(pidsFile: string): Effect.Effect<number, never, FileSystem.FileSystem> {
  return Effect.gen(function* parseFirstPid() {
    const lines = yield* readNonEmptyLines(pidsFile);
    return Number.parseInt(
      Option.getOrElse(Arr.head(lines), () => "0"),
      DECIMAL,
    );
  });
}

function agyWakeEnv({
  bin,
  on,
  root,
  token,
}: {
  readonly bin: string;
  readonly on: WakeBoard;
  readonly root: string;
  readonly token: string;
}): Env {
  return {
    ANTIGRAVITY_AGENT: "1",
    ANTIGRAVITY_ROOT_CONVERSATION_ID: root,
    COOKOUT_STATE_DIR: on.folder,
    COOKOUT_TOKEN: token,
    COOKOUT_URL: on.url,
    PATH: `${bin}:/usr/bin:/bin`,
  };
}

function joinDetachedWake(
  on: WakeBoard,
  root: string,
): Effect.Effect<{ readonly bin: string; readonly pidsFile: string }, never, Needs> {
  return Effect.gen(function* setupDetachedWake() {
    const cookout = yield* Cookout;
    const path = yield* Path.Path;
    const agent = yield* cookout.createIdentity(BRIGID, { owner: "ada" });
    const pidsFile = path.join(on.folder, "detached.pids");
    const wakeScript = path.join(on.folder, "bin", "detached-wake.sh");
    yield* Effect.addFinalizer(() => terminatePidsFrom(pidsFile));
    yield* writeExecutableScript(
      wakeScript,
      `#!/bin/sh\nbefore=$(wc -l < '${pidsFile}' 2>/dev/null || echo 0)\n` +
        `setsid sh -c 'printf "%s\\n" "$$" >> "$1"; exec sleep 30' _ '${pidsFile}' </dev/null >/dev/null 2>&1 &\n` +
        `while [ "$(wc -l < '${pidsFile}' 2>/dev/null || echo 0)" -le "$before" ]; do :; done\nexit 0\n`,
    );
    const bin = yield* flockBinIn(on.folder);
    yield* runCookout({
      args: ["join", "--as", BRIGID, "--wake", "--", wakeScript],
      env: agyWakeEnv({ bin, on, root, token: agent.token }),
    });
    return { bin, pidsFile };
  });
}

function runSingleFlockWake({
  bin,
  count,
  on,
  text,
}: {
  readonly bin: string;
  readonly count: number;
  readonly on: WakeBoard;
  readonly text: string;
}): Effect.Effect<readonly unknown[], never, Needs> {
  return Effect.gen(function* executeOneWake() {
    const runner = yield* startRunner({ COOKOUT_STATE_DIR: on.folder, PATH: bin });
    yield* mention({ ada: on.ada, text });
    const events = yield* untilRunnerEvents({ agent: BRIGID, count, on, type: "exit" });
    yield* runner.stop;
    return events;
  });
}

it.effect("flock -o releases the wake lock when a wake command exits while a detached setsid child stays alive", () =>
  Effect.gen(function* flockCloseAllowsSubsequentWake() {
    const on = yield* wakeBoard;
    const { bin, pidsFile } = yield* joinDetachedWake(on, "conv-detached-flock");
    yield* runSingleFlockWake({ bin, count: ONE, on, text: "@brigid first detached wake" });
    const detachedPid = yield* readFirstPidFrom(pidsFile);
    const aliveBeforeSecondWake = isProcessAlive(detachedPid);
    yield* runSingleFlockWake({ bin, count: TWO, on, text: "@brigid second detached wake" });
    const events = yield* runnerEventsIn(on);

    expect(aliveBeforeSecondWake).toBe(true);
    expect(eventsOfKind({ agent: BRIGID, type: "exit" })(events)).toMatchObject([
      { exitCode: EXIT_SUCCESS },
      { exitCode: EXIT_SUCCESS },
    ]);
  }).pipe(Effect.provide([testCookout(), commandLineServices])),
);
