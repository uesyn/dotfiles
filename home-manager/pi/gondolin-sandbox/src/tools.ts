import { constants } from "node:fs";
import path from "node:path";
import type {
  BashOperations,
  EditOperations,
  FindOperations,
  GrepToolDetails,
  GrepToolInput,
  LsOperations,
  ReadOperations,
  WriteOperations,
} from "@earendil-works/pi-coding-agent";
import {
  DEFAULT_MAX_BYTES,
  formatSize,
  truncateHead,
  truncateLine,
} from "@earendil-works/pi-coding-agent";
import type { SandboxClientApi } from "./client.ts";

function toPosix(value: string): string {
  return value.split(path.sep).join(path.posix.sep);
}

function detectImageMimeType(filePath: string): string | null {
  const ext = path.posix.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".gif") return "image/gif";
  if (ext === ".webp") return "image/webp";
  return null;
}

export function createRemoteReadOps(client: SandboxClientApi): ReadOperations {
  return {
    readFile: (filePath) => client.fsReadFile(filePath),
    access: (filePath) => client.fsAccess(filePath, constants.R_OK),
    detectImageMimeType: async (filePath) => detectImageMimeType(filePath),
  };
}

export function createRemoteWriteOps(client: SandboxClientApi): WriteOperations {
  return {
    writeFile: (filePath, content) => client.fsWriteFile(filePath, content),
    mkdir: (dirPath) => client.fsMkdir(dirPath, { recursive: true }),
  };
}

export function createRemoteEditOps(client: SandboxClientApi): EditOperations {
  return {
    readFile: (filePath) => client.fsReadFile(filePath),
    writeFile: (filePath, content) => client.fsWriteFile(filePath, content),
    access: (filePath) => client.fsAccess(filePath, constants.R_OK | constants.W_OK),
  };
}

export function createRemoteBashOps(client: SandboxClientApi): BashOperations {
  return {
    exec: (command, cwd, options) => client.exec(command, cwd, options),
  };
}

export function createRemoteLsOps(client: SandboxClientApi): LsOperations {
  return {
    exists: async (filePath) => {
      try {
        await client.fsAccess(filePath);
        return true;
      } catch {
        return false;
      }
    },
    stat: async (filePath) => {
      const stat = await client.fsStat(filePath);
      return { isDirectory: () => stat.isDirectory };
    },
    readdir: (dirPath) => client.fsListDir(dirPath),
  };
}

function matchesToolGlob(relativePath: string, pattern: string): boolean {
  const normalizedPattern = toPosix(pattern).replace(/^(?:\.\/)+/, "");
  if (normalizedPattern.includes("/")) return path.posix.matchesGlob(relativePath, normalizedPattern);
  return path.posix.matchesGlob(path.posix.basename(relativePath), normalizedPattern);
}

async function walkFiles(
  client: SandboxClientApi,
  root: string,
  visit: (filePath: string, relativePath: string) => Promise<boolean>,
  signal?: AbortSignal,
): Promise<boolean> {
  if (signal?.aborted) throw new Error("Operation aborted");
  const stat = await client.fsStat(root);
  if (!stat.isDirectory) return visit(root, path.posix.basename(root));
  const walkDirectory = async (dir: string, relativeDir: string): Promise<boolean> => {
    if (signal?.aborted) throw new Error("Operation aborted");
    const entries = await client.fsListDir(dir);
    for (const entry of entries) {
      if (entry === ".git" || entry === "node_modules") continue;
      const fullPath = path.posix.join(dir, entry);
      const relativePath = relativeDir ? path.posix.join(relativeDir, entry) : entry;
      let entryStat;
      try {
        entryStat = await client.fsStat(fullPath);
      } catch {
        continue;
      }
      if (entryStat.isDirectory) {
        if (!(await walkDirectory(fullPath, relativePath))) return false;
      } else if (!(await visit(fullPath, relativePath))) {
        return false;
      }
    }
    return true;
  };
  return walkDirectory(root, "");
}

export function createRemoteFindOps(client: SandboxClientApi): FindOperations {
  return {
    exists: async (filePath) => {
      try {
        await client.fsAccess(filePath);
        return true;
      } catch {
        return false;
      }
    },
    glob: async (pattern, cwd, options) => {
      const root = path.resolve(cwd);
      const results: string[] = [];
      await walkFiles(client, root, async (filePath, relativePath) => {
        if (results.length >= options.limit) return false;
        if (matchesToolGlob(relativePath, pattern)) results.push(filePath);
        return results.length < options.limit;
      });
      return results;
    },
  };
}

