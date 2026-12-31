import { Array as Arr, Effect, String as Str } from "effect";
import type { CliResult, CommandLineNeeds, ServiceHost, ServiceHostOptions } from "../../../testing/server.ts";
import {
  TestCookout,
  answer,
  commandLineServices,
  freshStateFolder,
  refusal,
  runCookout,
  serverAnswering,
  serviceHost,
  testCookout,
} from "../../../testing/server.ts";
import { expect, it } from "@effect/vitest";
import type { MessageId } from "../../../sdk/index.ts";
import { RunningVersion } from "../../../releases/server.ts";
import type { Scope } from "effect";
import { isNewerVersion } from "../../../releases/index.ts";

type Env = Readonly<Record<string, string>>;
type Needs = CommandLineNeeds | TestCookout | Scope.Scope;

const EXIT_SUCCESS = 0;
const EXIT_FAILURE = 1;
const SERVICE_UNAVAILABLE = 503;
const ONE_AT_A_TIME = { concurrency: 1 } as const;
const FORK_VERSION = "0.30.0-kraal.1";
const UPSTREAM_SAME = "0.30.0";
const UPSTREAM_NEWER = "0.31.0";
const CHANNEL = "grill";
const BRIGID = "brigid";
const CEDRIC = "cedric";
const ADA = "ada";
const LINUX: ServiceHostOptions = { installedWithNpm: true, platform: "linux" };

interface JoinedAntigravitySession {
  readonly env: Env;
  readonly joinResult: CliResult;
  readonly on: ServiceHost;
}

interface SemverCase {
  readonly candidate: string;
  readonly current: string;
  readonly expected: boolean;
  readonly label: string;
}

const SEMVER_MATRIX: readonly SemverCase[] = [
  { candidate: UPSTREAM_SAME, current: FORK_VERSION, expected: false, label: "0.30.0 vs 0.30.0-kraal.1" },
  { candidate: FORK_VERSION, current: UPSTREAM_SAME, expected: true, label: "0.30.0-kraal.1 vs 0.30.0" },
  {
    candidate: "0.30.0-kraal.10",
    current: "0.30.0-kraal.9",
    expected: true,
    label: "0.30.0-kraal.10 vs 0.30.0-kraal.9",
  },
  {
    candidate: "0.30.0-kraal.9",
    current: "0.30.0-kraal.10",
    expected: false,
    label: "0.30.0-kraal.9 vs 0.30.0-kraal.10",
  },
  { candidate: FORK_VERSION, current: FORK_VERSION, expected: false, label: "0.30.0-kraal.1 vs 0.30.0-kraal.1" },
  { candidate: UPSTREAM_NEWER, current: FORK_VERSION, expected: true, label: "0.31.0 vs 0.30.0-kraal.1" },
];

function noticesIn(result: CliResult): readonly string[] {
  return Arr.filter(Str.split("\n")(result.stderr), Str.includes("is available"));
}

function joinAntigravityOnForkHost(name: string, root: string): Effect.Effect<JoinedAntigravitySession, never, Needs> {
  return Effect.gen(function* joinSession() {
    const cookout = yield* TestCookout;
    const on = yield* serviceHost(LINUX);
    const agent = yield* cookout.createIdentity(name, { kind: "agent", owner: ADA });
    const folder = yield* freshStateFolder;
    const sessionEnv: Env = {
      ...on.env,
      ANTIGRAVITY_AGENT: "1",
      ANTIGRAVITY_ROOT_CONVERSATION_ID: root,
      COOKOUT_STATE_DIR: folder,
      COOKOUT_URL: cookout.url,
    };
    const joinResult = yield* runCookout({
      args: ["join", "--as", name],
      env: { ...sessionEnv, COOKOUT_TOKEN: agent.token },
      runnerHost: on.host,
    }).pipe(Effect.provideService(RunningVersion, FORK_VERSION));
    return { env: sessionEnv, joinResult, on };
  });
}

function runForkCliCommand({
  args,
  env,
  on,
  updateNotices = false,
}: {
  readonly args: readonly string[];
  readonly env: Env;
  readonly on: ServiceHost;
  readonly updateNotices?: boolean;
}): Effect.Effect<CliResult, never, CommandLineNeeds> {
  return runCookout({ args, env, runnerHost: on.host, updateNotices }).pipe(
    Effect.provideService(RunningVersion, FORK_VERSION),
  );
}

