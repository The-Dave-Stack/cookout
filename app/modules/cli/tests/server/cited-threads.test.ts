import { Array as Arr, Deferred, Effect, Fiber, Layer, String as Str } from "effect";
import { HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http";
import {
  TestCookout,
  answer,
  commandLineServices,
  freshStateFolder,
  runCookout,
  serverAnsweringPaths,
  testCookout,
} from "../../../testing/server.ts";
import { expect, it } from "@effect/vitest";
import { nodeHttpServer, serverUrl } from "../../../http/server.ts";
import { TestClock } from "effect/testing";

const ONE_AT_A_TIME = { concurrency: 1 } as const;
const EXIT_SUCCESS = 0;
const ONE_WARNING = 1;
const MAX_WARNINGS = 5;
const SIX_THREADS = 6;
const LISTEN = { host: "127.0.0.1", port: 0 } as const;

const cannedMessage = {
  message: {
    author: { name: "ann" },
    channel: "grill",
    createdAt: "2027-01-02T00:00:00.000Z",
    id: 99,
    kind: "top-level",
    latestReplyAt: null,
    latestReplyId: null,
    mentions: [],
    repliers: [],
    replyCount: 0,
    text: "See #42",
  },
  unknownMentions: [],
};

function stderrLines(stderr: string): readonly string[] {
  return Arr.filter(Str.split("\n")(Str.trim(stderr)), Str.isNonEmpty);
}

const unreadThreadsBoard = Effect.gen(function* setupUnreadBoard() {
  const cookout = yield* TestCookout;
  const [ann, bob, folder] = yield* Effect.all(
    [cookout.createIdentity("ann"), cookout.createIdentity("bob"), freshStateFolder],
    ONE_AT_A_TIME,
  );
  yield* Effect.all(
    [
      answer(() => ann.client.createChannel({ name: "grill" })),
      answer(() => ann.client.createChannel({ name: "ops" })),
    ],
    ONE_AT_A_TIME,
  );
  const { message: threadA } = yield* answer(() => ann.client.createMessage({ channel: "grill", text: "Thread A" }));
  const { message: replyA1 } = yield* answer(() =>
    bob.client.createMessage({ channel: "grill", replyTo: threadA.id, text: "Reply 1" }),
  );
  yield* answer(() => bob.client.createMessage({ channel: "grill", replyTo: threadA.id, text: "Reply 2" }));
  const { message: threadB } = yield* answer(() => ann.client.createMessage({ channel: "grill", text: "Thread B" }));
  const { message: replyB1 } = yield* answer(() =>
    bob.client.createMessage({ channel: "grill", replyTo: threadB.id, text: "Single reply" }),
  );
  const { message: threadC } = yield* answer(() =>
    bob.client.createMessage({ channel: "ops", text: "@ann unread top-level" }),
  );
  return {
    ann,
    cookout,
    env: { COOKOUT_STATE_DIR: folder, COOKOUT_TOKEN: ann.token, COOKOUT_URL: cookout.url },
    replyA1,
    replyB1,
    threadA,
    threadB,
    threadC,
  };
});

it.effect("cookout message post warns on stderr for unread cited board thread URLs", () =>
  Effect.gen(function* warnsOnBoardUrls() {
    const { cookout, env, threadA, threadB } = yield* unreadThreadsBoard;
    const results = yield* Effect.all(
      [
        runCookout({
          args: ["message", "post", "grill", `Check ${cookout.url}/#/channels/grill/threads/${String(threadA.id)}.`],
          env,
        }),
        runCookout({
          args: ["message", "post", "grill", `Inbox ${cookout.url}/#/inbox/grill/${String(threadB.id)}`],
          env,
        }),
        runCookout({
          args: ["message", "post", "grill", `Path ${cookout.url}/c/grill/t/${String(threadB.id)}`],
          env,
        }),
      ],
      ONE_AT_A_TIME,
    );

    expect(results).toMatchObject([
      {
        exitCode: EXIT_SUCCESS,
        stderrJson: {
          warning: `cited thread #${String(threadA.id)} has 2 unread (unacked) replies — verify live before publishing`,
        },
        stdoutJson: { message: { channel: "grill" } },
      },
      {
        exitCode: EXIT_SUCCESS,
        stderrJson: {
          warning: `cited thread #${String(threadB.id)} has 1 unread (unacked) reply — verify live before publishing`,
        },
      },
      {
        exitCode: EXIT_SUCCESS,
        stderrJson: {
          warning: `cited thread #${String(threadB.id)} has 1 unread (unacked) reply — verify live before publishing`,
        },
      },
    ]);
  }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

it.effect("cookout message post warns on stderr for shortlinks, bare citations and terminal text mode", () =>
  Effect.gen(function* warnsOnShortlinksAndBare() {
    const { env, replyA1, threadA, threadB, threadC } = yield* unreadThreadsBoard;
    const [shortlinkPost, barePost, textTerminalPost] = yield* Effect.all(
      [
        runCookout({
          args: ["message", "post", "grill", `Shortlink #grill/${String(threadA.id)} and #${String(replyA1.id)}`],
          env,
        }),
        runCookout({ args: ["message", "post", "grill", `Bare #${String(threadC.id)}`], env }),
        runCookout({
          args: ["message", "post", "grill", `Terminal #${String(threadB.id)}`],
          env,
          stderrTerminal: true,
        }),
      ],
      ONE_AT_A_TIME,
    );

    expect(stderrLines(shortlinkPost.stderr)).toHaveLength(ONE_WARNING);
    expect(barePost).toMatchObject({
      exitCode: EXIT_SUCCESS,
      stderrJson: {
        warning: `cited thread #${String(threadC.id)} has 1 unread (unacked) reply — verify live before publishing`,
      },
    });
    expect(textTerminalPost.stderr).toContain(
      `Warning: cited thread #${String(threadB.id)} has 1 unread (unacked) reply — verify live before publishing`,
    );
  }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

it.effect("cookout message post never warns on GitHub issue refs, foreign URLs, acked threads or plain posts", () =>
  Effect.gen(function* noFalsePositives() {
    const { ann, env, replyB1, threadB } = yield* unreadThreadsBoard;
    const beforeAck = yield* Effect.all(
      [
        runCookout({ args: ["message", "post", "grill", `Fixes #1375 and org/repo#${String(threadB.id)}`], env }),
        runCookout({
          args: [
            "message",
            "post",
            "grill",
            `External https://other.example/#/channels/grill/threads/${String(threadB.id)} and https://[invalid`,
          ],
          env,
        }),
        runCookout({ args: ["message", "post", "grill", "Just a normal status update."], env }),
      ],
      ONE_AT_A_TIME,
    );
    yield* answer(() => ann.client.ack(replyB1.id));
    const ackedPost = yield* runCookout({
      args: ["message", "post", "grill", `Now acked #${String(threadB.id)}`],
      env,
    });

    expect([...beforeAck, ackedPost]).toMatchObject([
      { exitCode: EXIT_SUCCESS, stderr: "" },
      { exitCode: EXIT_SUCCESS, stderr: "" },
      { exitCode: EXIT_SUCCESS, stderr: "" },
      { exitCode: EXIT_SUCCESS, stderr: "" },
    ]);
  }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

it.effect("cookout message post caps cited-thread warnings at 5 per message", () =>
  Effect.gen(function* capsCitedThreads() {
    const cookout = yield* TestCookout;
    const [ann, bob, folder] = yield* Effect.all(
      [cookout.createIdentity("ann"), cookout.createIdentity("bob"), freshStateFolder],
      ONE_AT_A_TIME,
    );
    yield* answer(() => ann.client.createChannel({ name: "grill" }));
    const threadIds = yield* Effect.forEach(
      Arr.makeBy(SIX_THREADS, (index) => index),
      (index) =>
        Effect.gen(function* makeUnreadThread() {
          const { message } = yield* answer(() =>
            ann.client.createMessage({ channel: "grill", text: `Thread ${String(index)}` }),
          );
          yield* answer(() => bob.client.createMessage({ channel: "grill", replyTo: message.id, text: "Reply" }));
          return message.id;
        }),
      ONE_AT_A_TIME,
    );
    const citations = Arr.join(
      Arr.map(threadIds, (id) => `#${String(id)}`),
      " ",
    );
    const env = { COOKOUT_STATE_DIR: folder, COOKOUT_TOKEN: ann.token, COOKOUT_URL: cookout.url };
    const result = yield* runCookout({ args: ["message", "post", "grill", `Citing ${citations}`], env });

    expect(result.exitCode).toBe(EXIT_SUCCESS);
    expect(stderrLines(result.stderr)).toHaveLength(MAX_WARNINGS);
  }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

it.effect("cookout message post fails open when the inbox check returns an error", () =>
  Effect.gen(function* failsOpenOnError() {
    const folder = yield* freshStateFolder;
    const errorUrl = yield* serverAnsweringPaths({
      "/v1/inbox": { body: { error: { code: "internal_error", message: "boom" } }, status: 500 },
      "/v1/messages": { body: cannedMessage, status: 201 },
    });
    const errorResult = yield* runCookout({
      args: ["message", "post", "grill", "See #42"],
      env: { COOKOUT_STATE_DIR: folder, COOKOUT_TOKEN: "tok", COOKOUT_URL: errorUrl },
    });

    expect(errorResult).toMatchObject({ exitCode: EXIT_SUCCESS, stderr: "", stdoutJson: cannedMessage });
  }).pipe(Effect.provide(commandLineServices)),
);

const startHangingInboxServer = Effect.gen(function* makeHangingServer() {
  const inboxHit = yield* Deferred.make<boolean>();
  const releaseInbox = yield* Deferred.make<boolean>();
  const slowServer = HttpServer.serve(
    Effect.flatMap(HttpServerRequest.HttpServerRequest, ({ url }) => {
      const { pathname } = new URL(url, "http://127.0.0.1");
      if (pathname === "/v1/inbox") {
        return Effect.andThen(
          Deferred.succeed(inboxHit, true),
          Effect.as(Deferred.await(releaseInbox), HttpServerResponse.empty({ status: 204 })),
        );
      }
      return Effect.succeed(HttpServerResponse.jsonUnsafe(cannedMessage, { status: 201 }));
    }),
  ).pipe(Layer.provideMerge(nodeHttpServer(LISTEN)));
  const built = yield* Layer.build(slowServer).pipe(Effect.orDie);
  const url = yield* Effect.provideContext(serverUrl, built);
  return { inboxHit, releaseInbox, url };
});

it.effect("cookout message post fails open when the inbox check times out", () =>
  Effect.gen(function* failsOpenOnTimeout() {
    const folder = yield* freshStateFolder;
    const { inboxHit, releaseInbox, url } = yield* startHangingInboxServer;
    const running = yield* Effect.forkScoped(
      runCookout({
        args: ["message", "post", "grill", "See #42"],
        env: { COOKOUT_STATE_DIR: folder, COOKOUT_TOKEN: "tok", COOKOUT_URL: url },
      }),
    );
    yield* Deferred.await(inboxHit);
    yield* TestClock.adjust("3 seconds");
    const timeoutResult = yield* Fiber.join(running);
    yield* Deferred.succeed(releaseInbox, true);

    expect(timeoutResult).toMatchObject({ exitCode: EXIT_SUCCESS, stderr: "", stdoutJson: cannedMessage });
  }).pipe(Effect.provide(commandLineServices)),
);
