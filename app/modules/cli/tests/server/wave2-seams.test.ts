import { Array as Arr, Effect, FileSystem, Option, Path, String as Str } from "effect";
import type { CliResult, CommandLineNeeds, TestCookout, WakeBoard } from "../../../testing/server.ts";
import {
  TestCookout as Cookout,
  answer,
  commandLineServices,
  fakeWakeCommand,
  flockBinIn,
  freshDatabasePath,
  freshStateFolder,
  mention,
  runCookout,
  startRunner,
  startServe,
  testCookout,
  untilRunnerEvents,
  wakeBoard,
  wakeLockFileFor,
} from "../../../testing/server.ts";
import { createTestAgent, testClient } from "../../../testing/index.ts";
import { expect, it } from "@effect/vitest";
import type { CookoutClient } from "../../../sdk/index.ts";
import type { Scope } from "effect";
import type { Secrets } from "../../../secrets/server.ts";

type Env = Readonly<Record<string, string>>;
type WakeNeeds = CommandLineNeeds | Secrets | TestCookout | Scope.Scope;

const EXIT_SUCCESS = 0;
const EXIT_FAILURE = 1;
const ONE = 1;
const START = 0;
const MAX_LOCK_STEM_LENGTH = 80;
const LOCK_SUFFIX = ".lock";
const LOCK_HASH_PATTERN = /^.+-[0-9a-f]{16}\.lock$/u;
const SEAM_GUIDELINES = "# Board Rules\n\nAlways reply in-thread and include radar status when mentioning owners.";
const LONG_AGENT = "long-agent-name-for-wave2-guidelines-and-lock-hash-seam-01";

interface SeamBoardSetup {
  readonly admin: CookoutClient;
  readonly agentEnv: Env;
  readonly agentToken: string;
  readonly citation: string;
}

interface SeamFlowResult {
  readonly guidelines: CliResult;
  readonly joined: CliResult;
  readonly posted: CliResult;
  readonly refusedWithoutRadar: CliResult;
  readonly storedRadar: unknown;
}

function lockFilesIn(folder: string): Effect.Effect<readonly string[], never, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* readLocks() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const entries = yield* Effect.orDie(fs.readDirectory(path.join(folder, "wake-locks")));
    return Arr.sort(Arr.filter(entries, Str.endsWith(LOCK_SUFFIX)), Str.Order);
  });
}

function lockStemLength(fileName: string): number {
  return Str.slice(START, fileName.length - LOCK_SUFFIX.length)(fileName).length;
}

interface AgyWakeInput {
  readonly bin: string;
  readonly on: WakeBoard;
  readonly root: string;
  readonly token: string;
}

function agyWakeEnv({ bin, on, root, token }: AgyWakeInput): Env {
  return {
    ANTIGRAVITY_AGENT: "1",
    ANTIGRAVITY_ROOT_CONVERSATION_ID: root,
    COOKOUT_STATE_DIR: on.folder,
    COOKOUT_TOKEN: token,
    COOKOUT_URL: on.url,
    PATH: `${bin}:/usr/bin:/bin`,
  };
}

function seedUnreadThread(
  admin: CookoutClient,
  url: string,
): Effect.Effect<{ readonly agentToken: string; readonly citation: string }> {
  return Effect.gen(function* seedChannelAndThread() {
    const [ann, bob] = yield* Effect.all(
      [
        answer(() => createTestAgent({ by: admin, name: "ann" })),
        answer(() => createTestAgent({ by: admin, name: "bob" })),
      ],
      { concurrency: 1 },
    );
    yield* answer(() => admin.createChannel({ name: "grill" }));
    const annClient = testClient({ env: {}, token: ann.token, url });
    const bobClient = testClient({ env: {}, token: bob.token, url });
    const { message: thread } = yield* answer(() => annClient.createMessage({ channel: "grill", text: "Seed thread" }));
    yield* answer(() => bobClient.createMessage({ channel: "grill", replyTo: thread.id, text: "Unread reply" }));
    return { agentToken: ann.token, citation: `#${String(thread.id)}` };
  });
}

