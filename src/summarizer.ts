export interface IssueDraft {
  title: string;
  summary: string;
  keyDecisions: string[];
  bodyMarkdown: string;
}

const SYSTEM_PROMPT_TEMPLATE = `你是一个需求提炼助手。用户会给你一段 QQ 项目群聊天记录（含项目背景），群里讨论并敲定了一些要做的事情。请把讨论内容提炼成一个标准的「需求 Issue」：

1. title：需求标题，动宾结构、具体可执行，不超过 50 字（例："修复豌豆射手夜间攻速加成重复生效的问题"）。
2. summary：一段话讲清楚这个需求要做什么、为什么做。
3. key_decisions：讨论中达成的关键决策，每条一句话；没有明确决策则为空数组。
4. body_markdown：Issue 正文，按以下小节组织：
   - 「## 需求背景」：为什么有这个需求——讨论中发现的问题或机会。
   - 「## 需求描述」：要做什么，写清预期行为和具体改动点，多条用列表。
   - 「## 关键决策」：讨论中确定的方案选择，用列表；没有则写"暂无"。
   - 「## 验收标准」：可检验的完成条件，用 "- [ ]" 复选框列表。
   - 「## 备注」：其他补充（负责人、时间约定等）；没有则写"暂无"。

写作要求：
- 用需求的口吻陈述结论和事实，不要写成会议纪要：不出现"某某说""大家讨论后认为"这类表述。
- 只提炼与需求相关的内容，闲聊、寒暄一律不进正文。
- 图片消息以 [图片] 占位符出现，忽略其内容，不要臆测图片里有什么。
- 涉及负责人时，用其昵称（或 openid 前 6 位）指代。
- 只输出 JSON，格式：{"title": "...", "summary": "...", "key_decisions": ["..."], "body_markdown": "..."}
{FOCUS}
项目背景：
{BACKGROUND}`;

const FOCUS_TEMPLATE = `- 本次总结有指定主题：「{TOPIC}」。只提炼与该主题相关的讨论内容，无关话题一律忽略；标题、摘要、需求描述、关键决策都围绕该主题展开。`;

const ISSUE_PROMPT_TEMPLATE = `你是一个需求提炼助手。用户会给你一段零散的需求描述（含项目背景），可能很口语化、不完整。请把它整理成一个标准的「需求 Issue」：

1. title：需求标题，动宾结构、具体可执行，不超过 50 字（例："修复豌豆射手夜间攻速加成重复生效的问题"）。
2. summary：一段话讲清楚这个需求要做什么、为什么做。
3. key_decisions：描述中已明确的方案决策，每条一句话；没有明确决策则为空数组。
4. body_markdown：Issue 正文，按以下小节组织：
   - 「## 需求背景」：为什么有这个需求——描述中体现的问题或机会；描述未说明时结合项目背景合理推断，但不得编造。
   - 「## 需求描述」：要做什么，写清预期行为和具体改动点，多条用列表。
   - 「## 关键决策」：描述中已确定的方案选择，用列表；没有则写"暂无"。
   - 「## 验收标准」：可检验的完成条件，用 "- [ ]" 复选框列表。
   - 「## 备注」：其他补充（负责人、时间约定等）；没有则写"暂无"。

写作要求：
- 忠实于用户原文，不臆造原文没有的功能点；可以做合理的结构化、补全语句，但拿不准的细节在「## 备注」里标注"待确认"。
- 用需求的口吻陈述结论和事实。
- 只输出 JSON，格式：{"title": "...", "summary": "...", "key_decisions": ["..."], "body_markdown": "..."}

项目背景：
{BACKGROUND}`;

/**
 * 调 Deepseek（OpenAI 兼容接口）把聊天记录总结为 Issue 草稿。
 */
export async function summarize(
  apiKey: string,
  model: string,
  background: string,
  transcript: string,
  topic?: string,
): Promise<IssueDraft> {
  const focus = topic?.trim() ? FOCUS_TEMPLATE.replace("{TOPIC}", topic.trim()) : "";
  const systemPrompt = SYSTEM_PROMPT_TEMPLATE
    .replace("{BACKGROUND}", background)
    .replace("{FOCUS}", focus);
  return callDeepseek(apiKey, model, systemPrompt, `以下是聊天记录：\n\n${transcript}`);
}

/**
 * 调 Deepseek 把一段零散的需求文本直接整理为 Issue 草稿（不依赖聊天记录）。
 */
export async function draftIssueFromText(
  apiKey: string,
  model: string,
  background: string,
  text: string,
): Promise<IssueDraft> {
  const systemPrompt = ISSUE_PROMPT_TEMPLATE.replace("{BACKGROUND}", background);
  return callDeepseek(apiKey, model, systemPrompt, `以下是需求描述：\n\n${text}`);
}

/**
 * 调 Deepseek（OpenAI 兼容接口）并解析为 Issue 草稿。
 */
async function callDeepseek(
  apiKey: string,
  model: string,
  systemPrompt: string,
  userContent: string,
): Promise<IssueDraft> {
  const res = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userContent },
      ],
      response_format: { type: "json_object" },
      temperature: 0.3,
    }),
  });
  if (!res.ok) {
    throw new Error(`Deepseek 请求失败: HTTP ${res.status} ${await res.text()}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error("Deepseek 返回为空");

  const parsed = JSON.parse(content) as {
    title?: string;
    summary?: string;
    key_decisions?: string[];
    body_markdown?: string;
  };
  if (!parsed.title) throw new Error(`Deepseek 返回缺少 title: ${content}`);

  return {
    title: parsed.title,
    summary: parsed.summary ?? "",
    keyDecisions: parsed.key_decisions ?? [],
    bodyMarkdown: parsed.body_markdown ?? fallbackBody(parsed),
  };
}

function fallbackBody(parsed: { summary?: string; key_decisions?: string[] }): string {
  const decisions = (parsed.key_decisions ?? []).map((d) => `- ${d}`).join("\n");
  return `## 讨论摘要\n\n${parsed.summary ?? ""}\n\n## 关键决策\n\n${decisions || "暂无"}`;
}
