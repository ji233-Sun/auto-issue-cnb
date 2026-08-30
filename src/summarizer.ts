const SYSTEM_PROMPT_TEMPLATE = `你是一个「群聊上下文总结」助手。用户会给你一段 QQ 项目群聊天记录（含项目背景），并可能指定本次要总结的对象（一段 Prompt）。请把讨论内容总结成一段结构化、可直接转发的 Markdown 上下文总结，方便后续直接发给 AI 助手（Agent）理解背景并执行。

严格按以下小节组织 Markdown 输出：

## 讨论背景
本次讨论围绕什么、为什么展开。若指定了总结对象则聚焦该对象；未指定则概括整体。

## 核心结论
已达成一致的结论、方案、决策，逐条用列表列出。

## 待办与下一步
需要执行的具体事项，逐条列出；每条尽量写清「要做什么」，若记录中明确了负责人或时间约定则一并写出；没有明确待办则写"暂无"。

## 关键细节
讨论中提到的约束、数据、参数、口径等关键细节，供后续执行参考；没有则写"暂无"。

写作要求：
- 忠实于聊天记录，只总结实际出现的内容，严禁臆造记录中没有的信息。
- 若指定了总结对象（Prompt），只总结与该对象相关的内容，无关闲聊一律忽略。
- 讨论若围绕具体 Issue（如 "Issue #567"），在讨论背景或结论中带上该编号，便于定位。
- 图片消息以 [图片] 占位符出现，忽略其内容，不要臆测图片里有什么。
- 涉及具体的人时，用其昵称（或 openid 前 6 位）指代，用于标注分工。
- 用客观、需求式口吻陈述结论和事实，不要写成"某某说""大家讨论后认为"这类会议纪要流水账。
- 直接输出 Markdown 正文，不要输出 JSON，不要加代码块围栏。
{FOCUS}
项目背景：
{BACKGROUND}`;

const FOCUS_TEMPLATE = `- 本次是围绕指定主题「{PROMPT}」的讨论总结。所有内容以该主题为核心：讨论背景交代该主题下讨论了什么、核心结论提炼针对该主题达成的共识、待办与下一步只列该主题相关的执行事项，避免泛泛而谈。`;

/**
 * 调 Deepseek（OpenAI 兼容接口）把聊天记录总结为一段上下文总结（Markdown），
 * 方便直接转发给 AI 助手（Agent）理解背景并执行。
 *
 * @param prompt 指定本次要总结的对象（可自由写成一句话或一段指令）；缺省则概括整体。
 */
export async function summarizeContext(
  apiKey: string,
  model: string,
  background: string,
  transcript: string,
  prompt?: string,
): Promise<string> {
  const focus = prompt?.trim() ? FOCUS_TEMPLATE.replace("{PROMPT}", prompt.trim()) : "";
  const systemPrompt = SYSTEM_PROMPT_TEMPLATE
    .replace("{BACKGROUND}", background)
    .replace("{FOCUS}", focus);
  return callDeepseekText(apiKey, model, systemPrompt, `以下是聊天记录：\n\n${transcript}`);
}

/**
 * 调 Deepseek（OpenAI 兼容接口）并返回原始文本。
 */
async function callDeepseekText(
  apiKey: string,
  model: string,
  systemPrompt: string,
  userContent: string,
): Promise<string> {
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
  return content.trim();
}
