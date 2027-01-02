import type { Changes, DraftSnapshot, KeptText } from "./snapshot.ts";
import { EMPTY, dismissed } from "./snapshot.ts";
import type { PendingAttachments } from "./pending-attachments.ts";
import { createPendingAttachments } from "./pending-attachments.ts";
import { sameSnapshot } from "../../board/index.ts";

interface Clearable {
  readonly clear: () => void;
}

function withAttachments<Draft extends Clearable>(draft: Draft): Draft & { readonly attachments: PendingAttachments } {
  const attachments = createPendingAttachments();
  return {
    ...draft,
    attachments,
    clear: () => {
      attachments.clear();
      draft.clear();
    },
  };
}

interface Kept<Store> {
  readonly stores: Map<string, Store>;
  readonly key: string;
  readonly make: () => Store;
}

function storeIn<Store>({ key, make, stores }: Kept<Store>): Store {
  const store = stores.get(key) ?? make();
  stores.set(key, store);
  return store;
}

interface Choosing {
  readonly change: (update: (snapshot: DraftSnapshot) => DraftSnapshot) => void;
  readonly changes: Changes;
}

interface Choices {
  readonly choose: (name: string) => void;
  readonly chooseChannel: (name: string) => void;
  readonly chooseShortcode: (symbol: string) => void;
  readonly chooseHighlighted: () => void;
  readonly dismiss: () => void;
  readonly highlight: (direction: "down" | "up") => void;
}

function choicesOf({ change, changes }: Choosing): Choices {
  return {
    choose: (name) => {
      change((snapshot) => changes.mentioned(snapshot, name));
    },
    chooseChannel: (name) => {
      change((snapshot) => changes.channelled(snapshot, name));
    },
    chooseHighlighted: () => {
      change((snapshot) => changes.chosen(snapshot));
    },
    chooseShortcode: (symbol) => {
      change((snapshot) => changes.shortcoded(snapshot, symbol));
    },
    dismiss: () => {
      change(changes.dismissed);
    },
    highlight: (direction) => {
      change((snapshot) => changes.highlightMoved(snapshot, direction));
    },
  };
}

interface DraftChanges {
  readonly current: () => DraftSnapshot;
  readonly change: (update: (snapshot: DraftSnapshot) => DraftSnapshot) => void;
}

interface Keeping {
  readonly kept: KeptText;
  readonly notify: () => void;
}

function restored(text: string): DraftSnapshot {
  return dismissed({ ...EMPTY, caret: text.length, text });
}

function draftChanges({ kept, notify }: Keeping): DraftChanges {
  let current: DraftSnapshot = restored(kept.text());
  return {
    change: (update) => {
      const next = update(current);
      if (next.text !== current.text) {
        kept.keep(next.text);
      }
      if (!sameSnapshot({ after: next, before: current })) {
        current = next;
        notify();
      }
    },
    current: () => current,
  };
}

export { type Choices, choicesOf, draftChanges, storeIn, withAttachments };
export type { PendingAttachments } from "./pending-attachments.ts";