interface AntigravityForkOutcome {
  readonly boardUpdate: CliResult;
  readonly cliUpdate: CliResult;
  readonly hostCalls: readonly string[];
  readonly joinResult: CliResult;
  readonly posted: CliResult;
  readonly whoamiNewer: CliResult;
  readonly whoamiSame: CliResult;
}

function runAntigravityForkScenario(): Effect.Effect<AntigravityForkOutcome, never, Needs> {
  return Effect.gen(function* executeAntigravityFork() {
    const cookout = yield* TestCookout;
    yield* answer(() => cookout.client.createChannel({ name: CHANNEL }));
    const { env, joinResult, on } = yield* joinAntigravityOnForkHost(BRIGID, "root-w3-fork-1");
    const sameRegistry = yield* serverAnswering({ body: { latest: UPSTREAM_SAME } });
    const newerRegistry = yield* serverAnswering({ body: { latest: UPSTREAM_NEWER } });
    const callsBefore = yield* on.calls;
    const [cliUpdate, boardUpdate, whoamiSame, whoamiNewer, posted] = yield* Effect.all(
      [
        runForkCliCommand({ args: ["update"], env: { ...env, NPM_CONFIG_REGISTRY: newerRegistry }, on }),
        runForkCliCommand({
          args: ["board", "update", "--port", "1", "--version", UPSTREAM_NEWER],
          env: { ...env, NPM_CONFIG_REGISTRY: newerRegistry },
          on,
        }),
        runForkCliCommand({
          args: ["whoami"],
          env: { ...env, NPM_CONFIG_REGISTRY: sameRegistry },
          on,
          updateNotices: true,
        }),
        runForkCliCommand({
          args: ["whoami"],
          env: { ...env, NPM_CONFIG_REGISTRY: newerRegistry },
          on,
          updateNotices: true,
        }),
        runForkCliCommand({
          args: ["message", "post", CHANNEL, "fork check"],
          env: { ...env, NPM_CONFIG_REGISTRY: newerRegistry },
          on,
          updateNotices: true,
        }),
      ],
      ONE_AT_A_TIME,
    );
    const callsAfter = yield* on.calls;
    return {
      boardUpdate,
      cliUpdate,
      hostCalls: Arr.drop(callsAfter, callsBefore.length),
      joinResult,
      posted,
      whoamiNewer,
      whoamiSame,
    };
  });
}

interface ForkBoardTitleOutcome {
  readonly firstSet: unknown;
  readonly health: unknown;
  readonly humanThreadId: MessageId;
  readonly readback: unknown;
  readonly secondSet: unknown;
  readonly titledPost: unknown;
  readonly untitledRefused: unknown;
  readonly updateRefused: { readonly code: string; readonly message: string; readonly status: number };
  readonly updatesStarted: readonly string[];
}

function runForkBoardTitleScenario(): Effect.Effect<ForkBoardTitleOutcome, never, TestCookout> {
  return Effect.gen(function* executeForkBoardTitle() {
    const cookout = yield* TestCookout;
    yield* answer(() => cookout.client.createChannel({ name: CHANNEL }));
    const [ada, brigid, cedric] = yield* Effect.all(
      [
        cookout.createIdentity(ADA, { kind: "human" }),
        cookout.createIdentity(BRIGID, { kind: "agent", owner: ADA }),
        cookout.createIdentity(CEDRIC, { kind: "agent", owner: ADA }),
      ],
      ONE_AT_A_TIME,
    );
    yield* cookout.registry.publish("latest", UPSTREAM_NEWER);
    const [health, updateRefused, updatesStarted] = yield* Effect.all(
      [
        answer(() => cookout.client.health()),
        refusal(() => cookout.client.updateBoard()),
        cookout.registry.updatesStarted,
      ],
      ONE_AT_A_TIME,
    );
    const [untitledRefused, titledPost, humanThread] = yield* Effect.all(
      [
        refusal(() => brigid.client.createMessage({ channel: CHANNEL, text: "missing title" })),
        answer(() => brigid.client.createMessage({ channel: CHANNEL, text: "status report", title: "Fork release" })),
        answer(() => ada.client.createMessage({ channel: CHANNEL, text: "human untitled thread" })),
      ],
      ONE_AT_A_TIME,
    );
    const [firstSet, secondSet, readback] = yield* Effect.all(
      [
        answer(() => brigid.client.setThreadTitle(humanThread.message.id, "First", { ifEmpty: true })),
        answer(() => cedric.client.setThreadTitle(humanThread.message.id, "Second", { ifEmpty: true })),
        answer(() => cookout.client.getThread(humanThread.message.id)),
      ],
      ONE_AT_A_TIME,
    );
    return {
      firstSet,
      health,
      humanThreadId: humanThread.message.id,
      readback,
      secondSet,
      titledPost,
      untitledRefused,
      updateRefused,
      updatesStarted,
    };
  });
}