const setupGuidelinesRadarBoard: Effect.Effect<SeamBoardSetup, never, CommandLineNeeds | Scope.Scope> = Effect.gen(
  function* bootSeamBoard() {
    const database = yield* freshDatabasePath;
    const server = yield* startServe({
      database,
      env: { COOKOUT_BOARD_GUIDELINES: SEAM_GUIDELINES, COOKOUT_RADAR_REQUIRE_FOR_MENTION: "bob" },
    });
    const admin = testClient({ env: {}, token: server.adminSession, url: server.url });
    const { agentToken, citation } = yield* seedUnreadThread(admin, server.url);
    const stateDir = yield* freshStateFolder;
    const agentEnv: Env = {
      CLAUDECODE: "1",
      CLAUDE_CODE_SESSION_ID: "seam-s1",
      COOKOUT_RADAR_REQUIRE_FOR_MENTION: "bob",
      COOKOUT_STATE_DIR: stateDir,
      COOKOUT_URL: server.url,
    };
    return { admin, agentEnv, agentToken, citation };
  },
);

function runGuidelinesRadarFlow({
  admin,
  agentEnv,
  agentToken,
  citation,
}: SeamBoardSetup): Effect.Effect<SeamFlowResult, never, CommandLineNeeds> {
  return Effect.gen(function* executeSeamFlow() {
    const joined = yield* runCookout({
      args: ["join", "--as", "ann", "--json"],
      env: { ...agentEnv, COOKOUT_TOKEN: agentToken },
    });
    const guidelines = yield* runCookout({ args: ["guidelines"], env: agentEnv });
    const refusedWithoutRadar = yield* runCookout({
      args: ["message", "post", "grill", `@bob please review ${citation}`],
      env: agentEnv,
    });
    const posted = yield* runCookout({
      args: ["message", "post", "grill", `@bob please review ${citation}`, "--waiting", "Approve wave 2?"],
      env: agentEnv,
    });
    const listed = yield* answer(() => admin.listMessages("grill"));
    const storedRadar = Option.getOrUndefined(
      Arr.findFirst(listed.messages, (msg) => Str.includes("Approve wave 2?")(msg.text)),
    );
    return { guidelines, joined, posted, refusedWithoutRadar, storedRadar };
  });
}

it.effect(
  "seam l020 x l030: board with guidelines and radar-require serves join/guidelines and posts radar with unread citation warning",
  () =>
    Effect.gen(function* guidelinesAndRadarFlow() {
      const setup = yield* setupGuidelinesRadarBoard;
      const result = yield* runGuidelinesRadarFlow(setup);

      expect(result).toMatchObject({
        guidelines: { exitCode: EXIT_SUCCESS, stderr: "", stdoutJson: { guidelines: SEAM_GUIDELINES } },
        joined: {
          exitCode: EXIT_SUCCESS,
          stderrJson: { guidelines: SEAM_GUIDELINES },
          stdoutJson: { guidelines: SEAM_GUIDELINES, identity: "ann", source: "COOKOUT_TOKEN" },
        },
        posted: {
          exitCode: EXIT_SUCCESS,
          stderrJson: {
            warning: `cited thread ${setup.citation} has 1 unread (unacked) reply — verify live before publishing`,
          },
          stdoutJson: {
            message: {
              data: { radar: { question: "Approve wave 2?", status: "waiting" } },
              text: `@bob please review ${setup.citation}\n\n⏳ Waiting: Approve wave 2?`,
            },
          },
        },
        refusedWithoutRadar: { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "usage" } }, stdout: "" },
        storedRadar: { data: { radar: { question: "Approve wave 2?", status: "waiting" } } },
      });
    }).pipe(Effect.scoped, Effect.provide(commandLineServices)),
);

interface JoinedWakeSeam {
  readonly expectedLockName: string;
  readonly joined: {
    readonly exitCode: number;
    readonly stderrJson: unknown;
    readonly stdoutJson: unknown;
  };
  readonly lockName: string;
}

function runWakeOnceAndReadLock(
  on: WakeBoard,
  bin: string,
  root: string,
): Effect.Effect<{ readonly expectedLockName: string; readonly lockName: string }, never, WakeNeeds> {
  return Effect.gen(function* wakeAndInspectLock() {
    const path = yield* Path.Path;
    const runner = yield* startRunner({ COOKOUT_STATE_DIR: on.folder, PATH: bin });
    yield* mention({ ada: on.ada, text: `@${LONG_AGENT} check guidelines and wake lock` });
    yield* untilRunnerEvents({ agent: LONG_AGENT, count: ONE, on, type: "exit" });
    yield* runner.stop;
    const locks = yield* lockFilesIn(on.folder);
    const expectedLockPath = yield* wakeLockFileFor({
      agent: LONG_AGENT,
      folder: on.folder,
      harness: "antigravity",
      root,
      url: on.url,
    });
    return {
      expectedLockName: path.basename(expectedLockPath),
      lockName: Option.getOrElse(Arr.head(locks), () => ""),
    };
  });
}

