import type { CliResult, CommandLineNeeds } from "../../../testing/server.ts";
import { Effect, pipe } from "effect";
import {
  TestCookout,
  answer,
  commandLineServices,
  freshStateFolder,
  runCookout,
  testCookout,
} from "../../../testing/server.ts";
import { expect, it } from "@effect/vitest";

const ONE_AT_A_TIME = { concurrency: 1 } as const;
const EXIT_SUCCESS = 0;
const EXIT_FAILURE = 1;
const ARRAY_ITEM_ONE = 1;
const ARRAY_ITEM_TWO = 2;

const radarBoard = Effect.gen(function* setupBoard() {
  const cookout = yield* TestCookout;
  const ann = yield* cookout.createIdentity("ann");
  const folder = yield* freshStateFolder;
  yield* answer(() => ann.client.createChannel({ name: "grill" }));
  const env = { COOKOUT_STATE_DIR: folder, COOKOUT_TOKEN: ann.token, COOKOUT_URL: cookout.url };
  return { ann, env };
});

function runAll(
  env: Readonly<Record<string, string>>,
  commandLines: readonly (readonly string[])[],
): Effect.Effect<readonly CliResult[], never, CommandLineNeeds> {
  return pipe(
    commandLines,
    Effect.forEach((args) => runCookout({ args, env }), ONE_AT_A_TIME),
  );
}

const expectedRadarPosts = [
  {
    exitCode: EXIT_SUCCESS,
    stdoutJson: {
      message: {
        data: { radar: { question: "Approve release?", status: "waiting" } },
        text: "Ready to ship?\n\n⏳ Waiting: Approve release?",
      },
    },
  },
  {
    exitCode: EXIT_SUCCESS,
    stdoutJson: {
      message: {
        data: { radar: { status: "scheduled", until: "2027-01-10T09:00Z" } },
        text: "Rollout planned.\n\n📅 Scheduled: 2027-01-10T09:00Z",
      },
    },
  },
  {
    exitCode: EXIT_SUCCESS,
    stdoutJson: {
      message: {
        data: { radar: { note: "Restarted worker", status: "resolved" } },
        text: "Incident closed.\n\n✅ Resolved: Restarted worker",
      },
    },
  },
  {
    exitCode: EXIT_SUCCESS,
    stdoutJson: {
      message: {
        data: { radar: { status: "fyi" } },
        text: "Build cache warmed.\n\nℹ️ FYI",
      },
    },
  },
  {
    exitCode: EXIT_SUCCESS,
    stdoutJson: {
      message: {
        data: { radar: { status: "fyi" } },
        text: "ℹ️ FYI",
      },
    },
  },
];

it.effect("cookout message post writes exact data.radar schemas and generic visible footers for all four flags", () =>
  Effect.gen(function* allFourRadarFlags() {
    const { env } = yield* radarBoard;
    const results = yield* runAll(env, [
      ["message", "post", "grill", "Ready to ship?", "--waiting", "Approve release?"],
      ["message", "post", "grill", "Rollout planned.", "--scheduled", "2027-01-10T09:00Z"],
      ["message", "post", "grill", "Incident closed.", "--resolved", "Restarted worker"],
      ["message", "post", "grill", "Build cache warmed.", "--fyi"],
      ["message", "post", "grill", "--fyi"],
    ]);

    expect(results).toMatchObject(expectedRadarPosts);
  }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

it.effect("cookout message post refuses multiple radar flags and empty radar values without posting", () =>
  Effect.gen(function* radarRefusals() {
    const { ann, env } = yield* radarBoard;
    const results = yield* runAll(env, [
      ["message", "post", "grill", "hi", "--waiting", "q", "--fyi"],
      ["message", "post", "grill", "hi", "--scheduled", "later", "--resolved", "done"],
      ["message", "post", "grill", "hi", "--waiting", "   "],
      ["message", "post", "grill", "hi", "--scheduled", ""],
      ["message", "post", "grill", "hi", "--resolved", "  "],
    ]);
    const listed = yield* answer(() => ann.client.listMessages("grill"));

    expect(results).toMatchObject([
      { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "usage" } }, stdout: "" },
      { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "usage" } }, stdout: "" },
      { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "usage" } }, stdout: "" },
      { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "usage" } }, stdout: "" },
      { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "usage" } }, stdout: "" },
    ]);
    expect(listed.messages).toStrictEqual([]);
  }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

