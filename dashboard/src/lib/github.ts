const DEFAULT_GITHUB_REPO = "sathwik227/auction-dashboard";

export async function triggerGitHubRefresh(): Promise<{
  ok: boolean;
  status?: number;
  message: string;
}> {
  const githubToken = process.env.GITHUB_TOKEN?.trim();
  if (!githubToken) {
    return {
      ok: false,
      status: 500,
      message:
        "⚠️ Live /refresh is not enabled yet. Add GITHUB_TOKEN (fine-grained PAT with Actions: Read & Write) in Vercel Environment Variables.",
    };
  }

  const repo = process.env.GITHUB_REPO?.trim() || DEFAULT_GITHUB_REPO;
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/scraper.yml/dispatches`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${githubToken}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ref: "main",
          inputs: { full_scrape: "false" },
        }),
      },
    );
    if (res.status === 204 || res.ok) {
      return {
        ok: true,
        status: 204,
        message:
          "🔄 Live FindAuction scrape started! New listings (or a no-new-listings update) will be posted here in ~30–60 seconds.",
      };
    }
    const errText = await res.text();
    console.error(`GitHub dispatch failed (${res.status}): ${errText}`);
    return {
      ok: false,
      status: res.status,
      message: `⚠️ Could not trigger GitHub Actions (${res.status}). Check GITHUB_TOKEN permissions.`,
    };
  } catch (err) {
    console.error("GitHub dispatch error:", err);
    return {
      ok: false,
      status: 502,
      message: "⚠️ Network error while triggering GitHub Actions.",
    };
  }
}
