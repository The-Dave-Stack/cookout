import { Effect, Option } from "effect";
import type { FileSystem, Path } from "effect";
import { answersWith, databaseAt, forgotFailure, healthVersion, kept, targetOf } from "./board-update-steps.ts";
import { dataFolder, databaseIn, installedBoard } from "./board-service.ts";
import { failedUpdate, restarted } from "./board-rollback.ts";
import { isForkVersion, isNewerVersion } from "../../../releases/index.ts";
import type { CallFailure } from "./adapters/sdk.ts";
import type { ChildProcessSpawner } from "effect/process";
import type { Kept } from "./board-update-steps.ts";
import { RunningVersion } from "../../../releases/server.ts";
import type { Updating } from "./board-rollback.ts";
import { serviceOf } from "./user-service.ts";
import { switchedTo } from "./npm-install.ts";

type Needs = ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path;

interface UpdateSettings {
  readonly db: Option.Option<string>;
  readonly port: number;
  readonly version: Option.Option<string>;
}

interface BoardUpdated {
  readonly updated: boolean;
  readonly version: string;
  readonly from?: string;
  readonly backup?: string;
}

function notStarted(reason: string): CallFailure {
  return { code: "update_not_started", message: `The update didn't start: ${reason}.` };
}

function backupOf(before: Kept): Pick<BoardUpdated, "backup"> {
  if (before.kind === "sqlite") {
    return { backup: before.backup };
  }
  return {};
}

function installed(updating: Updating): Effect.Effect<BoardUpdated, CallFailure, Needs> {
  const { database, folder, running, service, url, version } = updating;
  return Effect.gen(function* install() {
    yield* forgotFailure(folder);
    const before = yield* kept(database);
    yield* switchedTo(version);
    yield* restarted(service);
    const healthy = yield* answersWith({ url, version });
    if (!healthy) {
      return yield* failedUpdate({ before, updating });
    }
    return { from: running, updated: true, version, ...backupOf(before) };
  });
}

const boardFolder: Effect.Effect<string, CallFailure, Path.Path> = Effect.mapError(
  Effect.flatMap(dataFolder, Effect.fromOption),
  () => notStarted("set HOME or COOKOUT_STATE_DIR, where cookout board install keeps the board"),
);

function runningAt(url: string): Effect.Effect<string, CallFailure> {
  return Effect.mapError(Effect.flatMap(healthVersion(url), Effect.fromOption), () =>
    notStarted(`no board answers the health check at ${url}`),
  );
}

function refuseIfFork(subject: string, version: string): Effect.Effect<void, CallFailure> {
  if (!isForkVersion(version)) {
    return Effect.void;
  }
  return Effect.fail(
    notStarted(
      `${subject} is a fork build (${version}) and must not overwrite or be overwritten from upstream npm; ` +
        "update via the fork release tarball or container image instead",
    ),
  );
}

const refuseForkCli: Effect.Effect<void, CallFailure> = Effect.flatMap(RunningVersion, (version) =>
  refuseIfFork("this CLI", version),
);

function runningBoardAt(url: string): Effect.Effect<string, CallFailure> {
  return Effect.tap(runningAt(url), (running) => refuseIfFork("the running board", running));
}

function updateBoard({ db, port, version }: UpdateSettings): Effect.Effect<BoardUpdated, CallFailure, Needs> {
  return Effect.andThen(
    refuseForkCli,
    Effect.gen(function* updateInPlace() {
      const url = `http://127.0.0.1:${String(port)}`;
      const folder = yield* boardFolder;
      const file = yield* Option.match(db, { onNone: () => databaseIn(folder), onSome: Effect.succeed });
      const running = yield* runningBoardAt(url);
      const target = yield* targetOf(version);
      if (!isNewerVersion({ candidate: target, current: running })) {
        return { updated: false, version: running };
      }
      const service = yield* serviceOf(installedBoard);
      const database = yield* databaseAt(file);
      return yield* installed({ database, folder, running, service, url, version: target });
    }),
  );
}

export { updateBoard };