function joinWakeWithGuidelines(root: string): Effect.Effect<JoinedWakeSeam, never, WakeNeeds> {
  return Effect.gen(function* runJoinWakeSeam() {
    const cookout = yield* Cookout;
    const path = yield* Path.Path;
    const on = yield* wakeBoard;
    const agent = yield* cookout.createIdentity(LONG_AGENT, { owner: "ada" });
    const bin = yield* flockBinIn(on.folder);
    const wake = yield* fakeWakeCommand({ log: path.join(on.folder, "wake.log") });
    const joined = yield* runCookout({
      args: ["join", "--as", LONG_AGENT, "--wake", "--", ...wake],
      env: agyWakeEnv({ bin, on, root, token: agent.token }),
    });
    const lockInfo = yield* runWakeOnceAndReadLock(on, bin, root);
    return {
      ...lockInfo,
      joined: { exitCode: joined.exitCode, stderrJson: joined.stderrJson, stdoutJson: joined.stdoutJson },
    };
  });
}

it.effect(
  "seam l020 x l031: antigravity join --wake receives board guidelines and creates <=80-char URL-hashed wake lock",
  () =>
    Effect.gen(function* wakeGuidelinesAndHashedLock() {
      const sharedRoot = "conv-wave2-seam-shared";
      const first = yield* joinWakeWithGuidelines(sharedRoot).pipe(
        Effect.provide(testCookout({ boardGuidelines: SEAM_GUIDELINES })),
      );
      const second = yield* joinWakeWithGuidelines(sharedRoot).pipe(
        Effect.provide(testCookout({ boardGuidelines: SEAM_GUIDELINES })),
      );

      const expectedJoin = {
        exitCode: EXIT_SUCCESS,
        stderrJson: { guidelines: SEAM_GUIDELINES },
        stdoutJson: { guidelines: SEAM_GUIDELINES, identity: LONG_AGENT },
      };

      expect([first.joined, second.joined]).toMatchObject([expectedJoin, expectedJoin]);
      expect([first.lockName, second.lockName]).toStrictEqual([first.expectedLockName, second.expectedLockName]);
      expect(first.lockName).not.toBe(second.lockName);
      expect([
        LOCK_HASH_PATTERN.test(first.lockName),
        LOCK_HASH_PATTERN.test(second.lockName),
        lockStemLength(first.lockName) <= MAX_LOCK_STEM_LENGTH,
        lockStemLength(second.lockName) <= MAX_LOCK_STEM_LENGTH,
      ]).toStrictEqual([true, true, true, true]);
    }).pipe(Effect.provide(commandLineServices)),
);

it.effect(
  "seam l030 x l040 producer: cookout message post --waiting with <3 literal and :rocket: stores exact text and data.radar",
  () =>
    Effect.gen(function* radarShortcodeProducerContract() {
      const cookout = yield* Cookout;
      const ann = yield* cookout.createIdentity("ann");
      const folder = yield* freshStateFolder;
      yield* answer(() => ann.client.createChannel({ name: "grill" }));
      const posted = yield* runCookout({
        args: ["message", "post", "grill", "Deploy update <3", "--waiting", "ETA <3 minutes :rocket:"],
        env: { COOKOUT_STATE_DIR: folder, COOKOUT_TOKEN: ann.token, COOKOUT_URL: cookout.url },
      });

      expect(posted).toMatchObject({
        exitCode: EXIT_SUCCESS,
        stderr: "",
        stdoutJson: {
          message: {
            data: { radar: { question: "ETA <3 minutes :rocket:", status: "waiting" } },
            text: "Deploy update <3\n\n⏳ Waiting: ETA <3 minutes :rocket:",
          },
        },
      });
    }).pipe(Effect.provide([testCookout(), commandLineServices])),
);
