import { Array as Arr, Effect, Option, Record as Rec, Schema, String as Str } from "effect";
import { Flag } from "effect/cli";
import { mentionPattern } from "../../../messages/index.ts";
import { radarRequireForMention } from "../../../config/server.ts";

interface RadarFlags {
  readonly fyi: boolean;
  readonly resolved: Option.Option<string>;
  readonly scheduled: Option.Option<string>;
  readonly waiting: Option.Option<string>;
}

type RadarPayload =
  | { readonly question: string; readonly status: "waiting" }
  | { readonly status: "scheduled"; readonly until: string }
  | { readonly note: string; readonly status: "resolved" }
  | { readonly status: "fyi" };

interface RadarUsageProblem {
  readonly code: "usage";
  readonly message: string;
}

type RadarApplied =
  | { readonly data: Option.Option<Schema.Json>; readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly problem: RadarUsageProblem };

type RadarSelection =
  | { readonly kind: "none" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly footer: string; readonly kind: "radar"; readonly payload: RadarPayload };

type MergedData = { readonly data: Schema.Json; readonly ok: true } | { readonly message: string; readonly ok: false };

interface ApplyRadarInput {
  readonly data: Option.Option<Schema.Json>;
  readonly flags: RadarFlags;
  readonly text: string;
}

const NONE = 0;
const ONE = 1;

const waitingFlag = Flag.String("waiting").pipe(
  Flag.optional,
  Flag.withDescription("Mark the post as waiting on an answer: writes data.radar and appends a visible footer."),
);

const scheduledFlag = Flag.String("scheduled").pipe(
  Flag.optional,
  Flag.withDescription(
    "Mark the post as scheduled until a time or event: writes data.radar and appends a visible footer.",
  ),
);

const resolvedFlag = Flag.String("resolved").pipe(
  Flag.optional,
  Flag.withDescription("Mark the post as resolved with a note: writes data.radar and appends a visible footer."),
);

const fyiFlag = Flag.Boolean("fyi").pipe(
  Flag.withDefault(false),
  Flag.withDescription("Mark the post as FYI: writes data.radar and appends a visible footer."),
);

function usage(message: string): RadarUsageProblem {
  return { code: "usage", message };
}

const isJsonRecord = Schema.is(Schema.Record(Schema.String, Schema.Json));

function jsonRecordOf(value: Schema.Json): Option.Option<Rec.ReadonlyRecord<string, Schema.Json>> {
  return Option.liftPredicate(value, isJsonRecord);
}

function activeFlagCount({ fyi, resolved, scheduled, waiting }: RadarFlags): number {
  const states = [Option.isSome(waiting), Option.isSome(scheduled), Option.isSome(resolved), fyi];
  return Arr.filter(states, (active) => active).length;
}

function waitingSelection(raw: string): RadarSelection {
  const question = Str.trim(raw);
  if (question === "") {
    return { kind: "error", message: "--waiting requires a non-empty question." };
  }
  return { footer: `⏳ Waiting: ${question}`, kind: "radar", payload: { question, status: "waiting" } };
}

function scheduledSelection(raw: string): RadarSelection {
  const until = Str.trim(raw);
  if (until === "") {
    return { kind: "error", message: "--scheduled requires a non-empty time or condition." };
  }
  return { footer: `📅 Scheduled: ${until}`, kind: "radar", payload: { status: "scheduled", until } };
}

function resolvedSelection(raw: string): RadarSelection {
  const note = Str.trim(raw);
  if (note === "") {
    return { kind: "error", message: "--resolved requires a non-empty note." };
  }
  return { footer: `✅ Resolved: ${note}`, kind: "radar", payload: { note, status: "resolved" } };
}

function singleRadarSelection({ resolved, scheduled, waiting }: RadarFlags): RadarSelection {
  if (Option.isSome(waiting)) {
    return waitingSelection(waiting.value);
  }
  if (Option.isSome(scheduled)) {
    return scheduledSelection(scheduled.value);
  }
  if (Option.isSome(resolved)) {
    return resolvedSelection(resolved.value);
  }
  return { footer: "ℹ️ FYI", kind: "radar", payload: { status: "fyi" } };
}

function selectRadar(flags: RadarFlags): RadarSelection {
  const count = activeFlagCount(flags);
  if (count === NONE) {
    return { kind: "none" };
  }
  if (count > ONE) {
    return { kind: "error", message: "Pass at most one radar flag: --waiting, --scheduled, --resolved, or --fyi." };
  }
  return singleRadarSelection(flags);
}

function mergeRadarData(data: Option.Option<Schema.Json>, payload: RadarPayload): MergedData {
  if (Option.isNone(data)) {
    return { data: { radar: payload }, ok: true };
  }
  const record = jsonRecordOf(data.value);
  if (Option.isNone(record)) {
    return { message: "--data must be a JSON object when combined with a radar flag.", ok: false };
  }
  if (Rec.has(record.value, "radar")) {
    return {
      message: "--data already has a radar field: pass either a radar flag or data.radar, not both.",
      ok: false,
    };
  }
  return { data: Rec.set(record.value, "radar", payload), ok: true };
}

function appendRadarFooter(text: string, footer: string): string {
  if (text === "") {
    return footer;
  }
  return `${text}\n\n${footer}`;
}

function hasRadarInData(data: Option.Option<Schema.Json>): boolean {
  return Option.exists(Option.flatMap(data, jsonRecordOf), (record) => Rec.has(record, "radar"));
}

function requiredMentionNames(setting: string): ReadonlySet<string> {
  const parts = Str.split(",")(setting);
  const cleaned = Arr.filter(
    Arr.map(parts, (part) => Str.toLowerCase(Str.trim(part))),
    Str.isNonEmpty,
  );
  return new Set(cleaned);
}

function missingRequiredMention(text: string, requiredMentions: string): Option.Option<string> {
  const required = requiredMentionNames(requiredMentions);
  if (required.size === NONE) {
    return Option.none();
  }
  for (const [found] of Str.matchAll(mentionPattern)(text)) {
    const name = Str.toLowerCase(found);
    if (required.has(name)) {
      return Option.some(name);
    }
  }
  return Option.none();
}

function withoutRadarFlag(input: ApplyRadarInput, requiredMentions: string): RadarApplied {
  if (hasRadarInData(input.data)) {
    return { data: input.data, ok: true, text: input.text };
  }
  return Option.match(missingRequiredMention(input.text, requiredMentions), {
    onNone: () => ({ data: input.data, ok: true, text: input.text }),
    onSome: (name) => ({
      ok: false,
      problem: usage(`Mentioning @${name} requires a radar flag (--waiting, --scheduled, --resolved, or --fyi).`),
    }),
  });
}

function applyRadarWith(input: ApplyRadarInput, requiredMentions: string): RadarApplied {
  const selected = selectRadar(input.flags);
  if (selected.kind === "none") {
    return withoutRadarFlag(input, requiredMentions);
  }
  if (selected.kind === "error") {
    return { ok: false, problem: usage(selected.message) };
  }
  const merged = mergeRadarData(input.data, selected.payload);
  if (!merged.ok) {
    return { ok: false, problem: usage(merged.message) };
  }
  return {
    data: Option.some(merged.data),
    ok: true,
    text: appendRadarFooter(input.text, selected.footer),
  };
}

function applyRadar(input: ApplyRadarInput): Effect.Effect<RadarApplied> {
  return Effect.map(Effect.orDie(radarRequireForMention), (requiredMentions) =>
    applyRadarWith(input, requiredMentions),
  );
}

export { type RadarFlags, applyRadar, fyiFlag, resolvedFlag, scheduledFlag, waitingFlag };
