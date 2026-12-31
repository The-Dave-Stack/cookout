import { Command, Flag } from "effect/cli";
import { Effect, Option } from "effect";
import type { Needs, Updated } from "./update-install.ts";
import { TRACKS, saveTrack, savedTrack } from "./config-files.ts";
import { answered, stillJson } from "./output.ts";
import type { CallFailure } from "./adapters/call-failure.ts";
import type { ReleaseTrack } from "./release-registry.ts";
import { RunningVersion } from "../../../releases/server.ts";
import { installed } from "./update-install.ts";
import { isForkVersion } from "../../../releases/index.ts";
import { isNewer } from "./release-version.ts";
import { newestVersion } from "./release-registry.ts";

function forkBuildRefused(version: string): CallFailure {
  return {
    code: "not_an_npm_install",
    message:
      `This cookout is a fork build (${version}) and must not be overwritten from upstream npm. ` +
      "Update it from the fork release tarball or container image instead.",
  };
}

function update(given: Option.Option<ReleaseTrack>): Effect.Effect<Updated, CallFailure, Needs> {
  return Effect.gen(function* updateCli() {
    const running = yield* RunningVersion;
    if (isForkVersion(running)) {
      return yield* Effect.fail(forkBuildRefused(running));
    }
    const track = yield* Option.match(given, { onNone: () => savedTrack, onSome: saveTrack });
    const version = yield* newestVersion(track);
    if (!isNewer({ current: running, newest: version })) {
      return { track, updated: false, version: running } satisfies Updated;
    }
    return yield* installed({ track, version });
  });
}

export const updateCommand = Command.make(
  "update",
  {
    track: Flag.Literals("track", TRACKS).pipe(
      Flag.optional,
      Flag.withDescription("Follow this Release track from now on, kept in the config folder: latest or next."),
    ),
  },
  ({ track }) => answered({ effect: update(track), text: stillJson }),
).pipe(
  Command.withDescription(
    "Update the CLI to the newest version of its Release track (latest unless set with --track): install it " +
      "beside this one, check that its cookout --version runs, then switch the npm i -g install to it. For a " +
      "cookout installed some other way it changes nothing and prints the command to run. After switching it " +
      "restarts a running runner as cookout runner restart does, waiting for the wake runs in progress to end " +
      "on the old version, but for at most 15 minutes: then it stops the rest as --now does, and their mentions " +
      "wake after the restart. With no runner running it says so and restarts nothing.",
  ),
);
