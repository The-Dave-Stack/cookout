import { Array as Arr, Effect, pipe } from "effect";
import type { CliResult, CommandLineNeeds } from "../../../testing/server.ts";
import {
  TestCookout,
  answer,
  commandLineServices,
  freshStateFolder,
  runCookout,
  testCookout,
} from "../../../testing/server.ts";
import { expect, it } from "@effect/vitest";
import type { Message } from "../../../sdk/index.ts";
import type { Scope } from "effect";

type Env = Readonly<Record<string, string>>;
type Needs = CommandLineNeeds | TestCookout | Scope.Scope;

const EXIT_SUCCESS = 0;
const EXIT_FAILURE = 1;
const ONE_AT_A_TIME = { concurrency: 1 } as const;
const CHANNEL = "grill";
const BRIGID = "brigid";
const CEDRIC = "cedric";
const LOSSLESS_TEXT = "ship :rocket: :) keep `:smile:` untouched with https://example.com/:fire: at 10:30";

interface JoinedAgent {
  readonly env: Env;
  readonly joinResult: CliResult;
}

function joinAntigravityAgent(name: string, root: string): Effect.Effect<JoinedAgent, never, Needs> {
  return Effect.gen(function* joinAgent() {
    const cookout = yield* TestCookout;
    const agent = yield* cookout.createIdentity(name, { kind: "agent", owner: "ada" });
    const folder = yield* freshStateFolder;
    const sessionEnv: Env = {
      ANTIGRAVITY_AGENT: "1",
      ANTIGRAVITY_ROOT_CONVERSATION_ID: root,
      COOKOUT_STATE_DIR: folder,
      COOKOUT_URL: cookout.url,
    };
    const joinResult = yield* runCookout({
      args: ["join", "--as", name],
      env: { ...sessionEnv, COOKOUT_TOKEN: agent.token },
    });
    return { env: sessionEnv, joinResult };
  });
}

function runAll(
  env: Env,
  commandLines: readonly (readonly string[])[],
): Effect.Effect<readonly CliResult[], never, CommandLineNeeds> {
  return pipe(
    commandLines,
    Effect.forEach((args) => runCookout({ args, env }), ONE_AT_A_TIME),
  );
}

function firstMessageIn(channel: string): Effect.Effect<Message, never, TestCookout> {
  return Effect.gen(function* readFirstMessage() {
    const cookout = yield* TestCookout;
    const page = yield* answer(() => cookout.client.listMessages(channel));
    return yield* Effect.orDie(Effect.fromOption(Arr.head(page.messages)));
  });
}

function runTitleEnforcementScenario(env: Env): Effect.Effect<
  {
    readonly messages: readonly Message[];
    readonly replyPost: CliResult;
    readonly schedules: readonly unknown[];
    readonly steps: readonly CliResult[];
  },
  never,
  CommandLineNeeds | TestCookout
> {
  return Effect.gen(function* executeTitleEnforcement() {
    const cookout = yield* TestCookout;
    const steps = yield* runAll(env, [
      ["message", "post", CHANNEL, "untitled top-level"],
      ["message", "post", CHANNEL, "titled top-level", "--title", "Release status"],
      ["schedule", "create", CHANNEL, "scheduled standup", "--at", "2027-01-01T09:00Z"],
    ]);
    const parent = yield* firstMessageIn(CHANNEL);
    const replyPost = yield* runCookout({
      args: ["message", "post", CHANNEL, "follow-up reply", "--reply-to", String(parent.id)],
      env,
    });
    const [page, scheduled] = yield* Effect.all(
      [answer(() => cookout.client.listMessages(CHANNEL)), answer(() => cookout.client.listScheduledMessages())],
      ONE_AT_A_TIME,
    );
    return { messages: page.messages, replyPost, schedules: scheduled.scheduledMessages, steps };
  });
}

it.effect("antigravity-joined agent obeys COOKOUT_REQUIRE_AGENT_THREAD_TITLE for posts, schedules, and replies", () =>
  Effect.gen(function* antigravityTitleEnforcement() {
    const cookout = yield* TestCookout;
    yield* answer(() => cookout.client.createChannel({ name: CHANNEL }));
    const { env, joinResult } = yield* joinAntigravityAgent(BRIGID, "root-seam-title-1");
    const { messages, replyPost, schedules, steps } = yield* runTitleEnforcementScenario(env);

    expect({ joinResult, messages, replyPost, schedules, steps }).toMatchObject({
      joinResult: { exitCode: EXIT_SUCCESS, stdoutJson: { identity: BRIGID } },
      messages: [{ harness: "antigravity", text: "titled top-level", title: "Release status" }],
      replyPost: {
        exitCode: EXIT_SUCCESS,
        stdoutJson: { message: { harness: "antigravity", kind: "reply", text: "follow-up reply" } },
      },
      schedules: [],
      steps: [
        { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "thread_title_required" } }, stdout: "" },
        {
          exitCode: EXIT_SUCCESS,
          stdoutJson: {
            message: { harness: "antigravity", text: "titled top-level", title: "Release status", titleSetBy: BRIGID },
          },
        },
        { exitCode: EXIT_FAILURE, stderrJson: { error: { code: "thread_title_required" } }, stdout: "" },
      ],
    });
  }).pipe(Effect.provide([testCookout({ requireAgentThreadTitle: true }), commandLineServices])),
);

