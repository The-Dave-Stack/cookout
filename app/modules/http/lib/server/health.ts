import { Context, DateTime, Effect } from "effect";
import { BoardGuidelinesResponseSchema } from "./wire.ts";
import type { HealthResponse } from "../../index.ts";
import { HttpServerResponse } from "effect/http";
import type { Route } from "./router.ts";
import { Storage } from "../../../storage/server.ts";
import type { StorageUnavailable } from "../../../storage/server.ts";
import { boardGuidelinesPath } from "../../index.ts";
import { isoTimeOf } from "../../../time/server.ts";
import packageJson from "../../../../../package.json" with { type: "json" };

const RunningVersion = Context.Reference<string>("@ai-hero/cookout/releases/lib/server/registry/RunningVersion", {
  defaultValue: () => packageJson.version,
});

const BoardGuidelines = Context.Reference<string | null>("@ai-hero/cookout/http/lib/server/health/BoardGuidelines", {
  defaultValue: () => null,
});

const boardGuidelinesRoutes: readonly Route<never>[] = [
  {
    handle: () =>
      Effect.flatMap(BoardGuidelines, (guidelines) =>
        HttpServerResponse.schemaJson(BoardGuidelinesResponseSchema)({ guidelines }),
      ),
    method: "GET",
    path: boardGuidelinesPath,
  },
];

const healthAnswer: Effect.Effect<HealthResponse, StorageUnavailable, Storage> = Effect.gen(function* checkHealth() {
  const storage = yield* Storage;
  yield* storage.checkHealth();
  const now = yield* DateTime.now;
  const version = yield* RunningVersion;
  return { status: "ok", time: isoTimeOf(now), version };
});

export { BoardGuidelines, RunningVersion, boardGuidelinesRoutes, healthAnswer };