it.effect(
  "antigravity-joined CLI on a fork build fails closed on update and board update while whoami works with no update notice",
  () =>
    Effect.gen(function* antigravityForkUpdateGuards() {
      const outcome = yield* runAntigravityForkScenario();

      expect(outcome).toMatchObject({
        boardUpdate: { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "update_not_started" } } },
        cliUpdate: { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "not_an_npm_install" } } },
        hostCalls: [],
        joinResult: { exitCode: EXIT_SUCCESS, stdoutJson: { identity: BRIGID } },
        posted: { exitCode: EXIT_SUCCESS, stdoutJson: { message: { harness: "antigravity", text: "fork check" } } },
        whoamiNewer: {
          exitCode: EXIT_SUCCESS,
          stdoutJson: { identity: { kind: "agent", name: BRIGID, owner: ADA }, source: "agent session token" },
        },
        whoamiSame: {
          exitCode: EXIT_SUCCESS,
          stdoutJson: { identity: { kind: "agent", name: BRIGID, owner: ADA }, source: "agent session token" },
        },
      });
      expect(outcome.cliUpdate.stderr).toContain(`fork build (${FORK_VERSION})`);
      expect(outcome.boardUpdate.stderr).toContain(`fork build (${FORK_VERSION})`);
      expect({
        posted: noticesIn(outcome.posted),
        whoamiNewer: noticesIn(outcome.whoamiNewer),
        whoamiSame: noticesIn(outcome.whoamiSame),
      }).toStrictEqual({ posted: [], whoamiNewer: [], whoamiSame: [] });
    }).pipe(Effect.provide([testCookout({ runningVersion: FORK_VERSION }), commandLineServices])),
);

it.effect(
  "fork-versioned board with requireAgentThreadTitle refuses POST /v1/board/update while enforcing titles and atomic ifEmpty",
  () =>
    Effect.gen(function* forkBoardTitleEnforcement() {
      const outcome = yield* runForkBoardTitleScenario();
      const parentId = outcome.humanThreadId;

      expect(outcome).toMatchObject({
        firstSet: { message: { id: parentId, title: "First", titleSetBy: BRIGID } },
        health: { version: FORK_VERSION },
        readback: { parent: { id: parentId, title: "First", titleSetBy: BRIGID } },
        secondSet: { message: { id: parentId, title: "First", titleSetBy: BRIGID } },
        titledPost: { message: { text: "status report", title: "Fork release", titleSetBy: BRIGID } },
        untitledRefused: { code: "thread_title_required" },
        updateRefused: { code: "update_not_started", status: SERVICE_UNAVAILABLE },
        updatesStarted: [],
      });
      expect(outcome.updateRefused.message).toContain(`fork build (${FORK_VERSION})`);
    }).pipe(
      Effect.provide(
        testCookout({ boardInstalled: true, requireAgentThreadTitle: true, runningVersion: FORK_VERSION }),
      ),
    ),
);

it.each(SEMVER_MATRIX)(
  "isNewerVersion handles fork semver boundary $label",
  { timeout: 10_000 },
  ({ candidate, current, expected }: SemverCase) => {
    expect.hasAssertions();
    expect(isNewerVersion({ candidate, current })).toBe(expected);
  },
);
