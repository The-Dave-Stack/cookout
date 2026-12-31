import { isNewerVersion } from "../../../releases/index.ts";

export function isNewer({ current, newest }: { readonly current: string; readonly newest: string }): boolean {
  return isNewerVersion({ candidate: newest, current });
}
