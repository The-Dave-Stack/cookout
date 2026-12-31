import { Array as Arr, Effect, Option, Path, Predicate } from "effect";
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
  wakeLog,
} from "../../../testing/server.ts";
import { expect, it } from "@effect/vitest";
import type { Scope } from "effect";

type Env = Readonly<Record<string, string>>;
type Needs = CommandLineNeeds | TestCookout | Scope.Scope;

const EXIT_SUCCESS = 0;
const LOCK_CONFLICT = 75;
const TWO = 2;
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
      const path = yield* Path.Path;
      const on = yield* wakeBoard;
      const log = yield* joinAgyWithFakeWake(on, "conv-flock");
      yield* runWhileFlockHeld(on, path.join(on.folder, "wake-locks", "antigravity-brigid-conv-flock.lock"));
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
