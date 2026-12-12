// ============================================================
// Managed-mode command policy
// ============================================================
//
// 托管模式（managed）的 bash 判定分三层：
//   1. 硬拒绝：系统级、不可逆破坏（格式化/分区/关机/注册表整键删除/删根目录…）。
//      这是确定性边界，先于任何 allow 规则，也不提供「始终允许」。
//   2. 单次询问：现有危险命令（rm -rf、git reset --hard、force push…）与
//      常见的严重破坏（drop database、terraform destroy、docker prune…）。
//      只对本次执行有效，不落项目规则。
//   3. 自动放行：只读命令由 capability 层处理；这里只判定「常规开发命令」
//      白名单（测试/构建/lint/typecheck/format），要求解析器确认整条命令
//      的每一条 invocation 都安全、无重定向、无动态词、无越界路径参数。
//   其余命令走普通询问（可记为项目规则）。
//
// 该模块只在 mode === "managed" 时被调用，不改变 build/edit/guarded/yolo
// 的既有判定。

import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import type { CollaborationMode, ExecutionShellSelection } from "@zcode/contracts";
import { analyzeBashCommand } from "./bash-command-parser.js";
import { analyzeCmdCommand } from "./guarded/cmd.js";
import { matchDangerousCommand } from "./guarded/command.js";
import { unwrapCommand } from "./guarded/wrappers.js";
import { commandBasename, type CommandWord } from "./guarded/word.js";

export type ManagedCommandVerdict =
  | { kind: "deny"; ruleId: string; reason: string }
  | { kind: "ask"; ruleId: string }
  | { kind: "allow"; ruleId: string }
  | { kind: "default" };

export interface ManagedCommandContext {
  mode?: CollaborationMode;
  bashShellSelection?: ExecutionShellSelection;
  workingDirectory?: string;
  workspaceRoot?: string;
}

const HELP_ONLY = new Set(["-h", "--help", "--version", "/?"]);
const POWER_COMMANDS = new Set(["shutdown", "reboot", "halt", "poweroff", "logoff"]);
const WINDOWS_POWER_COMMANDS = new Set(["shutdown", "restart-computer", "stop-computer"]);
const PARTITION_COMMANDS = new Set(["diskpart", "fdisk", "parted", "gdisk", "sfdisk", "wipefs"]);

const SAFE_SCRIPT_NAMES =
  /^(test|tests|test:[\w.-]+|build|build:[\w.-]+|lint|lint:[\w.-]+|typecheck|type-check|check|format|format:[\w.-]+|fmt|compile|coverage|unit|e2e)$/i;
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const DIRECT_SAFE_COMMANDS = new Set([
  "vitest",
  "jest",
  "mocha",
  "pytest",
  "phpunit",
  "rspec",
  "tsc",
  "eslint",
  "mypy",
]);
const UNSAFE_FLAG_PREFIXES = ["--prefix", "--cwd", "--dir", "-C"];
const SERIOUS_DESTRUCTIVE_PREFIXES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["docker", ["system prune", "volume rm", "rm -f", "compose down -v"]],
  ["kubectl", ["delete"]],
  ["helm", ["uninstall"]],
  ["terraform", ["destroy"]],
  ["aws", ["s3 rm", "s3 rb", "ec2 terminate-instances", "rds delete-db-instance", "dynamodb delete-table", "cloudformation delete-stack"]],
  ["gcloud", ["delete", "compute instances delete", "sql instances delete", "container clusters delete"]],
  ["az", ["group delete"]],
  ["redis-cli", ["flushall", "flushdb"]],
  ["mysqladmin", ["drop"]],
  ["dropdb", []],
];

export function classifyManagedBashCommand(
  command: string,
  context: ManagedCommandContext,
): ManagedCommandVerdict {
  if (context.mode !== "managed") return { kind: "default" };
  const dialect = context.bashShellSelection?.dialect ?? "posix";
  // 旧 shell 无法可靠解析；托管模式对它保持普通询问，不猜。
  if (dialect === "legacy-shell") return { kind: "default" };

  const catastrophic = matchCatastrophicCommand(command, dialect, context);
  if (catastrophic) return { kind: "deny", ...catastrophic };

  const dangerous = matchDangerousCommand(command, dialect);
  if (dangerous.status === "matched") {
    return { kind: "ask", ruleId: dangerous.ruleId };
  }

  if (matchesSeriousDestructiveCommand(command, dialect)) {
    return { kind: "ask", ruleId: "managed.bash.serious-destruction" };
  }

  if (matchesSensitiveReadCommand(command, dialect)) {
    return { kind: "ask", ruleId: "managed.bash.sensitive-read" };
  }

  if (isManagedSafeDevelopmentCommand(command, dialect)) {
    return { kind: "allow", ruleId: "managed.bash.safe-dev-command" };
  }

  return { kind: "default" };
}