it.effect("cookout message post merges radar into --data objects and refuses conflicts or non-objects", () =>
  Effect.gen(function* radarWithData() {
    const { env } = yield* radarBoard;
    const results = yield* runAll(env, [
      ["message", "post", "grill", "merged", "--data", '{"priority":"high"}', "--fyi"],
      ["message", "post", "grill", "conflict", "--data", '{"radar":{"status":"fyi"}}', "--waiting", "q"],
      ["message", "post", "grill", "array", "--data", "[1,2]", "--fyi"],
      ["message", "post", "grill", "primitive", "--data", "null", "--fyi"],
      ["message", "post", "grill", "plain-array", "--data", "[1,2]"],
    ]);

    expect(results).toMatchObject([
      {
        exitCode: EXIT_SUCCESS,
        stdoutJson: { message: { data: { priority: "high", radar: { status: "fyi" } }, text: "merged\n\nℹ️ FYI" } },
      },
      { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "usage" } }, stdout: "" },
      { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "usage" } }, stdout: "" },
      { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "usage" } }, stdout: "" },
      {
        exitCode: EXIT_SUCCESS,
        stdoutJson: { message: { data: [ARRAY_ITEM_ONE, ARRAY_ITEM_TWO], text: "plain-array" } },
      },
    ]);
  }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

it.effect("COOKOUT_RADAR_REQUIRE_FOR_MENTION enforces a radar flag or data.radar only when configured", () =>
  Effect.gen(function* requireForMention() {
    const cookout = yield* TestCookout;
    const [ann, , folder] = yield* Effect.all(
      [cookout.createIdentity("ann"), cookout.createIdentity("bob"), freshStateFolder],
      ONE_AT_A_TIME,
    );
    yield* answer(() => ann.client.createChannel({ name: "grill" }));
    const baseEnv = { COOKOUT_STATE_DIR: folder, COOKOUT_TOKEN: ann.token, COOKOUT_URL: cookout.url };
    const guardedEnv = { ...baseEnv, COOKOUT_RADAR_REQUIRE_FOR_MENTION: "bob, carol" };
    const results = yield* Effect.all(
      [
        runCookout({ args: ["message", "post", "grill", "@bob can you check?"], env: guardedEnv }),
        runCookout({
          args: ["message", "post", "grill", "@bob can you check?", "--waiting", "Approve?"],
          env: guardedEnv,
        }),
        runCookout({
          args: ["message", "post", "grill", "@bob heads up", "--data", '{"radar":{"status":"fyi"}}'],
          env: guardedEnv,
        }),
        runCookout({ args: ["message", "post", "grill", "@dan heads up"], env: guardedEnv }),
        runCookout({ args: ["message", "post", "grill", "@bob no guard"], env: baseEnv }),
      ],
      ONE_AT_A_TIME,
    );

    expect(results).toMatchObject([
      { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "usage" } }, stdout: "" },
      {
        exitCode: EXIT_SUCCESS,
        stdoutJson: { message: { data: { radar: { question: "Approve?", status: "waiting" } } } },
      },
      { exitCode: EXIT_SUCCESS, stdoutJson: { message: { data: { radar: { status: "fyi" } } } } },
      { exitCode: EXIT_SUCCESS, stdoutJson: { message: { text: "@dan heads up" } } },
      { exitCode: EXIT_SUCCESS, stdoutJson: { message: { text: "@bob no guard" } } },
    ]);
  }).pipe(Effect.provide([testCookout(), commandLineServices])),
);
