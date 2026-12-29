// 当间项目问答 · Pages Function（密钥只在服务端，不出现在前端）
const ALLOWED = /(^|\.)dangjian\.work$|(^|\.)ppsharon\.top$|(^|\.)tianjin-3d\.pages\.dev$|(^|\.)chenxu-portfolio\.pages\.dev$/;

export async function onRequestPost({ request, env }) {
  try {
    const origin = request.headers.get('Origin') || '';
    let ok = false;
    try { ok = ALLOWED.test(new URL(origin).hostname || ''); } catch (e) { ok = false; }
    if (!ok) return jr({ error: 'forbidden origin' }, 403);

    const body = await request.json();
    const q = String(body.q || '').trim().slice(0, 400);
    const ctx = String(body.ctx || '').slice(0, 12000);
    if (!q) return jr({ error: 'empty question' }, 400);
    if (!env.MOONSHOT_API_KEY) return jr({ error: 'server missing key' }, 500);

    const sys = [
      '你是「当间项目地图」网站的项目问答助手，只依据用户给出的项目资料回答，不要编造资料里没有的信息。',
      '资料不足时直接说"项目资料中没有相关信息"。',
      '涉及数量的问题要先逐项数清楚再作答，并注明统计口径（按项目数还是按奖项条目数）。',
      '用简洁自然的中文回答，控制在200字以内，不要使用Markdown格式。',
      '答完可以自然带出1-2个相关项目名称。'
    ].join('');

    const r = await fetch('https://api.moonshot.cn/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + env.MOONSHOT_API_KEY },
      body: JSON.stringify({
        model: env.CHAT_MODEL || 'kimi-k3',
        temperature: 1,
        max_tokens: 700,
        messages: [
          { role: 'system', content: sys },
          { role: 'user', content: '【项目资料】\n' + ctx + '\n\n【问题】' + q }
        ]
      })
    });
    const data = await r.json();
    if (!r.ok) return jr({ error: 'upstream', detail: (data && data.error) || data }, 502);
    const a = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!a) return jr({ error: 'empty answer' }, 502);
    return jr({ a: a.trim() });
  } catch (e) {
    return jr({ error: String((e && e.message) || e) }, 500);
  }
}

export async function onRequestGet() {
  return jr({ ok: true, service: 'dangjian-ask', hint: 'POST JSON {q, ctx}' });
}

function jr(o, st) {
  return new Response(JSON.stringify(o), {
    status: st || 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}
