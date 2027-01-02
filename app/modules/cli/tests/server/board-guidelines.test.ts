import { Array as Arr, Effect, FileSystem, Option, Path, Schema, String as Str } from "effect";
import {
  TestCookout,
  answer,
  commandLineServices,
  freshDatabasePath,
  freshStateFolder,
  runCookout,
  runServe,
  startServe,
  testCookout,
} from "../../../testing/server.ts";
import { expect, it } from "@effect/vitest";
import { redeemSetupLinkPath, setupLinkWebPath } from "../../../logins/setup-links.ts";
import { NodeServices } from "@effect/platform-node";
import type { Scope } from "effect";
import { boardGuidelinesPath } from "../../../http/index.ts";
import { request } from "../../../http/client.ts";
import { secretsLive } from "../../../secrets/server.ts";

const EXIT_SUCCESS = 0;
const EXIT_FAILURE = 1;
const MAX_BYTES = 32_768;
const OVER_LIMIT_BYTES = 32_769;
const MULTI_BYTE_CHAR = "é";
const MULTI_BYTE_COUNT = 16_385;
const INLINE_GUIDELINES = "Follow inline board rules.";
const FILE_GUIDELINES = "# File Guidelines\n\nAlways reply in-thread and keep updates concise.";
const EXPORT_LINE = /^export COOKOUT_SESSION=\S+$/u;
const isSetupLine = Schema.is(Schema.Struct({ expiresAt: Schema.String, setupLink: Schema.String }));

function setupLinkIn(lines: readonly unknown[]): string {
  return Option.match(Arr.findFirst(lines, isSetupLine), {
    onNone: () => "",
    onSome: ({ setupLink }) => setupLink,
  });
}

function claudeEnv(session: string, shared: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  return { ...shared, CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: session };
}

function guidelinesFromServe(url: string, setupLink: string): Effect.Effect<unknown> {
  const [, secret = ""] = Str.split(setupLinkWebPath)(setupLink);
  return Effect.gen(function* redeemAndFetchGuidelines() {
    const redeemed = yield* answer(() =>
      request({ baseUrl: url, body: { name: "admin", secret }, method: "POST", path: redeemSetupLinkPath }),
    );
    const [rawCookie = ""] = redeemed.headers.getSetCookie();
    const cookie = Arr.headNonEmpty(Str.split("; ")(rawCookie));
    const response = yield* answer(() =>
      request({ baseUrl: url, headers: { cookie }, method: "GET", path: boardGuidelinesPath }),
    );
    return response.json;
  });
}

function writeTempGuidelines(
  name: string,
  content: string,
): Effect.Effect<string, never, FileSystem.FileSystem | Path.Path | Scope.Scope> {
  return Effect.gen(function* makeFile() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "cookout-guidelines-" });
    const filePath = path.join(dir, name);
    yield* fs.writeFileString(filePath, content);
    return filePath;
  }).pipe(Effect.orDie);
}

it.effect("cookout board start serves COOKOUT_BOARD_GUIDELINES inline text", () =>
  Effect.gen(function* servesInline() {
    const database = yield* freshDatabasePath;
    const server = yield* startServe({
      database,
      env: { COOKOUT_BOARD_GUIDELINES: INLINE_GUIDELINES },
      redeemSetupLink: false,
    });
    const response = yield* guidelinesFromServe(server.url, setupLinkIn(server.lines));

    expect(response).toStrictEqual({ guidelines: INLINE_GUIDELINES });
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, secretsLive])),
);

it.effect("cookout board start serves COOKOUT_BOARD_GUIDELINES_FILE and lets file win over inline", () =>
  Effect.gen(function* fileWinsOverInline() {
    const filePath = yield* writeTempGuidelines("guidelines.md", FILE_GUIDELINES);
    const database = yield* freshDatabasePath;
    const server = yield* startServe({
      database,
      env: { COOKOUT_BOARD_GUIDELINES: INLINE_GUIDELINES, COOKOUT_BOARD_GUIDELINES_FILE: filePath },
      redeemSetupLink: false,
    });
    const response = yield* guidelinesFromServe(server.url, setupLinkIn(server.lines));

    expect(response).toStrictEqual({ guidelines: FILE_GUIDELINES });
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, secretsLive])),
);

