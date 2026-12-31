import { Array as Arr, Effect, FileSystem, Function, Option, Path, String as Str } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type { Registration } from "./registrations.ts";
import { pathVariable } from "../../../config/server.ts";

interface WakeRunLock {
  readonly available: boolean;
  readonly command: (
    registration: Registration,
    wakeCommand: Arr.NonEmptyReadonlyArray<string>,
  ) => Arr.NonEmptyReadonlyArray<string>;
  readonly isConflict: (exitCode: number) => boolean;
  readonly lockFileFor: (registration: Registration) => string;
  readonly unavailable: Option.Option<string>;
}

const FLOCK = "flock";
const LOCKS_FOLDER = "wake-locks";
const PROBE_FILE = "flock.probe.lock";
const PATH_SEPARATOR = ":";
const PRIVATE_FOLDER = 0o700;
const SUCCESS = 0;
const LOCK_CONFLICT_EXIT_CODE = 75;
const MAX_LOCK_NAME_LENGTH = 80;
const DISALLOWED_LOCK_CHARS = /[^a-zA-Z0-9._-]+/u;
const START = 0;

function lockFileIn(path: Path.Path, stateFolder: string) {
  const folder = path.join(stateFolder, LOCKS_FOLDER);
  return ({ agent, harness, sessionId = "" }: Registration): string => {
    const raw = Arr.join(Str.split(DISALLOWED_LOCK_CHARS)(`${harness}-${agent}-${sessionId}`), "_");
    const name = Str.slice(START, MAX_LOCK_NAME_LENGTH)(raw);
    return path.join(folder, `${name}.lock`);
  };
}

function unlockedBecause(reason: string, lockFileFor: (registration: Registration) => string): WakeRunLock {
  return {
    available: false,
    command: (_registration, wakeCommand) => wakeCommand,
    isConflict: Function.constFalse,
    lockFileFor,
    unavailable: Option.some(reason),
  };
}

const flockOnPath: Effect.Effect<Option.Option<string>, never, FileSystem.FileSystem | Path.Path> = Effect.gen(
  function* findFlock() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const search = yield* Effect.orDie(pathVariable);
    const candidates = Arr.map(Arr.filter(Str.split(PATH_SEPARATOR)(search), Str.isNonEmpty), (folder) =>
      path.join(folder, FLOCK),
    );
    return yield* Effect.findFirst(candidates, (file) => Effect.orElseSucceed(fs.exists(file), Function.constFalse));
  },
);

interface Probing {
  readonly lockFileFor: (registration: Registration) => string;
  readonly locksFolder: string;
  readonly probeFile: string;
  readonly program: string;
}

function guardedWith({ lockFileFor, program }: Pick<Probing, "lockFileFor" | "program">): WakeRunLock {
  return {
    available: true,
    command: (registration, wakeCommand) =>
      Arr.prepend(
        ["-n", "-o", "-E", String(LOCK_CONFLICT_EXIT_CODE), lockFileFor(registration), ...wakeCommand],
        program,
      ),
    isConflict: (exitCode) => exitCode === LOCK_CONFLICT_EXIT_CODE,
    lockFileFor,
    unavailable: Option.none(),
  };
}

function probed(
  probing: Probing,
): Effect.Effect<WakeRunLock, never, ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem> {
  const { lockFileFor, locksFolder, probeFile, program } = probing;
  const probe = ChildProcess.make(program, ["-n", "-o", "-E", String(LOCK_CONFLICT_EXIT_CODE), probeFile, "true"], {
    extendEnv: true,
  });
  const runProbe = Effect.scoped(
    Effect.gen(function* runFlockProbe() {
      const fs = yield* FileSystem.FileSystem;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      yield* fs.makeDirectory(locksFolder, { mode: PRIVATE_FOLDER, recursive: true });
      yield* Effect.addFinalizer(() => Effect.ignore(fs.remove(probeFile, { force: true })));
      const handle = yield* spawner.spawn(probe);
      return yield* handle.exitCode;
    }),
  );
  return Effect.flatMap(Effect.option(runProbe), (exited) =>
    Option.match(exited, {
      onNone: () => Effect.succeed(unlockedBecause(`${FLOCK} couldn't start`, lockFileFor)),
      onSome: (code) => {
        if (code === SUCCESS) {
          return Effect.succeed(guardedWith({ lockFileFor, program }));
        }
        return Effect.succeed(unlockedBecause(`${FLOCK} probe exited ${String(code)}`, lockFileFor));
      },
    }),
  );
}

function wakeRunLockOf(
  stateFolder: string,
): Effect.Effect<WakeRunLock, never, ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* probeFlockForStateFolder() {
    const path = yield* Path.Path;
    const lockFileFor = lockFileIn(path, stateFolder);
    const found = yield* flockOnPath;
    return yield* Option.match(found, {
      onNone: () => Effect.succeed(unlockedBecause(`${FLOCK} isn't on PATH`, lockFileFor)),
      onSome: (program) => {
        const locksFolder = path.join(stateFolder, LOCKS_FOLDER);
        const probeFile = path.join(locksFolder, PROBE_FILE);
        return probed({ lockFileFor, locksFolder, probeFile, program });
      },
    });
  });
}

export { type WakeRunLock, wakeRunLockOf };
