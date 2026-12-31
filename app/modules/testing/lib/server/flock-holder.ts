import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Effect, FileSystem, Path, Stream } from "effect";
import type { Scope } from "effect";

const PRIVATE_FOLDER = 0o700;
const ONE = 1;
const LOCK_READY = "locked";
const FLOCK_PATH = "/usr/bin/flock";

type Needs = ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path | Scope.Scope;

function flockBinIn(folder: string): Effect.Effect<string, never, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* linkFlockOnly() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const bin = path.join(folder, "flock-bin");
    yield* Effect.orDie(fs.makeDirectory(bin, { mode: PRIVATE_FOLDER, recursive: true }));
    yield* Effect.orDie(fs.symlink(FLOCK_PATH, path.join(bin, "flock")));
    return bin;
  });
}

function stubFlockIn({
  folder,
  mode,
  name,
  script,
}: {
  readonly folder: string;
  readonly mode: number;
  readonly name: string;
  readonly script: string;
}): Effect.Effect<string, never, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* writeFlockStub() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const bin = path.join(folder, name);
    const file = path.join(bin, "flock");
    yield* Effect.orDie(fs.makeDirectory(bin, { mode: PRIVATE_FOLDER, recursive: true }));
    yield* Effect.orDie(fs.writeFileString(file, script));
    yield* Effect.orDie(fs.chmod(file, mode));
    return bin;
  });
}

function holdFlock(lockFile: string): Effect.Effect<void, never, Needs> {
  return Effect.gen(function* lockInBackground() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    yield* Effect.orDie(fs.makeDirectory(path.dirname(lockFile), { mode: PRIVATE_FOLDER, recursive: true }));
    const command = ChildProcess.make("flock", [lockFile, "sh", "-c", `printf '${LOCK_READY}\\n'; exec sleep 30`], {
      extendEnv: true,
    });
    const handle = yield* Effect.orDie(spawner.spawn(command));
    yield* Effect.orDie(handle.stdout.pipe(Stream.decodeText, Stream.splitLines, Stream.take(ONE), Stream.runDrain));
  });
}

export { flockBinIn, holdFlock, stubFlockIn };
