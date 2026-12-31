import { expect, it } from "@effect/vitest";
import { isForkVersion, isNewerVersion } from "../../../releases/index.ts";

interface VersionCase {
  readonly candidate: string;
  readonly current: string;
  readonly expected: boolean;
  readonly name: string;
}

interface ForkCase {
  readonly expected: boolean;
  readonly version: string;
}

const versionCases: readonly VersionCase[] = [
  {
    candidate: "0.30.0",
    current: "0.30.0-kraal.1",
    expected: false,
    name: "same upstream base is not newer than fork",
  },
  {
    candidate: "0.30.0-kraal.1",
    current: "0.30.0",
    expected: true,
    name: "fork build is newer than same upstream base",
  },
  {
    candidate: "0.30.0-kraal.10",
    current: "0.30.0-kraal.9",
    expected: true,
    name: "numeric fork revision 10 is newer than 9",
  },
  {
    candidate: "0.30.0-kraal.9",
    current: "0.30.0-kraal.10",
    expected: false,
    name: "numeric fork revision 9 is not newer than 10",
  },
  {
    candidate: "0.30.0-kraal.2",
    current: "0.30.0-kraal.1",
    expected: true,
    name: "numeric fork revision 2 is newer than 1",
  },
  {
    candidate: "0.30.0-kraal.1",
    current: "0.30.0-kraal.1",
    expected: false,
    name: "equal fork revisions are not newer",
  },
  {
    candidate: "0.31.0",
    current: "0.30.0-kraal.1",
    expected: true,
    name: "higher upstream base release is newer than fork build",
  },
  {
    candidate: "0.30.0-kraal.1",
    current: "0.31.0",
    expected: false,
    name: "lower base fork build is not newer than higher upstream release",
  },
  {
    candidate: "0.23.7",
    current: "0.23.7-next-20261215124400",
    expected: true,
    name: "upstream release is newer than its next prerelease",
  },
  {
    candidate: "0.23.7-next-20261215124400",
    current: "0.23.7",
    expected: false,
    name: "upstream next prerelease is not newer than its release",
  },
  {
    candidate: "0.30.0-kraal.1",
    current: "0.30.0-next-20261215124400",
    expected: true,
    name: "fork build is newer than next prerelease of same base",
  },
  {
    candidate: "0.30.0-next-20261215124400",
    current: "0.30.0-kraal.1",
    expected: false,
    name: "next prerelease is not newer than fork build of same base",
  },
];

const forkCases: readonly ForkCase[] = [
  { expected: true, version: "0.30.0-kraal.1" },
  { expected: true, version: "0.30.0-kraal.10" },
  { expected: true, version: "0.30.0-kraal.0-dryrun" },
  { expected: false, version: "0.30.0" },
  { expected: false, version: "0.30.0-next-20261215124400" },
  { expected: false, version: "not-a-version" },
];

it.each(versionCases)("isNewerVersion: $name", { timeout: 10_000 }, ({ candidate, current, expected }: VersionCase) => {
  expect.hasAssertions();
  expect(isNewerVersion({ candidate, current })).toBe(expected);
});

it.each(forkCases)("isForkVersion($version) is $expected", { timeout: 10_000 }, ({ expected, version }: ForkCase) => {
  expect.hasAssertions();
  expect(isForkVersion(version)).toBe(expected);
});
