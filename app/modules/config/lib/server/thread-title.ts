import { Config } from "effect";

export const requireAgentThreadTitle = Config.Boolean("COOKOUT_REQUIRE_AGENT_THREAD_TITLE").pipe(
  Config.withDefault(false),
);
