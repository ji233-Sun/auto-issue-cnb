export interface CreatedIssue {
  url: string;
  number: string;
}

/**
 * 通过 CNB OpenAPI 创建 Issue。
 * POST https://api.cnb.cool/{repo}/-/issues，Bearer 访问令牌鉴权。
 */
export async function createIssue(
  token: string,
  repo: string,
  title: string,
  bodyMarkdown: string,
): Promise<CreatedIssue> {
  const res = await fetch(`https://api.cnb.cool/${repo}/-/issues`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ title, body: bodyMarkdown }),
  });
  if (!res.ok) {
    throw new Error(`CNB 创建 Issue 失败: HTTP ${res.status} ${await res.text()}`);
  }
  const data = (await res.json()) as { number?: string | number };
  const number = String(data.number ?? "");
  return { url: `https://cnb.cool/${repo}/-/issues/${number}`, number };
}
