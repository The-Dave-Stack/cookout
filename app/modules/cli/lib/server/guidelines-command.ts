import { Effect, Predicate } from "effect";
import { ErrorFormat, answer, printErrorLine, printStderrText } from "./output.ts";
import type { BoardGuidelinesResponse } from "../../../sdk/index.ts";
import { Command } from "effect/cli";

function guidelinesText({ guidelines }: BoardGuidelinesResponse): string {
  return guidelines ?? "No board guidelines configured.";
}

interface JoinedWithGuidelines<Fields extends object> {
  readonly answer: Fields;
  readonly guidelines: string | undefined;
}

function withJoinedGuidelines<Fields extends object>({
  answer: fields,
  guidelines,
}: JoinedWithGuidelines<Fields>): Fields & { readonly guidelines?: string } {
  if (Predicate.isString(guidelines)) {
    return { ...fields, guidelines };
  }
  return fields;
}

function printJoinGuidelines(guidelines: string | undefined): Effect.Effect<void> {
  if (!Predicate.isString(guidelines)) {
    return Effect.void;
  }
  return Effect.flatMap(ErrorFormat, (format) => {
    if (format === "text") {
      return printStderrText(`Board guidelines:\n${guidelines}`);
    }
    return printErrorLine({ guidelines });
  });
}

const guidelinesCommand = Command.make("guidelines", {}, () =>
  answer({ call: (client) => client.boardGuidelines(), text: guidelinesText }),
).pipe(
  Command.withDescription(
    "Read the board's guidelines as currently configured on the server, or null when none are set.",
  ),
);

export { guidelinesCommand, printJoinGuidelines, withJoinedGuidelines };
