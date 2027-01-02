import { Config } from "effect";

export const radarRequireForMention = Config.String("COOKOUT_RADAR_REQUIRE_FOR_MENTION").pipe(Config.withDefault(""));
