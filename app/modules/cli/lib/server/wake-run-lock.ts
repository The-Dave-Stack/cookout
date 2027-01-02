import { Array as Arr, Effect, FileSystem, Function, Option, Path, String as Str } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { LOCK_CONFLICT_EXIT_CODE } from "./default-wake-command.ts";
import type { Registration } from "./registrations.ts";
import { Secrets } from "../../../secrets/server.ts";
import type { SecretsService } from "../../../secrets/server.ts";
import { pathVariable } from "../../../config/server.ts";

interface WakeRunLock {
  readonly available: boolean;
  readonly command: (
    registration: Registration,
    wakeCommand: Arr.NonEmptyReadonlyArray<string>,
  ) => Effect.Effect<Arr.NonEmptyReadonlyArray<string>>;
  readonly isConflict: (exitCode: number) => boolean;
  readonly lockFileFor: (registration: Registration) => Effect.Effect<string>;
  readonly unavailable: Option.Option<string>;
}

const FLOCK = "flock";
const LOCKS_FOLDER = "wake-locks";
const PROBE_FILE = "flock.probe.lock";
const PATH_SEPARATOR = ":";
const PRIVATE_FOLDER = 0o700;
const SUCCESS = 0;
const MAX_LOCK_NAME_LENGTH = 80;
const LOCK_HASH_LENGTH = 16;
const LOCK_HASH_SEPARATOR = "-";
const LOCK_PREFIX_LENGTH = MAX_LOCK_NAME_LENGTH - LOCK_HASH_LENGTH - LOCK_HASH_SEPARATOR.length;
const DISALLOWED_LOCK_CHARS = /[^a-zA-Z0-9._-]+/u;
const START = 0;

function isLockConflict(exitCode: number): boolean {
  return exitCode === LOCK_CONFLICT_EXIT_CODE;
}

function lockFileIn(path: Path.Path, stateFolder: string, secrets: SecretsService) {
  const folder = path.join(stateFolder, LOCKS_FOLDER);
  return ({ agent, harness, sessionId = "", url }: Registration): Effect.Effect<string> => {
    const raw = Arr.join(Str.split(DISALLOWED_LOCK_CHARS)(`${harness}-${agent}-${sessionId}`), "_");
    const prefix = Str.slice(START, LOCK_PREFIX_LENGTH)(raw);
    return Effect.map(secrets.digest(`${url}\0${harness}\0${agent}\0${sessionId}`), (digest) =>
      path.join(folder, `${prefix}${LOCK_HASH_SEPARATOR}${Str.slice(START, LOCK_HASH_LENGTH)(digest)}.lock`),
    );
  };
}

function unlockedBecause(
  reason: string,
  lockFileFor: (registration: Registration) => Effect.Effect<string>,
): WakeRunLock {
  return {
    available: false,
    command: (_registration, wakeCommand) => Effect.succeed(wakeCommand),
    isConflict: isLockConflict,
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
  readonly lockFileFor: (registration: Registration) => Effect.Effect<string>;
  readonly locksFolder: string;
  readonly probeFile: string;
  readonly program: string;
}

function guardedWith({ lockFileFor, program }: Pick<Probing, "lockFileFor" | "program">): WakeRunLock {
  return {
    available: true,
    command: (registration, wakeCommand) =>
      Effect.map(lockFileFor(registration), (lockFile) =>
        Arr.prepend(["-n", "-o", "-E", String(LOCK_CONFLICT_EXIT_CODE), lockFile, ...wakeCommand], program),
      ),
    isConflict: isLockConflict,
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
): Effect.Effect<
  WakeRunLock,
  never,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path | Secrets
> {
  return Effect.gen(function* probeFlockForStateFolder() {
    const path = yield* Path.Path;
    const secrets = yield* Secrets;
    const lockFileFor = lockFileIn(path, stateFolder, secrets);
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
