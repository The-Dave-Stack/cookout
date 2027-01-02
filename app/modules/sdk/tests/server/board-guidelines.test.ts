import { TestCookout, answer, refusal, testCookout } from "../../../testing/server.ts";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

const GUIDELINES = "# Board Guidelines\n\nKeep threads focused and tag owners when blocked.";
const UNAUTHORIZED = 401;

it.effect("boardGuidelines returns null when no guidelines are configured and omits guidelines on join", () =>
  Effect.gen(function* guidelinesUnset() {
    const cookout = yield* TestCookout;
    const aide = yield* cookout.createIdentity("aide");

    const fromAdmin = yield* answer(() => cookout.client.boardGuidelines());
    const fromAgent = yield* answer(() => aide.client.boardGuidelines());
    const joined = yield* answer(() => aide.client.join({ as: "aide" }));
    const fromSession = yield* answer(() => cookout.clientFor(joined.agentSessionToken).boardGuidelines());

    expect(fromAdmin).toStrictEqual({ guidelines: null });
    expect(fromAgent).toStrictEqual({ guidelines: null });
    expect(fromSession).toStrictEqual({ guidelines: null });
    expect("guidelines" in joined).toBe(false);
  }).pipe(Effect.provide(testCookout())),
);

it.effect("boardGuidelines requires authentication", () =>
  Effect.gen(function* guidelinesRequiresAuth() {
    const cookout = yield* TestCookout;
    const anonymous = cookout.clientFor();
    const denied = yield* refusal(() => anonymous.boardGuidelines());

    expect(denied).toMatchObject({ code: "token_missing", status: UNAUTHORIZED });
  }).pipe(Effect.provide(testCookout({ boardGuidelines: GUIDELINES }))),
);

it.effect("boardGuidelines returns configured guidelines for any authenticated identity", () =>
  Effect.gen(function* guidelinesConfigured() {
    const cookout = yield* TestCookout;
    const aide = yield* cookout.createIdentity("aide");
    const joined = yield* answer(() => aide.client.join({ as: "aide" }));

    const fromAdmin = yield* answer(() => cookout.client.boardGuidelines());
    const fromAgent = yield* answer(() => aide.client.boardGuidelines());
    const fromSession = yield* answer(() => cookout.clientFor(joined.agentSessionToken).boardGuidelines());

    expect(fromAdmin).toStrictEqual({ guidelines: GUIDELINES });
    expect(fromAgent).toStrictEqual({ guidelines: GUIDELINES });
    expect(fromSession).toStrictEqual({ guidelines: GUIDELINES });
    expect(joined.guidelines).toBe(GUIDELINES);
  }).pipe(Effect.provide(testCookout({ boardGuidelines: GUIDELINES }))),
);

it.effect("collecting an approved agent join request includes guidelines when configured", () =>
  Effect.gen(function* collectIncludesGuidelines() {
    const cookout = yield* TestCookout;
    yield* cookout.createIdentity("worker");
    const anonymous = cookout.clientFor();
    const started = yield* answer(() => anonymous.startAgentJoin({ as: "worker", host: "box-1" }));
    yield* answer(() => cookout.client.approveAgentJoin(started.userCode));
    const collected = yield* answer(() => anonymous.collectAgentJoin(started.requestId));

    expect(collected).toMatchObject({
      agentSession: { guidelines: GUIDELINES, identity: "worker" },
      status: "approved",
    });
  }).pipe(Effect.provide(testCookout({ boardGuidelines: GUIDELINES }))),
);

it.effect("redeeming a join code includes guidelines when configured", () =>
  Effect.gen(function* redeemCodeIncludesGuidelines() {
    const cookout = yield* TestCookout;
    const anonymous = cookout.clientFor();
    const created = yield* answer(() => cookout.client.createJoinCode({ displayName: "Code Aide", name: "code-aide" }));
    const redeemed = yield* answer(() => anonymous.redeemJoinCode({ joinCode: created.joinCode }));

    expect(redeemed).toMatchObject({
      guidelines: GUIDELINES,
      identity: "code-aide",
    });
  }).pipe(Effect.provide(testCookout({ boardGuidelines: GUIDELINES }))),
);
