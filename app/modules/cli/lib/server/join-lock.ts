import { Effect, FileSystem, Option, Path, String as Str } from "effect";
import { checkFolder, failure } from "./state-folder.ts";
import { isAlive } from "./process-alive.ts";

interface JoinLockFailure {
  readonly code: "cli_error" | "agent_session_state_damaged" | "agent_session_state_unsafe" | "state_folder_missing";
  readonly message: string;
}

type JoinLocker<LocationFailure = JoinLockFailure> = <Value, Failure, Context>(
  effect: Effect.Effect<Value, Failure, Context>,
  onBusy: () => Failure,
) => Effect.Effect<Value, Failure | LocationFailure, Context>;

interface JoinLockLocation {
  readonly base: string;
  readonly file: string;
  readonly folder: string;
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
}

const STATE_SUFFIX = ".json";
const JOIN_LOCK_SUFFIX = ".join.lock";
const PRIVATE_FOLDER = 0o700;
const PRIVATE_FILE = 0o600;
const MIN_PID = 1;
const START = 0;

function parseLockPid(text: string): Option.Option<number> {
  const parsed = Math.trunc(Number(Str.trim(text)));
  return Option.liftPredicate(parsed, (value) => Number.isInteger(value) && value >= MIN_PID);
}

function lockHolderAlive(location: JoinLockLocation, lockFile: string): Effect.Effect<boolean> {
  return Effect.gen(function* checkJoinLockOwner() {
    const text = yield* Effect.option(location.fs.readFileString(lockFile));
    const pid = Option.flatMap(text, parseLockPid);
    return yield* Option.match(pid, {
      onNone: () => Effect.succeed(false),
      onSome: (holder) =>
        isAlive(holder).pipe(
          Effect.provideService(FileSystem.FileSystem, location.fs),
          Effect.provideService(Path.Path, location.path),
        ),
    });
  });
}

function tryCreateLock(fs: FileSystem.FileSystem, lockFile: string): Effect.Effect<boolean> {
  const write = fs.writeFileString(lockFile, `${String(process.pid)}\n`, { flag: "wx", mode: PRIVATE_FILE });
  return Effect.map(Effect.option(write), Option.isSome);
}

function acquireJoinLock(location: JoinLockLocation, lockFile: string): Effect.Effect<Option.Option<string>> {
  return Effect.gen(function* lockJoinSession() {
    if (yield* tryCreateLock(location.fs, lockFile)) {
      return Option.some(lockFile);
    }
    if (yield* lockHolderAlive(location, lockFile)) {
      return Option.none();
    }
    yield* Effect.ignore(location.fs.remove(lockFile, { force: true }));
    const retried = yield* tryCreateLock(location.fs, lockFile);
    return Option.liftPredicate(lockFile, () => retried);
  });
}

function prepareFolder({ base, folder, fs }: JoinLockLocation): Effect.Effect<void, JoinLockFailure> {
  return Effect.gen(function* ensureJoinLockFolder() {
    yield* Effect.mapError(fs.makeDirectory(folder, { mode: PRIVATE_FOLDER, recursive: true }), failure);
    const baseExists = yield* checkFolder({ folder: base, fs });
    if (baseExists) {
      yield* checkFolder({ folder, fs });
    }
  });
}

function withJoinLockAt(location: JoinLockLocation): JoinLocker {
  const lockFile = `${Str.slice(START, -STATE_SUFFIX.length)(location.file)}${JOIN_LOCK_SUFFIX}`;
  return (effect, onBusy) =>
    Effect.scoped(
      Effect.gen(function* runUnderJoinLock() {
        yield* prepareFolder(location);
        const acquired = yield* Effect.acquireRelease(acquireJoinLock(location, lockFile), (lock) =>
          Option.match(lock, {
            onNone: () => Effect.void,
            onSome: (held) => Effect.ignore(location.fs.remove(held, { force: true })),
          }),
        );
        if (Option.isNone(acquired)) {
          return yield* Effect.fail(onBusy());
        }
        return yield* effect;
      }),
    );
}

export { type JoinLocker, withJoinLockAt };