it.effect("cookout board start treats whitespace-only guidelines file as null", () =>
  Effect.gen(function* whitespaceFileIsNull() {
    const emptyPath = yield* writeTempGuidelines("empty.md", "   \n\t  ");
    const database = yield* freshDatabasePath;
    const server = yield* startServe({
      database,
      env: { COOKOUT_BOARD_GUIDELINES: INLINE_GUIDELINES, COOKOUT_BOARD_GUIDELINES_FILE: emptyPath },
      redeemSetupLink: false,
    });
    const response = yield* guidelinesFromServe(server.url, setupLinkIn(server.lines));

    expect(response).toStrictEqual({ guidelines: null });
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, secretsLive])),
);

it.effect("cookout board start accepts guidelines at the exact 32 KiB limit", () =>
  Effect.gen(function* exactLimitAccepted() {
    const exactText = Str.repeat(MAX_BYTES)("a");
    const database = yield* freshDatabasePath;
    const server = yield* startServe({
      database,
      env: { COOKOUT_BOARD_GUIDELINES: exactText },
      redeemSetupLink: false,
    });
    const response = yield* guidelinesFromServe(server.url, setupLinkIn(server.lines));

    expect(response).toStrictEqual({ guidelines: exactText });
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, secretsLive])),
);

it.effect("cookout board start refuses when COOKOUT_BOARD_GUIDELINES_FILE is missing or unreadable", () =>
  Effect.gen(function* refusesMissingFile() {
    const database = yield* freshDatabasePath;
    const missing = "/tmp/cookout-nonexistent-guidelines-file-does-not-exist.md";
    const refused = yield* runServe({ database, env: { COOKOUT_BOARD_GUIDELINES_FILE: missing } });

    expect(refused).toMatchObject({ exitCode: EXIT_FAILURE, stdout: "" });
    expect(refused.stderrJson).toMatchObject({ error: { code: "board_guidelines_invalid" } });
    expect(refused.stderr).toContain("COOKOUT_BOARD_GUIDELINES_FILE");
    expect(refused.stderr).toContain(missing);
  }).pipe(Effect.provide([NodeServices.layer, secretsLive])),
);

it.effect("cookout board start refuses when COOKOUT_BOARD_GUIDELINES exceeds 32 KiB UTF-8 limit", () =>
  Effect.gen(function* refusesOversizedInline() {
    const database = yield* freshDatabasePath;
    const refused = yield* runServe({
      database,
      env: { COOKOUT_BOARD_GUIDELINES: Str.repeat(MULTI_BYTE_COUNT)(MULTI_BYTE_CHAR) },
    });

    expect(refused).toMatchObject({ exitCode: EXIT_FAILURE, stdout: "" });
    expect(refused.stderrJson).toMatchObject({ error: { code: "board_guidelines_invalid" } });
    expect(refused.stderr).toContain("COOKOUT_BOARD_GUIDELINES");
    expect(refused.stderr).toContain("32768");
  }).pipe(Effect.provide([NodeServices.layer, secretsLive])),
);

it.effect("cookout board start refuses when COOKOUT_BOARD_GUIDELINES_FILE exceeds 32 KiB UTF-8 limit", () =>
  Effect.gen(function* refusesOversizedFile() {
    const bigFile = yield* writeTempGuidelines("too-big.md", Str.repeat(OVER_LIMIT_BYTES)("x"));
    const database = yield* freshDatabasePath;
    const refused = yield* runServe({ database, env: { COOKOUT_BOARD_GUIDELINES_FILE: bigFile } });

    expect(refused).toMatchObject({ exitCode: EXIT_FAILURE, stdout: "" });
    expect(refused.stderrJson).toMatchObject({ error: { code: "board_guidelines_invalid" } });
    expect(refused.stderr).toContain("COOKOUT_BOARD_GUIDELINES_FILE");
    expect(refused.stderr).toContain("32768");
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, secretsLive])),
);

