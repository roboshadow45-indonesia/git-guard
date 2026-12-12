import { Octokit } from "octokit";
import { type ChangedFile } from "@/lib/guard";

export function getRepo(owner?: string, repo?: string): { owner: string; repo: string } {
  const configured = process.env.GITHUB_REPO;
  const target = owner && repo ? `${owner}/${repo}` : configured;
  if (!target) {
    throw new Error("GITHUB_REPO is not configured (expected 'owner/repo')");
  }
  const [ownerPart, repoPart] = target.split("/");
  if (!ownerPart || !repoPart) {
    throw new Error("GITHUB_REPO must be in the format 'owner/repo'");
  }
  return { owner: ownerPart, repo: repoPart };
}

export function getOctokit(): Octokit {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("GITHUB_TOKEN is not configured");
  return new Octokit({ auth: token });
}

async function ensureBranchSha(
  octokit: Octokit,
  owner: string,
  repo: string,
  branch: string,
): Promise<string> {
  try {
    const { data } = await octokit.rest.git.getRef({
      owner,
      repo,
      ref: `heads/${branch}`,
    });
    return data.object.sha;
  } catch {
    // Branch does not exist yet. Try to branch from main or master.
    for (const defaultBranch of ["main", "master"]) {
      try {
        const { data } = await octokit.rest.git.getRef({
          owner,
          repo,
          ref: `heads/${defaultBranch}`,
        });
        await octokit.rest.git.createRef({
          owner,
          repo,
          ref: `refs/heads/${branch}`,
          sha: data.object.sha,
        });
        return data.object.sha;
      } catch {
        continue;
      }
    }
    throw new Error(
      `Branch "${branch}" does not exist and could not be created from main/master`,
    );
  }
}

/**
 * Push all changes in a single atomic commit using the Git Data API:
 * blobs → tree → commit → update ref.
 */
export async function pushChangesAtomically({
  octokit,
  owner,
  repo,
  branch,
  commitMessage,
  changes,
}: {
  octokit: Octokit;
  owner: string;
  repo: string;
  branch: string;
  commitMessage: string;
  changes: ChangedFile[];
}): Promise<{ commitSha: string; commitUrl: string; fileUrls: string[] }> {
  const parentSha = await ensureBranchSha(octokit, owner, repo, branch);

  // Get the current tree so we can carry over unchanged files.
  const { data: commitData } = await octokit.rest.git.getCommit({
    owner,
    repo,
    commit_sha: parentSha,
  });
  const baseTreeSha = commitData.tree.sha;

  // Build new tree entries. Deleted files are simply omitted.
  const treeEntries: Array<{
    path: string;
    mode: "100644";
    type: "blob";
    sha: string;
  }> = [];

  const fileUrls: string[] = [];

  for (const file of changes) {
    if (file.action === "delete") {
      // Omit from tree = deleted.
      continue;
    }

    const blobContent = Buffer.from(file.content ?? "", "utf8");
    const { data: blob } = await octokit.rest.git.createBlob({
      owner,
      repo,
      content: blobContent.toString("base64"),
      encoding: "base64",
    });

    treeEntries.push({
      path: file.path,
      mode: "100644",
      type: "blob",
      sha: blob.sha,
    });

    fileUrls.push(
      `https://github.com/${owner}/${repo}/blob/${branch}/${encodeURIComponent(file.path)}`,
    );
  }

  const { data: tree } = await octokit.rest.git.createTree({
    owner,
    repo,
    base_tree: baseTreeSha,
    tree: treeEntries,
  });

  const { data: newCommit } = await octokit.rest.git.createCommit({
    owner,
    repo,
    message: commitMessage,
    tree: tree.sha,
    parents: [parentSha],
  });

  await octokit.rest.git.updateRef({
    owner,
    repo,
    ref: `heads/${branch}`,
    sha: newCommit.sha,
    force: false,
  });

  return {
    commitSha: newCommit.sha,
    commitUrl: `https://github.com/${owner}/${repo}/commit/${newCommit.sha}`,
    fileUrls,
  };
}
