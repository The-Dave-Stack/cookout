import { Array as Arr, Effect, FileSystem, Path, String as Str, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type { Scope } from "effect";
import { Secrets } from "../../../secrets/server.ts";

const PRIVATE_FOLDER = 0o700;
const ONE = 1;
const START = 0;
const MAX_LOCK_STEM_LENGTH = 80;
const LOCK_HASH_LENGTH = 16;
const LOCK_PREFIX_LENGTH = MAX_LOCK_STEM_LENGTH - LOCK_HASH_LENGTH - ONE;
const DISALLOWED_LOCK_CHARS = /[^a-zA-Z0-9._-]+/u;
const LOCK_READY = "locked";
const FLOCK_PATH = "/usr/bin/flock";

type Needs = ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path | Scope.Scope;

interface HeldProcess {
  readonly stop: Effect.Effect<void>;
}

function wakeLockFileFor({
  agent,
  folder,
  harness = "antigravity",
  root,
  url,
}: {
  readonly agent: string;
  readonly folder: string;
  readonly harness?: string;
  readonly root: string;
  readonly url: string;
}): Effect.Effect<string, never, Path.Path | Secrets> {
  return Effect.gen(function* computeWakeLockFile() {
    const path = yield* Path.Path;
    const secrets = yield* Secrets;
    const raw = Arr.join(Str.split(DISALLOWED_LOCK_CHARS)(`${harness}-${agent}-${root}`), "_");
    const prefix = Str.slice(START, LOCK_PREFIX_LENGTH)(raw);
    const digest = yield* secrets.digest(`${url}\0${harness}\0${agent}\0${root}`);
    return path.join(folder, "wake-locks", `${prefix}-${Str.slice(START, LOCK_HASH_LENGTH)(digest)}.lock`);
  });
}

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

function holdProcess({
  args,
  program,
}: {
  readonly args: readonly string[];
  readonly program: string;
}): Effect.Effect<HeldProcess, never, Needs> {
  return Effect.gen(function* spawnAndWaitReady() {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const command = ChildProcess.make(program, args, { extendEnv: true });
    const handle = yield* Effect.orDie(spawner.spawn(command));
    yield* Effect.orDie(handle.stdout.pipe(Stream.decodeText, Stream.splitLines, Stream.take(ONE), Stream.runDrain));
    const stop = Effect.andThen(Effect.ignore(handle.kill({ killSignal: "SIGTERM" })), Effect.ignore(handle.exitCode));
    return { stop };
  });
}

export { flockBinIn, holdFlock, holdProcess, stubFlockIn, wakeLockFileFor };