it.effect("cookout join prints guidelines without breaking stdout JSON, and cookout guidelines re-reads them", () =>
  Effect.gen(function* joinAndReadGuidelines() {
    const cookout = yield* TestCookout;
    const aide = yield* cookout.createIdentity("guide-aide");
    const stateDir = yield* freshStateFolder;
    const agentEnv = claudeEnv("s-guide-1", { COOKOUT_STATE_DIR: stateDir, COOKOUT_URL: cookout.url });
    const joined = yield* runCookout({
      args: ["join", "--as", "guide-aide", "--json"],
      env: { ...agentEnv, COOKOUT_TOKEN: aide.token },
    });
    const reread = yield* runCookout({ args: ["guidelines"], env: agentEnv });

    expect(joined).toMatchObject({
      exitCode: EXIT_SUCCESS,
      stderrJson: { guidelines: FILE_GUIDELINES },
      stdoutJson: { guidelines: FILE_GUIDELINES, identity: "guide-aide", source: "COOKOUT_TOKEN" },
    });
    expect(reread).toMatchObject({
      exitCode: EXIT_SUCCESS,
      stderr: "",
      stdoutJson: { guidelines: FILE_GUIDELINES },
    });
  }).pipe(Effect.provide([testCookout({ boardGuidelines: FILE_GUIDELINES }), commandLineServices])),
);

it.effect("cookout guidelines prints plain text in a terminal when configured", () =>
  Effect.gen(function* terminalReadGuidelines() {
    const cookout = yield* TestCookout;
    const terminalRead = yield* runCookout({
      args: ["guidelines"],
      env: { COOKOUT_TOKEN: cookout.adminSession, COOKOUT_URL: cookout.url },
      stdoutTerminal: true,
    });

    expect(terminalRead).toMatchObject({
      exitCode: EXIT_SUCCESS,
      stderr: "",
      stdout: FILE_GUIDELINES,
    });
  }).pipe(Effect.provide([testCookout({ boardGuidelines: FILE_GUIDELINES }), commandLineServices])),
);

it.effect("cookout join --print-env keeps stdout as export line and prints guidelines to stderr", () =>
  Effect.gen(function* printEnvGuidelines() {
    const cookout = yield* TestCookout;
    const aide = yield* cookout.createIdentity("env-aide");
    const env = { COOKOUT_TOKEN: aide.token, COOKOUT_URL: cookout.url };
    const piped = yield* runCookout({ args: ["join", "--as", "env-aide", "--print-env"], env });
    const terminal = yield* runCookout({
      args: ["join", "--as", "env-aide", "--force", "--print-env"],
      env,
      stderrTerminal: true,
      stdoutTerminal: true,
    });

    expect(piped).toMatchObject({ exitCode: EXIT_SUCCESS, stderrJson: { guidelines: FILE_GUIDELINES } });
    expect(piped.stdout).toMatch(EXPORT_LINE);
    expect(terminal).toMatchObject({ exitCode: EXIT_SUCCESS, stderr: `Board guidelines:\n${FILE_GUIDELINES}` });
    expect(terminal.stdout).toMatch(EXPORT_LINE);
  }).pipe(Effect.provide([testCookout({ boardGuidelines: FILE_GUIDELINES }), commandLineServices])),
);

it.effect("cookout join omits guidelines when none are configured", () =>
  Effect.gen(function* joinUnsetGuidelines() {
    const cookout = yield* TestCookout;
    const aide = yield* cookout.createIdentity("quiet-aide");
    const stateDir = yield* freshStateFolder;
    const agentEnv = claudeEnv("s-unset-1", { COOKOUT_STATE_DIR: stateDir, COOKOUT_URL: cookout.url });
    const joined = yield* runCookout({
      args: ["join", "--as", "quiet-aide"],
      env: { ...agentEnv, COOKOUT_TOKEN: aide.token },
    });

    expect(joined).toMatchObject({ exitCode: EXIT_SUCCESS, stderr: "" });
    expect(joined.stdoutJson).not.toHaveProperty("guidelines");
  }).pipe(Effect.provide([testCookout(), commandLineServices])),
);

it.effect("cookout guidelines reports null in JSON mode and fallback text in a terminal when unset", () =>
  Effect.gen(function* unsetGuidelinesCli() {
    const cookout = yield* TestCookout;
    const env = { COOKOUT_TOKEN: cookout.adminSession, COOKOUT_URL: cookout.url };
    const piped = yield* runCookout({ args: ["guidelines"], env });
    const terminal = yield* runCookout({ args: ["guidelines"], env, stdoutTerminal: true });

    expect(piped).toMatchObject({ exitCode: EXIT_SUCCESS, stderr: "", stdoutJson: { guidelines: null } });
    expect(terminal).toMatchObject({ exitCode: EXIT_SUCCESS, stderr: "", stdout: "No board guidelines configured." });
  }).pipe(Effect.provide([testCookout(), commandLineServices])),
);
