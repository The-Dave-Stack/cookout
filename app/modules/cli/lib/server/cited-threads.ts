import { Array as Arr, Effect, Option, Predicate, String as Str } from "effect";
import type { CookoutClient, InboxItem, MessageId } from "../../../sdk/index.ts";
import type { AgentSessionStateNeeds } from "./agent-session-state.ts";
import type { Duration } from "effect";
import { isMessageId } from "../../../messages/index.ts";
import { printWarning } from "./output.ts";
import { withClient } from "./adapters/sdk.ts";

const MAX_CITED_THREADS = 5;
const CITED_CHECK_TIMEOUT: Duration.Input = "2 seconds";
const NONE = 0;
const ONE = 1;
const RADIX = 10;

const URL_PATTERN = /https?:\/\/[^\s<>)\]]+/gu;
const TRAILING_PUNCTUATION = /[.,;:!?'")\]}]+$/u;
const BOARD_HASH_THREAD = /^#\/channels\/[a-z0-9-]{1,80}\/threads\/(?<id>\d+)(?:\/(?:messages\/\d+|alone))?(?:\?.*)?$/u;
const BOARD_HASH_INBOX = /^#\/inbox\/[a-z0-9-]{1,80}\/(?<id>\d+)(?:\/messages\/\d+)?(?:\?.*)?$/u;
const BOARD_PATH_THREAD = /^\/(?:channels\/[a-z0-9-]{1,80}\/threads|c\/[a-z0-9-]{1,80}\/t)\/(?<id>\d+)(?:\/.*)?$/u;
const SHORTLINK_THREAD = /(?<![\w#&/-])#[a-z0-9-]{1,80}\/(?<id>\d+)(?!\/?[\w-])/gu;
const BARE_CITATION = /(?<![\w/.-])#(?<id>\d+)(?!\w)/gu;

interface ClientCheck {
  readonly client: CookoutClient;
  readonly text: string;
  readonly url: string;
}

interface GroupMatch {
  readonly groups?: Readonly<Record<string, string | undefined>> | undefined;
}

function toMessageId(raw: string): Option.Option<MessageId> {
  const parsed = Number.parseInt(raw, RADIX);
  return Option.liftPredicate(parsed, isMessageId);
}

function idFromMatch(matched: GroupMatch | null): Option.Option<MessageId> {
  if (matched === null || !Predicate.isObject(matched.groups)) {
    return Option.none();
  }
  return toMessageId(String(matched.groups["id"]));
}

function idFromHash(hash: string): Option.Option<MessageId> {
  const fromChannel = idFromMatch(BOARD_HASH_THREAD.exec(hash));
  if (Option.isSome(fromChannel)) {
    return fromChannel;
  }
  return idFromMatch(BOARD_HASH_INBOX.exec(hash));
}

function threadIdFromBoardUrl(rawUrl: string, boardOrigin: string): Option.Option<MessageId> {
  const cleaned = Str.replace(TRAILING_PUNCTUATION, "")(rawUrl);
  if (!URL.canParse(cleaned)) {
    return Option.none();
  }
  const parsed = new URL(cleaned);
  if (parsed.origin !== boardOrigin) {
    return Option.none();
  }
  const fromHash = idFromHash(parsed.hash);
  if (Option.isSome(fromHash)) {
    return fromHash;
  }
  return idFromMatch(BOARD_PATH_THREAD.exec(parsed.pathname));
}

function boardUrlThreadIds(text: string, boardUrl: string): readonly MessageId[] {
  const boardOrigin = new URL(boardUrl).origin;
  const ids: MessageId[] = [];
  for (const [rawUrl] of Str.matchAll(URL_PATTERN)(text)) {
    const found = threadIdFromBoardUrl(rawUrl, boardOrigin);
    if (Option.isSome(found)) {
      ids.push(found.value);
    }
  }
  return ids;
}

function shortlinkThreadIds(text: string): readonly MessageId[] {
  const matches = Arr.fromIterable(Str.matchAll(SHORTLINK_THREAD)(text));
  return Arr.getSomes(Arr.map(matches, idFromMatch));
}

function bareCitationThreadIds(text: string): readonly MessageId[] {
  const matches = Arr.fromIterable(Str.matchAll(BARE_CITATION)(text));
  return Arr.getSomes(Arr.map(matches, idFromMatch));
}

function extractCitedThreadIds(text: string, boardUrl: string): readonly MessageId[] {
  const combined = [...boardUrlThreadIds(text, boardUrl), ...shortlinkThreadIds(text), ...bareCitationThreadIds(text)];
  return Arr.take(Arr.dedupe(combined), MAX_CITED_THREADS);
}

function resolvedThreadId(citedId: MessageId, items: readonly InboxItem[]): Option.Option<MessageId> {
  const found = Arr.findFirst(items, (item) => item.parent.id === citedId || item.message.id === citedId);
  return Option.map(found, (item) => item.parent.id);
}

function unreadCountForThread(threadId: MessageId, items: readonly InboxItem[]): number {
  const replies = Arr.filter(items, (item) => item.parent.id === threadId && item.message.id !== item.parent.id);
  if (replies.length > NONE) {
    return replies.length;
  }
  return Arr.filter(items, (item) => item.parent.id === threadId).length;
}

function replyNoun(count: number): string {
  if (count === ONE) {
    return "reply";
  }
  return "replies";
}

function warningText(threadId: MessageId, count: number): string {
  return `cited thread #${String(threadId)} has ${String(count)} unread (unacked) ${replyNoun(count)} — verify live before publishing`;
}

function unreadWarningsForCitedThreads(citedIds: readonly MessageId[], items: readonly InboxItem[]): readonly string[] {
  const threadIds = Arr.dedupe(Arr.getSomes(Arr.map(citedIds, (citedId) => resolvedThreadId(citedId, items))));
  return Arr.map(threadIds, (threadId) => warningText(threadId, unreadCountForThread(threadId, items)));
}

function fetchInbox(client: CookoutClient): Effect.Effect<Option.Option<readonly InboxItem[]>> {
  return Effect.tryPromise({
    catch: () => "inbox_check_failed" as const,
    try: () => client.inbox(),
  }).pipe(
    Effect.map((response) => response.items),
    Effect.timeoutOption(CITED_CHECK_TIMEOUT),
    Effect.orElseSucceed(() => Option.none()),
  );
}

function warnWithClient({ client, text, url }: ClientCheck): Effect.Effect<void> {
  const citedIds = extractCitedThreadIds(text, url);
  if (citedIds.length === NONE) {
    return Effect.void;
  }
  return Effect.gen(function* checkInbox() {
    const items = yield* fetchInbox(client);
    if (Option.isNone(items)) {
      return;
    }
    const warnings = unreadWarningsForCitedThreads(citedIds, items.value);
    yield* Effect.forEach(warnings, printWarning, { concurrency: 1, discard: true });
  });
}

function mayCiteThread(text: string): boolean {
  return Str.includes("#")(text) || Str.includes("://")(text);
}

function warnOnUnreadCitedThreads(text: string): Effect.Effect<void, never, AgentSessionStateNeeds> {
  if (!mayCiteThread(text)) {
    return Effect.void;
  }
  return Effect.ignore(withClient(({ client, connection }) => warnWithClient({ client, text, url: connection.url })));
}

export { warnOnUnreadCitedThreads };