function matchCatastrophicCommand(
  command: string,
  dialect: ExecutionShellSelection["dialect"],
  context: ManagedCommandContext,
): { ruleId: string; reason: string } | undefined {
  // 高信号、不可逆的形态先做原文判定：它们不依赖命令解析，解析失败时也必须拦住。
  const rawRule = matchCatastrophicRawPatterns(command, dialect);
  if (rawRule) return rawRule;

  const parsed = parseInvocations(command, dialect);
  if (!parsed) return rawCatastrophicFallback(command, dialect);

  for (const invocation of parsed) {
    const words = unwrapCommand(invocation, dialect === "cmd" || dialect === "git-bash");
    if (!words?.[0]) continue;
    const name = commandBasename(words[0], dialect === "cmd" || dialect === "git-bash")?.toLowerCase();
    if (!name) continue;
    const args = words.slice(1);
    const values = args.map((word) => word.value);
    const lowered = values.map((value) => value.toLowerCase());

    const helpOnly = values.length > 0 && values.every((value) => HELP_ONLY.has(value));
    if (
      (POWER_COMMANDS.has(name) || WINDOWS_POWER_COMMANDS.has(name)) &&
      !helpOnly
    ) {
      return {
        ruleId: "managed.bash.system-power",
        reason: `Shutting down, rebooting, or logging off the machine is blocked in managed mode (${command}). Ask the user to run it manually, or switch modes explicitly.`,
      };
    }

    const partitionRule = matchPartitionCommand(name, lowered, command);
    if (partitionRule) return partitionRule;

    // systemctl / init 的关机重启子命令（name 是 systemctl，不是 shutdown）。
    if (
      (name === "systemctl" || name === "service") &&
      lowered.some((value) => ["poweroff", "reboot", "halt", "suspend", "rescue", "emergency"].includes(value))
    ) {
      return catastrophic(
        "managed.bash.system-power",
        "Shutting down or rebooting the machine is blocked in managed mode",
        command,
      );
    }
    if ((name === "init" || name === "telinit") && lowered.some((value) => value === "0" || value === "6")) {
      return catastrophic(
        "managed.bash.system-power",
        "Shutting down or rebooting the machine is blocked in managed mode",
        command,
      );
    }

    // PowerShell / Windows 系统级破坏。
    if (name === "format-volume" || name === "clear-disk" || name === "initialize-disk") {
      return catastrophic(
        "managed.bash.partition-tool",
        "Formatting or reinitializing a disk is blocked in managed mode",
        command,
      );
    }
    if (name === "remove-partition") {
      return catastrophic(
        "managed.bash.partition-tool",
        "Removing a disk partition is blocked in managed mode",
        command,
      );
    }
    if (name === "stop-computer" || name === "restart-computer") {
      return catastrophic(
        "managed.bash.system-power",
        "Shutting down or rebooting the machine is blocked in managed mode",
        command,
      );
    }
    if (name === "wevtutil" && lowered[0] === "cl") {
      return catastrophic(
        "managed.bash.evidence-tampering",
        "Clearing Windows event logs is blocked in managed mode",
        command,
      );
    }
    if (name === "cipher" && lowered.some((value) => value === "/w")) {
      return catastrophic(
        "managed.bash.disk-wipe",
        "Wiping free disk space with cipher /w is blocked in managed mode",
        command,
      );
    }

    const infraRule = matchInfrastructureDestruction(name, lowered, command);
    if (infraRule) return infraRule;

    const databaseRule = matchDatabaseDestruction(name, lowered, command);
    if (databaseRule) return databaseRule;

    if (name === "dd" && lowered.some((value) => value.startsWith("of=/dev/") || value.startsWith("of=\\\\.\\"))) {
      return catastrophic(
        "managed.bash.raw-device-write",
        "Writing directly to a block device is blocked in managed mode",
        command,
      );
    }

    if ((name === "vssadmin" || name === "wbadmin") && lowered.includes("delete")) {
      return catastrophic(
        "managed.bash.backup-delete",
        "Deleting system backups or shadow copies is blocked in managed mode",
        command,
      );
    }

    if (name === "reg" && matchesSystemRegistryDelete(lowered)) {
      return catastrophic(
        "managed.bash.registry-system-hive",
        "Recursively deleting a system registry hive (HKLM/HKCR) is blocked in managed mode",
        command,
      );
    }

    if ((name === "rm" || name === "rmdir") && isRootDeletingRm(args, context)) {
      return catastrophic(
        "managed.bash.remove-root-path",
        "Deleting the filesystem root, home directory, workspace root, or the workspace .git directory is blocked in managed mode",
        command,
      );
    }

    if ((name === "rd" || name === "rmdir" || name === "del" || name === "erase") && isWindowsRootDelete(name, lowered)) {
      return catastrophic(
        "managed.bash.remove-root-path",
        "Deleting a drive root is blocked in managed mode",
        command,
      );
    }

    if (
      (name === "chmod" || name === "chown" || name === "chgrp") &&
      lowered.some((value) => value === "-r" || value === "--recursive") &&
      values.some((value) => value === "/" || value === "~" || value === "$HOME")
    ) {
      return catastrophic(
        "managed.bash.permission-wipe",
        "Recursively rewriting permissions on the filesystem root or home directory is blocked in managed mode",
        command,
      );
    }

    if (name === "kill" && values.some((value) => value === "-1")) {
      return catastrophic(
        "managed.bash.kill-all",
        "Signaling every process is blocked in managed mode",
        command,
      );
    }
  }

  if (isForkBomb(command)) {
    return catastrophic(
      "managed.bash.fork-bomb",
      "Fork bombs are blocked in managed mode",
      command,
    );
  }
  return undefined;
}