function createLineMatcher(pattern: string, literal: boolean | undefined, ignoreCase: boolean | undefined) {
  if (literal) {
    const needle = ignoreCase ? pattern.toLowerCase() : pattern;
    return (line: string) => (ignoreCase ? line.toLowerCase() : line).includes(needle);
  }
  const regex = new RegExp(pattern, ignoreCase ? "i" : undefined);
  return (line: string) => regex.test(line);
}

function appendGrepBlock(params: {
  outputLines: string[];
  lines: string[];
  relativePath: string;
  lineIndex: number;
  contextLines: number;
}): boolean {
  let linesTruncated = false;
  const start = params.contextLines > 0 ? Math.max(0, params.lineIndex - params.contextLines) : params.lineIndex;
  const end = params.contextLines > 0
    ? Math.min(params.lines.length - 1, params.lineIndex + params.contextLines)
    : params.lineIndex;
  for (let index = start; index <= end; index++) {
    const rawLine = params.lines[index] ?? "";
    const { text, wasTruncated } = truncateLine(rawLine.replace(/\r/g, ""));
    if (wasTruncated) linesTruncated = true;
    const separator = index === params.lineIndex ? ":" : "-";
    params.outputLines.push(`${params.relativePath}${separator}${index + 1}${separator} ${text}`);
  }
  return linesTruncated;
}

export async function executeRemoteGrep(
  client: SandboxClientApi,
  cwd: string,
  params: GrepToolInput,
  signal?: AbortSignal,
): Promise<{ content: Array<{ type: "text"; text: string }>; details: GrepToolDetails | undefined }> {
  const root = path.resolve(cwd, params.path ?? ".");
  const rootStat = await client.fsStat(root);
  const rootIsDirectory = rootStat.isDirectory;
  const matcher = createLineMatcher(params.pattern, params.literal, params.ignoreCase);
  const contextLines = params.context && params.context > 0 ? params.context : 0;
  const effectiveLimit = Math.max(1, params.limit ?? 100);
  const outputLines: string[] = [];
  const details: GrepToolDetails = {};
  let matchCount = 0;
  let matchLimitReached = false;
  let linesTruncated = false;

  await walkFiles(
    client,
    root,
    async (filePath, relativePath) => {
      if (matchCount >= effectiveLimit) return false;
      if (params.glob && !matchesToolGlob(relativePath, params.glob)) return true;
      let content: string;
      try {
        content = (await client.fsReadFile(filePath)).toString("utf8");
      } catch {
        return true;
      }
      const lines = content.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
      const displayPath = rootIsDirectory ? relativePath : path.posix.basename(filePath);
      for (let index = 0; index < lines.length; index++) {
        if (signal?.aborted) throw new Error("Operation aborted");
        if (!matcher(lines[index] ?? "")) continue;
        matchCount++;
        if (appendGrepBlock({ outputLines, lines, relativePath: displayPath, lineIndex: index, contextLines })) {
          linesTruncated = true;
        }
        if (matchCount >= effectiveLimit) {
          matchLimitReached = true;
          return false;
        }
      }
      return true;
    },
    signal,
  );

  if (matchCount === 0) return { content: [{ type: "text", text: "No matches found" }], details: undefined };

  const rawOutput = outputLines.join("\n");
  const truncation = truncateHead(rawOutput, { maxLines: Number.MAX_SAFE_INTEGER });
  const notices: string[] = [];
  let output = truncation.content;
  if (matchLimitReached) {
    details.matchLimitReached = effectiveLimit;
    notices.push(`${effectiveLimit} matches limit reached`);
  }
  if (linesTruncated) {
    details.linesTruncated = true;
    notices.push("long lines truncated");
  }
  if (truncation.truncated) {
    details.truncation = truncation;
    notices.push(`${formatSize(DEFAULT_MAX_BYTES)} limit reached`);
  }
  if (notices.length > 0) output += `\n\n[${notices.join(". ")}]`;
  return {
    content: [{ type: "text", text: output }],
    details: Object.keys(details).length > 0 ? details : undefined,
  };
}
