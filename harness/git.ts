import { dirname } from "node:path";
import type { GitRefs } from "../mirador/api.ts";

/** A ref a view may name, as Mirador checks it: no path (":"), space or control character, and no leading "-". */
const VIEWABLE_REF = /^[^\s:\\\x00-\x1f\x7f]+$/;

/** What the harness's git hears about the person: nobody's config, hooks or signing, and no walking up out of the workspace. */
function isolatedEnvironment(folder: string, extra: Record<string, string>): Record<string, string> {
  const inherited = Object.entries(process.env).filter(([name, value]) => value !== undefined && !name.startsWith("GIT_")) as [string, string][];
  return {
    ...Object.fromEntries(inherited),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CEILING_DIRECTORIES: dirname(folder),
    GIT_TERMINAL_PROMPT: "0",
    ...extra,
  };
}

export interface GitResult {
  stdout: Uint8Array;
  text: string;
  stderr: string;
  exitCode: number;
}

/** Runs git in the folder, isolated from the person's git setup. */
export function git(folder: string, args: string[], { input = "", env = {} }: { input?: string; env?: Record<string, string> } = {}): GitResult {
  const result = Bun.spawnSync(["git", "--no-optional-locks", "-C", folder, ...args], { env: isolatedEnvironment(folder, env), stdin: new TextEncoder().encode(input), stdout: "pipe", stderr: "pipe" });
  return { stdout: result.stdout, text: new TextDecoder().decode(result.stdout), stderr: new TextDecoder().decode(result.stderr).trim(), exitCode: result.exitCode };
}

/** Runs git and throws, with what git said, when it fails. */
export function gitOrThrow(folder: string, args: string[], options?: { input?: string; env?: Record<string, string> }): string {
  const result = git(folder, args, options);
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.text;
}

/** HEAD's commit and the tags, newest first, as Mirador's gitRefs answers; null outside a repository. */
export function gitRefsOf(folder: string): GitRefs | null {
  const inside = git(folder, ["rev-parse", "--is-inside-work-tree"]);
  if (inside.exitCode !== 0 || inside.text.trim() !== "true") return null;
  const head = git(folder, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  const format = "%(refname:short)%09%(*objectname)%09%(*objecttype)%09%(objectname)%09%(objecttype)%09%(creatordate:iso-strict)";
  const tags = gitOrThrow(folder, ["for-each-ref", "--sort=-creatordate", `--format=${format}`, "refs/tags"])
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      const [name = "", peeled = "", peeledType = "", object = "", objectType = "", date = ""] = line.split("\t");
      return (peeled ? peeledType : objectType) === "commit" ? [{ name, commit: peeled || object, date }] : [];
    });
  return { head: head.exitCode === 0 ? head.text.trim() || null : null, tags };
}

/** A view's request git refused, with Mirador's words for it. */
export class GitRefused extends Error {}

function refuseUnviewableRef(ref: string) {
  if (ref === "" || ref.startsWith("-") || !VIEWABLE_REF.test(ref)) throw new GitRefused(`${ref} isn't a git ref a view may name.`);
}

/** A file of the workspace as it is at a ref, as Mirador's readFileAt answers: its bytes, or null when it isn't there. */
export function fileAt(folder: string, ref: string, path: string): Uint8Array | null {
  refuseUnviewableRef(ref);
  if (path === "" || path.startsWith("/") || path.split("/").includes("..")) throw new GitRefused(`${path} is outside the workspace.`);
  const checked = gitOrThrow(folder, ["cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"], { input: `${ref}^{commit}\n${ref}^{commit}:./${path}\n` });
  const [commit = "", object = ""] = checked.split("\n");
  if (!/ commit \d+$/.test(commit)) throw new GitRefused(`${ref} isn't a commit of the workspace's repository.`);
  if (/ missing$/.test(object)) return null;
  if (object.split(" ")[1] !== "blob") throw new GitRefused(`${path} isn't a file at ${ref}.`);
  const content = git(folder, ["cat-file", "--filters", `${commit.split(" ")[0]}:./${path}`]);
  if (content.exitCode !== 0) throw new Error(content.stderr || `git couldn't read ${path} at ${ref}.`);
  return content.stdout;
}

/** The workspace's files that differ from a ref: changed, added, and untracked but not ignored. */
export function changedSince(folder: string, ref: string): string[] {
  refuseUnviewableRef(ref);
  const commit = git(folder, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]);
  if (commit.exitCode !== 0) throw new GitRefused(`${ref} isn't a commit of the workspace's repository.`);
  const diff = gitOrThrow(folder, ["diff", "--name-only", "-z", "--relative", "--no-ext-diff", "--diff-filter=d", "--end-of-options", commit.text.trim(), "--"]);
  const others = gitOrThrow(folder, ["ls-files", "--others", "--exclude-standard", "-z"]);
  return [...new Set([...diff.split("\0"), ...others.split("\0")])].filter((name) => name !== "" && !name.endsWith("/"));
}

/** Commits everything in the folder as the fixture's author, at a fixed time, so tags sort the same way on every run. */
export function commitAll(folder: string, message: string, at: string) {
  const env = { GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid", GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid", GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at };
  gitOrThrow(folder, ["add", "-A"]);
  gitOrThrow(folder, ["commit", "--quiet", "--no-verify", "-m", message], { env });
  return {
    tag: (name: string) => gitOrThrow(folder, ["tag", "-a", name, "-m", name], { env }),
  };
}

export const headOf = (folder: string) => gitOrThrow(folder, ["rev-parse", "HEAD"]).trim();