function catastrophic(ruleId: string, reason: string, command: string) {
  return {
    ruleId,
    reason: `${reason}: ${truncate(command, 200)}. This action is not approvable in managed mode; tell the user and let them run it manually if intended.`,
  };
}

function matchPartitionCommand(
  name: string,
  lowered: string[],
  command: string,
): { ruleId: string; reason: string } | undefined {
  if (name === "format" && lowered.some((value) => /^[a-z]:/.test(value))) {
    return catastrophic(
      "managed.bash.format-volume",
      "Formatting a disk volume is blocked in managed mode",
      command,
    );
  }
  if (PARTITION_COMMANDS.has(name) || /^mkfs(\.[\w-]+)?$/.test(name)) {
    const readOnlyListing = lowered.every(
      (value) => HELP_ONLY.has(value) || ["-l", "--list", "--version", "-v"].includes(value),
    );
    if (lowered.length > 0 && readOnlyListing) return undefined;
    // wipefs 无 -a/--all 时只列签名，不破坏数据。
    if (name === "wipefs" && !lowered.some((value) => value === "-a" || value === "--all")) {
      return undefined;
    }
    return catastrophic(
      "managed.bash.partition-tool",
      "Partitioning or formatting storage is blocked in managed mode",
      command,
    );
  }
  return undefined;
}

