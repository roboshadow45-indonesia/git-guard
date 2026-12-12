export const fileActions = ["create", "update", "delete"] as const;
export type FileAction = (typeof fileActions)[number];

export type ChangedFile = {
  path: string;
  content: string;
  action: FileAction;
};

export type GuardRules = {
  protectedPaths: string[];
  blockSecrets: boolean;
  requireApprovalOnMain: boolean;
};

export const guardDecisions = ["BLOCK", "NEEDS_APPROVAL", "ALLOW"] as const;
export type GuardDecision = (typeof guardDecisions)[number];

export type GuardResult = {
  decision: GuardDecision;
  reason: string;
};

const PROTECTED_BRANCHES = new Set(["main", "master"]);

const SECRET_PATTERNS: { label: string; pattern: RegExp }[] = [
  {
    label: "a private key",
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/,
  },
  {
    label: "a Stripe live secret key",
    pattern: /\bsk_live_[0-9A-Za-z]{8,}\b/,
  },
  {
    label: "a GitHub personal access token",
    pattern: /\bghp_[0-9A-Za-z]{20,}\b/,
  },
  {
    label: "an AWS access key ID",
    pattern: /\bAKIA[0-9A-Z]{16}\b/,
  },
];

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

function branchName(branch: string): string {
  const trimmed = branch.trim().replace(/\\/g, "/");
  const heads = trimmed.match(/^(?:refs\/)?heads\/(.+)$/);
  return (heads?.[1] ?? trimmed).toLowerCase();
}

function matchingProtectedPath(filePath: string, rules: string[]): string | null {
  const path = normalizePath(filePath);
  const segments = path.split("/");

  for (const raw of rules) {
    const rule = normalizePath(raw);
    if (!rule) continue;

    const asDirectory = rule.endsWith("/");
    const rulePath = asDirectory ? rule.slice(0, -1) : rule;
    const ruleSegments = rulePath.split("/");

    if (asDirectory || !rulePath.includes(".")) {
      if (path === rulePath || path.startsWith(`${rulePath}/`)) return raw;
      for (let index = 0; index <= segments.length - ruleSegments.length; index += 1) {
        const fits = ruleSegments.every((segment, offset) => segments[index + offset] === segment);
        const hasFileBeneath = index + ruleSegments.length < segments.length;
        if (fits && hasFileBeneath) return raw;
      }
      continue;
    }

    if (path === rulePath || path.endsWith(`/${rulePath}`)) return raw;

    const ruleBase = ruleSegments[ruleSegments.length - 1] ?? rulePath;
    const fileBase = segments[segments.length - 1] ?? path;
    if (ruleBase === ".env" && (fileBase === ".env" || fileBase.startsWith(".env."))) {
      return raw;
    }
  }

  return null;
}

function findSecret(content: string): string | null {
  for (const secret of SECRET_PATTERNS) {
    if (secret.pattern.test(content)) return secret.label;
  }
  return null;
}

export function inspectChanges(
  branch: string,
  files: ChangedFile[],
  rules: GuardRules,
): GuardResult {
  if (rules.blockSecrets) {
    for (const file of files) {
      if (!file.content) continue;
      const secret = findSecret(file.content);
      if (secret) {
        return {
          decision: "BLOCK",
          reason: `Blocked ${file.path}: found ${secret}.`,
        };
      }
    }
  }

  for (const file of files) {
    const protectedPath = matchingProtectedPath(file.path, rules.protectedPaths);
    if (protectedPath) {
      return {
        decision: "NEEDS_APPROVAL",
        reason: `${file.path} is inside protected path "${protectedPath}".`,
      };
    }
  }

  const target = branchName(branch);
  if (rules.requireApprovalOnMain && PROTECTED_BRANCHES.has(target)) {
    return {
      decision: "NEEDS_APPROVAL",
      reason: `Push to ${target} requires approval.`,
    };
  }

  return {
    decision: "ALLOW",
    reason: "Change is allowed.",
  };
}