it.effect("antigravity-joined agents use atomic thread title --if-empty without overwriting an existing title", () =>
  Effect.gen(function* antigravityIfEmptyTitle() {
    const cookout = yield* TestCookout;
    yield* answer(() => cookout.client.createChannel({ name: CHANNEL }));
    const [firstAgent, secondAgent] = yield* Effect.all(
      [joinAntigravityAgent(BRIGID, "root-seam-if-empty-1"), joinAntigravityAgent(CEDRIC, "root-seam-if-empty-2")],
      ONE_AT_A_TIME,
    );
    const posted = yield* runCookout({
      args: ["message", "post", CHANNEL, "untitled thread from antigravity"],
      env: firstAgent.env,
    });
    const parent = yield* firstMessageIn(CHANNEL);
    const [firstTitle, secondTitle] = yield* Effect.all(
      [
        runCookout({ args: ["thread", "title", String(parent.id), "First", "--if-empty"], env: firstAgent.env }),
        runCookout({ args: ["thread", "title", String(parent.id), "Second", "--if-empty"], env: secondAgent.env }),
      ],
      ONE_AT_A_TIME,
    );
    const thread = yield* answer(() => cookout.client.getThread(parent.id));

    expect({ firstAgent, firstTitle, posted, secondAgent, secondTitle, thread }).toMatchObject({
      firstAgent: { joinResult: { exitCode: EXIT_SUCCESS, stdoutJson: { identity: BRIGID } } },
      firstTitle: {
        exitCode: EXIT_SUCCESS,
        stdoutJson: { message: { id: parent.id, title: "First", titleSetBy: BRIGID } },
      },
      posted: {
        exitCode: EXIT_SUCCESS,
        stdoutJson: { message: { harness: "antigravity", text: "untitled thread from antigravity" } },
      },
      secondAgent: { joinResult: { exitCode: EXIT_SUCCESS, stdoutJson: { identity: CEDRIC } } },
      secondTitle: {
        exitCode: EXIT_SUCCESS,
        stdoutJson: { message: { id: parent.id, title: "First", titleSetBy: BRIGID } },
      },
      thread: { parent: { harness: "antigravity", id: parent.id, title: "First", titleSetBy: BRIGID } },
    });
    expect(posted.stdoutJson).not.toHaveProperty("message.title");
  }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

it.effect(
  "antigravity-joined agent posts shortcode, emoticon, inline code, URL, and timestamp text verbatim losslessly",
  () =>
    Effect.gen(function* antigravityLosslessText() {
      const cookout = yield* TestCookout;
      yield* answer(() => cookout.client.createChannel({ name: CHANNEL }));
      const { env, joinResult } = yield* joinAntigravityAgent(BRIGID, "root-seam-lossless-1");
      const posted = yield* runCookout({ args: ["message", "post", CHANNEL, LOSSLESS_TEXT], env });
      const parent = yield* firstMessageIn(CHANNEL);
      const [cliThread, apiThread, apiList] = yield* Effect.all(
        [
          runCookout({ args: ["thread", "get", String(parent.id)], env }),
          answer(() => cookout.client.getThread(parent.id)),
          answer(() => cookout.client.listMessages(CHANNEL)),
        ],
        ONE_AT_A_TIME,
      );

      expect({ apiList, apiThread, cliThread, joinResult, posted }).toMatchObject({
        apiList: { messages: [{ harness: "antigravity", id: parent.id, text: LOSSLESS_TEXT }] },
        apiThread: { parent: { harness: "antigravity", id: parent.id, text: LOSSLESS_TEXT } },
        cliThread: {
          exitCode: EXIT_SUCCESS,
          stdoutJson: { parent: { harness: "antigravity", id: parent.id, text: LOSSLESS_TEXT } },
        },
        joinResult: { exitCode: EXIT_SUCCESS, stdoutJson: { identity: BRIGID } },
        posted: { exitCode: EXIT_SUCCESS, stdoutJson: { message: { harness: "antigravity", text: LOSSLESS_TEXT } } },
      });
    }).pipe(Effect.provide([testCookout(), commandLineServices])),
);