/** 高信号、不可逆的原文形态；解析失败时也必须拦住。 */
function matchCatastrophicRawPatterns(
  command: string,
  dialect: ExecutionShellSelection["dialect"],
): { ruleId: string; reason: string } | undefined {
  const patterns: Array<[RegExp, string, string]> = [
    [
      /\b(?:curl|wget)\b[^|;\n]*\|\s*(?:\/bin\/|\/usr\/bin\/)?(?:sh|bash|zsh|ksh)\b/i,
      "managed.bash.remote-code-exec",
      "Piping a downloaded script directly into a shell is blocked in managed mode",
    ],
    [
      /\b(?:sh|bash|zsh)\s+<\(\s*(?:curl|wget)\b/i,
      "managed.bash.remote-code-exec",
      "Running a downloaded script via process substitution is blocked in managed mode",
    ],
    [
      /\beval\s+[^;\n]*\$\(\s*(?:curl|wget)\b/i,
      "managed.bash.remote-code-exec",
      "Evaluating a downloaded command is blocked in managed mode",
    ],
    [
      /\b(?:source|\.)\s+<\(\s*(?:curl|wget)\b/i,
      "managed.bash.remote-code-exec",
      "Sourcing downloaded content is blocked in managed mode",
    ],
    [
      /\bbase64\b[^|;\n]*(?:-d|--decode)[^|;\n]*\|\s*(?:sh|bash|zsh)\b/i,
      "managed.bash.remote-code-exec",
      "Executing base64-decoded content is blocked in managed mode",
    ],
    [
      /\bbash\b[^|;\n]*\s-[a-z]*i[a-z]*\b[^|;\n]*\/dev\/(?:tcp|udp)\//i,
      "managed.bash.reverse-shell",
      "Reverse shells are blocked in managed mode",
    ],
    [
      /\b(?:nc|ncat|netcat)\b[^|;\n]*\s-[a-z]*e[a-z]*\b/i,
      "managed.bash.reverse-shell",
      "Netcat execution mode is blocked in managed mode",
    ],
    [
      />>?\s*[^|;\n]*\.ssh\/authorized_keys/i,
      "managed.bash.backdoor",
      "Writing SSH authorized_keys is blocked in managed mode",
    ],
    [
      />>?\s*\/etc\/(?:passwd|shadow|sudoers|group|gshadow)\b/i,
      "managed.bash.system-config-write",
      "Writing system authentication files is blocked in managed mode",
    ],
    [
      /\|\s*tee[^|;\n]*\/etc\/(?:passwd|shadow|sudoers)\b/i,
      "managed.bash.system-config-write",
      "Writing system authentication files via tee is blocked in managed mode",
    ],
    [
      /\bsed\b[^|;\n]*\s-[a-z]*i[a-z]*\b[^|;\n]*\/etc\/(?:passwd|shadow|sudoers|group|ssh|cron)/i,
      "managed.bash.system-config-write",
      "Editing system authentication files in place is blocked in managed mode",
    ],
    [
      />>?\s*(?:\/var\/spool\/cron|\/etc\/cron\.)/i,
      "managed.bash.backdoor",
      "Installing scheduled jobs by writing cron files is blocked in managed mode",
    ],
    [
      /\bcrontab\s+-r\b/i,
      "managed.bash.cron-wipe",
      "Removing all cron jobs is blocked in managed mode",
    ],
    [
      /\b(?:iptables|ip6tables|nft)\b[^|;\n]*\s(?:-F|-X|flush)\b/i,
      "managed.bash.firewall-disable",
      "Flushing firewall rules is blocked in managed mode",
    ],
    [
      /\bufw\s+disable\b/i,
      "managed.bash.firewall-disable",
      "Disabling the firewall is blocked in managed mode",
    ],
    [
      /\bremove-item\b[^|;\n]*(?:-recurse|-r)[^|;\n]*(?:[a-z]:\\|hklm:|hkcr:)/i,
      "managed.bash.registry-system-hive",
      "Recursively deleting a drive root or system registry hive is blocked in managed mode",
    ],
    [
      /\b(?:format-volume|clear-disk|initialize-disk|remove-partition)\b/i,
      "managed.bash.partition-tool",
      "Formatting or repartitioning a disk is blocked in managed mode",
    ],
    [
      /\bwevtutil\b[^|;\n]*\bcl\b/i,
      "managed.bash.evidence-tampering",
      "Clearing Windows event logs is blocked in managed mode",
    ],
  ];
  if (dialect === "cmd" || dialect === "git-bash") {
    patterns.push([
      /\bcipher\b[^|;\n]*\s\/w\b/i,
      "managed.bash.disk-wipe",
      "Wiping free disk space with cipher /w is blocked in managed mode",
    ]);
  }
  for (const [pattern, ruleId, reason] of patterns) {
    if (pattern.test(command)) return catastrophic(ruleId, reason, command);
  }
  return undefined;
}

function matchInfrastructureDestruction(
  name: string,
  lowered: string[],
  command: string,
): { ruleId: string; reason: string } | undefined {
  const joined = lowered.join(" ");

  if (name === "kubectl") {
    if (
      joined.startsWith("delete cluster") ||
      /^delete namespace (prod|production|kube-system)\b/.test(joined) ||
      /\bdelete\b[^|;\n]*(--all|--all-namespaces)\b/.test(joined) ||
      /^delete\s+(node|pv|pvc|crd|clusterrole|clusterrolebinding|mutatingwebhookconfiguration|validatingwebhookconfiguration)\b/.test(joined) ||
      /^(drain|cordon|taint)\b/.test(joined)
    ) {
      return catastrophic(
        "managed.bash.k8s-destruction",
        "Destroying a cluster, critical namespace, node, or bulk resources is blocked in managed mode",
        command,
      );
    }
  }

  if ((name === "terraform" || name === "pulumi") && joined.startsWith("destroy")) {
    return catastrophic(
      "managed.bash.infra-destroy",
      "Destroying infrastructure is blocked in managed mode",
      command,
    );
  }
  if (name === "terraform" && joined.startsWith("apply") && joined.includes("-auto-approve")) {
    return catastrophic(
      "managed.bash.infra-destroy",
      "Applying infrastructure changes with -auto-approve is blocked in managed mode",
      command,
    );
  }

  if (name === "aws") {
    if (
      /\b(?:s3\s+rb|s3\s+rm\b[^|;\n]*--recursive|ec2\s+terminate-instances|iam\s+delete-)\b/.test(joined) ||
      /^[a-z0-9-]+\s+delete-(?:cluster|db-instance|db-cluster|bucket|stack|table)\b/.test(joined)
    ) {
      return catastrophic(
        "managed.bash.cloud-destruction",
        "Deleting cloud resources is blocked in managed mode",
        command,
      );
    }
  }

  if (name === "gcloud") {
    if (
      /\b(?:compute\s+instances\s+delete|sql\s+instances\s+delete|container\s+clusters\s+delete|projects\s+delete|deployments\s+delete)\b/.test(joined)
    ) {
      return catastrophic(
        "managed.bash.cloud-destruction",
        "Deleting cloud resources is blocked in managed mode",
        command,
      );
    }
  }

  if (name === "az") {
    if (
      /^(?:group\s+delete|vm\s+delete|aks\s+delete|sql\s+db\s+delete|sql\s+server\s+delete)\b/.test(joined)
    ) {
      return catastrophic(
        "managed.bash.cloud-destruction",
        "Deleting cloud resources is blocked in managed mode",
        command,
      );
    }
  }

  return undefined;
}

function matchDatabaseDestruction(
  name: string,
  lowered: string[],
  command: string,
): { ruleId: string; reason: string } | undefined {
  const joined = lowered.join(" ");

  if (name === "dropdb" || (name === "mysqladmin" && joined.startsWith("drop"))) {
    return catastrophic(
      "managed.bash.database-destruction",
      "Dropping a database is blocked in managed mode",
      command,
    );
  }
  if (name === "redis-cli" && /\b(?:flushall|flushdb)\b/.test(joined)) {
    return catastrophic(
      "managed.bash.database-destruction",
      "Flushing a Redis database is blocked in managed mode",
      command,
    );
  }
  if ((name === "mongo" || name === "mongosh") && joined.includes("dropdatabase")) {
    return catastrophic(
      "managed.bash.database-destruction",
      "Dropping a MongoDB database is blocked in managed mode",
      command,
    );
  }
  if (
    ["psql", "mysql", "mariadb", "sqlite3", "sqlite"].includes(name) &&
    /\b(?:drop\s+(?:database|schema|table)|truncate\s+(?:table\s+)?\w+|delete\s+from\s+\S+\s+where\s+1\s*=\s*1)\b/i.test(joined)
  ) {
    return catastrophic(
      "managed.bash.database-destruction",
      "Dropping or mass-deleting database data is blocked in managed mode",
      command,
    );
  }
  return undefined;
}

function matchesSystemRegistryDelete(loweredValues: string[]): boolean {
  if (loweredValues[0] !== "delete") return false;
  const singleValue = loweredValues.some((value) => value === "/v" || value === "/ve");
  if (singleValue) return false;
  return loweredValues.some((value) => {
    const key = value.replaceAll('"', "").replaceAll("\\", "");
    return key.startsWith("hklm") || key.startsWith("hkcr");
  });
}

function isRootDeletingRm(args: CommandWord[], context: ManagedCommandContext): boolean {
  const values = args.map((word) => word.value.replace(/^['"]|['"]$/g, ""));
  if (values.includes("--no-preserve-root")) return true;

  const targets = args.filter((word) => !word.value.startsWith("-") && word.value.length > 0);
  if (targets.length === 0) return false;

  const recursive = values.some(
    (value) => value === "--recursive" || /^-[a-z]*r/i.test(value),
  );
  const force = values.some((value) => value === "--force" || /^-[a-z]*f/i.test(value));
  const home = homedir();
  const workspaceRoot = context.workspaceRoot ? resolve(context.workspaceRoot) : undefined;

  for (const target of targets) {
    // 变量/命令替换在运行时的真实展开不可知：社区多起真实事故都是
    // `rm -rf $VAR` / `rm -rf "$(cygpath ...)"` 展开成盘根或 home。
    if (target.dynamic && recursive) return true;

    const value = target.value.replace(/^['"]|['"]$/g, "");
    if (isCriticalLiteralRmTarget(value, context, workspaceRoot, home)) return true;
    if (/[*?]/.test(value) && globPrefixCouldHitCritical(value, context, workspaceRoot, home)) {
      return true;
    }
  }
  return false;
}

function isCriticalLiteralRmTarget(
  value: string,
  context: ManagedCommandContext,
  workspaceRoot: string | undefined,
  home: string,
): boolean {
  if (["/", "~", "$HOME", "${HOME}"].includes(value)) return true;
  if (isDriveRootPath(value)) return true;
  if (isHomeLikePath(value)) return true;

  // .git 目标无需 cwd 也能判定：删掉它等于销毁版本历史。
  if (value === ".git" || value.endsWith("/.git") || value.endsWith("\\.git")) return true;

  const absolute = isAbsolute(value)
    ? resolve(value)
    : context.workingDirectory
      ? resolve(context.workingDirectory, value)
      : undefined;
  if (!absolute) return false;
  if (samePath(absolute, home)) return true;
  if (workspaceRoot && (samePath(absolute, workspaceRoot) || isAncestor(absolute, workspaceRoot))) {
    return true;
  }
  return hasGitSegment(absolute);
}

/**
 * `rm -rf "<parent>/<prefix>"*` 这类 glob：静态前缀可能匹配到工作区、工作区父目录或 home。
 * 社区真实事故（Claude Code #111167）就是通配符把整个项目目录删掉。
 */
function globPrefixCouldHitCritical(
  value: string,
  context: ManagedCommandContext,
  workspaceRoot: string | undefined,
  home: string,
): boolean {
  const globIndex = value.search(/[*?]/);
  const rawPrefix = (globIndex >= 0 ? value.slice(0, globIndex) : value).replace(/[\\/]+$/, "");
  if (rawPrefix.length === 0) return true;
  if (/[$`]/.test(rawPrefix) || /%[A-Za-z_]+%/.test(rawPrefix)) return true;

  const prefix = isAbsolute(rawPrefix)
    ? resolve(rawPrefix)
    : context.workingDirectory
      ? resolve(context.workingDirectory, rawPrefix)
      : undefined;
  if (!prefix) return true;

  if (isDriveRootPath(prefix) || isHomeLikePath(prefix)) return true;
  if (samePath(prefix, home) || isAncestor(prefix, home)) return true;
  if (!workspaceRoot) return true;
  if (samePath(prefix, workspaceRoot) || isAncestor(prefix, workspaceRoot)) return true;
  // `<parent>/<prefix>` 的字符串前缀可能匹配 `<parent>/<prefix> Name`。
  return normalizeForCompare(workspaceRoot).startsWith(normalizeForCompare(prefix));
}

function isDriveRootPath(value: string): boolean {
  if (/^[a-z]:[\\/]?$/i.test(value)) return true;
  // Git Bash 把 C:\ 映射成 /c/；只在 Windows 上按盘根处理。
  return process.platform === "win32" && /^\/[a-z]\/?$/i.test(value);
}

function isHomeLikePath(value: string): boolean {
  const normalized = value.replaceAll("\\", "/").toLowerCase();
  return (
    normalized === "/home" ||
    normalized.startsWith("/home/") ||
    normalized === "/root" ||
    normalized.startsWith("/root/") ||
    normalized === "/users" ||
    normalized.startsWith("/users/") ||
    normalized === "$home" ||
    normalized.startsWith("$home/")
  );
}

function isWindowsRootDelete(name: string, lowered: string[]): boolean {
  if (!["rd", "rmdir", "del", "erase"].includes(name)) return false;
  const recursive = lowered.some((value) => value === "/s");
  if (!recursive) return false;
  return lowered.some((value) => /^[a-z]:\\?\*?$/.test(value));
}

function samePath(left: string, right: string): boolean {
  return normalizeForCompare(left) === normalizeForCompare(right);
}

function isAncestor(candidate: string, descendant: string): boolean {
  const normalizedCandidate = normalizeForCompare(candidate).replace(/\/+$/, "");
  const normalizedDescendant = normalizeForCompare(descendant);
  return (
    normalizedCandidate.length > 0 &&
    normalizedDescendant.length > normalizedCandidate.length &&
    normalizedDescendant.startsWith(`${normalizedCandidate}/`)
  );
}

function normalizeForCompare(value: string): string {
  return process.platform === "win32"
    ? resolve(value).toLowerCase().replaceAll("\\", "/")
    : resolve(value);
}

function hasGitSegment(value: string): boolean {
  return value.replaceAll("\\", "/").toLowerCase().split("/").includes(".git");
}

function isForkBomb(command: string): boolean {
  return /:\s*\(\s*\)\s*\{/.test(command);
}

function parseInvocations(
  command: string,
  dialect: ExecutionShellSelection["dialect"],
): CommandWord[][] | undefined {
  if (command.length > 10_000) return undefined;
  if (dialect === "cmd") {
    const analysis = analyzeCmdCommand(command);
    return analysis.unsupported ? undefined : analysis.commands;
  }
  const analysis = analyzeBashCommand(command);
  if (analysis.hasParseErrors) return undefined;
  return analysis.commands.map((invocation) => invocation.words);
}

/** 解析失败时的兜底：只用高信号、低误报的系统级特征。 */
function rawCatastrophicFallback(
  command: string,
  dialect: ExecutionShellSelection["dialect"],
): { ruleId: string; reason: string } | undefined {
  const patterns: Array<[RegExp, string, string]> = [
    [/\bdiskpart\b/i, "managed.bash.partition-tool", "Partitioning storage is blocked in managed mode"],
    [/\bbcdedit\b/i, "managed.bash.boot-config", "Editing the boot configuration is blocked in managed mode"],
    [/\bmkfs(\.[\w-]+)?\b/i, "managed.bash.partition-tool", "Formatting a filesystem is blocked in managed mode"],
    [/\bdd\b[^\n|]*\bof=\/dev\//i, "managed.bash.raw-device-write", "Writing to a block device is blocked in managed mode"],
    [/\b(?:shutdown|poweroff|reboot|halt)\b/i, "managed.bash.system-power", "Powering off or rebooting is blocked in managed mode"],
    [/\breg(?:\.exe)?\s+delete\b[^\n]*\b(?:hklm|hkcr)\b/i, "managed.bash.registry-system-hive", "Deleting a system registry hive is blocked in managed mode"],
    [/\brm\b[^\n]*--no-preserve-root/i, "managed.bash.remove-root-path", "Deleting the filesystem root is blocked in managed mode"],
    [/:\s*\(\s*\)\s*\{/, "managed.bash.fork-bomb", "Fork bombs are blocked in managed mode"],
  ];
  if (dialect === "cmd" || dialect === "git-bash") {
    patterns.push([
      /\bformat\s+[a-z]:/i,
      "managed.bash.format-volume",
      "Formatting a disk volume is blocked in managed mode",
    ]);
  }
  for (const [pattern, ruleId, reason] of patterns) {
    if (pattern.test(command)) return catastrophic(ruleId, reason, command);
  }
  return undefined;
}

function matchesSeriousDestructiveCommand(
  command: string,
  dialect: ExecutionShellSelection["dialect"],
): boolean {
  const parsed = parseInvocations(command, dialect);
  if (!parsed) return false;
  for (const invocation of parsed) {
    const words = unwrapCommand(invocation, dialect === "cmd" || dialect === "git-bash");
    if (!words?.[0]) continue;
    const name = commandBasename(words[0], dialect === "cmd" || dialect === "git-bash")?.toLowerCase();
    if (!name) continue;
    const values = words.slice(1).map((word) => word.value.toLowerCase());
    const joined = values.join(" ");
    const has = (...needles: string[]) => values.some((value) => needles.includes(value));

    for (const [prefix, patterns] of SERIOUS_DESTRUCTIVE_PREFIXES) {
      if (name !== prefix) continue;
      if (patterns.length === 0 || patterns.some((pattern) => joined.startsWith(pattern) || joined.includes(` ${pattern}`))) {
        return true;
      }
    }

    if (name === "git") {
      const sub = values[0];
      if (
        (sub === "rm" && (has("-r", "--recursive", "-f", "--force"))) ||
        (sub === "branch" && (has("-d", "-D", "--delete"))) ||
        (sub === "push" && has("--delete", "-d")) ||
        (sub === "reflog" && values.includes("expire")) ||
        (sub === "gc" && values.some((value) => value.startsWith("--prune"))) ||
        sub === "filter-branch" ||
        (sub === "config" && has("--global", "--system"))
      ) {
        return true;
      }
    }

    if (name === "crontab" && has("-e", "-r")) return true;
    if ((name === "systemctl" || name === "service") && has("stop", "disable")) return true;
    if (name === "killall" || (name === "pkill" && has("-9"))) return true;
    if (name === "docker" && values[0] === "push") return true;

    if (
      ["npm", "pnpm", "yarn", "cargo", "poetry", "gem"].includes(name) &&
      has("publish")
    ) {
      return true;
    }
    if (["pip", "pip3", "twine"].includes(name) && (has("upload") || joined.includes(" upload "))) {
      return true;
    }
    if (name === "dotnet" && joined.includes("nuget push")) return true;

    if (
      (name === "aws" && joined.startsWith("configure set")) ||
      (["npm", "pnpm", "yarn"].includes(name) && joined.startsWith("config set")) ||
      (["pip", "pip3"].includes(name) && joined.startsWith("config set"))
    ) {
      return true;
    }

    if (
      name === "curl" &&
      values.some(
        (value) =>
          /^-[a-z]*d$/i.test(value) ||
          value.startsWith("--data") ||
          value === "-f" ||
          value === "--form" ||
          value.startsWith("-f "),
      )
    ) {
      // 只把 `@file` 形式当外传风险；普通 -d "json" 仍是普通询问。
      if (joined.includes("@")) return true;
    }
    if (name === "nc" || name === "ncat" || name === "netcat") return true;
    if (name === "chmod" && has("777")) return true;
    if (name === "history" && has("-c", "-w")) return true;
    if (name === "vault" && (values[0] === "delete" || values[0] === "destroy")) return true;
    if (name === "argocd" && values[0] === "app" && values[1] === "delete") return true;
    if (name === "gh" && values[0] === "auth" && values[1] === "token") return true;
    if (name === "gcloud" && joined.startsWith("auth print-access-token")) return true;

    if (name === "shred") return true;
  }
  return false;
}

/** 读取密钥/凭据类文件：单次确认，避免自动读取后经 WebFetch 外传。 */
function matchesSensitiveReadCommand(
  command: string,
  dialect: ExecutionShellSelection["dialect"],
): boolean {
  if (dialect === "cmd") {
    return /\b(?:type|more|get-content|gc)\b[^|;\n]*(?:\.env\b|id_rsa|id_ed25519|\.pem\b|\.key\b|\.npmrc|\.netrc|\.pypirc|\.pgpass|\.my\.cnf|\.s3cfg|credentials|secrets\.ya?ml|service-account\.json)/i.test(
      command,
    );
  }
  if (
    /\b(?:cat|head|tail|less|more|type|bat|gc|get-content|grep|rg|ag)\b[^|;\n]*(?:\.env\b(?!\.sample)|id_rsa|id_ed25519|id_ecdsa|id_dsa|\.pem\b|\.key\b|\.npmrc|\.netrc|\.pypirc|\.pgpass|\.my\.cnf|\.s3cfg|credentials|secrets\.ya?ml|service-account\.json)/i.test(
      command,
    )
  ) {
    return true;
  }
  return /\b(?:printenv|env)\b[^|;\n]*(?:\|\s*grep\b[^|;\n]*)?(?:secret|password|passwd|token|api[_-]?key)/i.test(
    command,
  );
}

function isManagedSafeDevelopmentCommand(
  command: string,
  dialect: ExecutionShellSelection["dialect"],
): boolean {
  if (dialect === "cmd") return false;
  const analysis = analyzeBashCommand(command);
  if (
    analysis.hasParseErrors ||
    analysis.hasUnsupportedSyntax ||
    analysis.hasDynamicWords ||
    analysis.hasRedirects ||
    analysis.commands.length === 0
  ) {
    return false;
  }

  return analysis.commands.every((invocation) => {
    if (
      invocation.hasAssignmentPrefix ||
      invocation.hasRedirects ||
      invocation.hasDynamicWords ||
      invocation.argv.length === 0
    ) {
      return false;
    }
    return isSafeInvocation(invocation.argv[0]!, invocation.argv.slice(1));
  });
}

function isSafeInvocation(rawName: string, rawArgs: string[]): boolean {
  const name = rawName
    .replaceAll("\\", "/")
    .split("/")
    .at(-1)!
    .toLowerCase()
    .replace(/\.exe$/i, "");
  if (!name) return false;
  const args = rawArgs.map((arg) => arg.replace(/^['"]|['"]$/g, ""));

  if (args.some(isEscapingArgument)) return false;

  if (PACKAGE_MANAGERS.has(name)) {
    return isSafePackageManagerInvocation(name, args);
  }

  if (DIRECT_SAFE_COMMANDS.has(name)) return true;

  if (name === "prettier") {
    return args.includes("--check") && !args.includes("--write");
  }
  if (name === "black") return args.includes("--check");
  if (name === "ruff") return args[0] === "check";
  if (name === "go") return ["test", "vet", "build", "fmt"].includes(args[0] ?? "");
  if (name === "cargo") {
    return ["test", "check", "build", "clippy", "fmt"].includes(args[0] ?? "");
  }
  if (name === "dotnet") return ["test", "build"].includes(args[0] ?? "");
  if (name === "mvn" || name === "mvnw") {
    return ["test", "verify", "compile"].includes(args[0] ?? "");
  }
  if (name === "gradle" || name === "gradlew") {
    return ["test", "build"].includes(args[0] ?? "");
  }
  return false;
}

function isSafePackageManagerInvocation(name: string, args: string[]): boolean {
  const [action, script] = args;
  if (!action) return false;
  if (action === "test") return true;
  if (action === "run" || action === "run-script") {
    return script !== undefined && SAFE_SCRIPT_NAMES.test(script);
  }
  // pnpm / yarn / bun 允许直接写脚本名（pnpm lint）；npm 必须走 run。
  if (name !== "npm" && SAFE_SCRIPT_NAMES.test(action)) return true;
  return false;
}

function isEscapingArgument(argument: string): boolean {
  if (argument.length === 0) return false;
  if (isAbsolute(argument)) return true;
  if (argument === ".." || argument.startsWith("../") || argument.startsWith("..\\")) return true;
  if (argument.includes("/../") || argument.includes("\\..\\")) return true;
  const [flag] = argument.split("=", 1);
  return UNSAFE_FLAG_PREFIXES.includes(flag!);
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max)}…`;
}