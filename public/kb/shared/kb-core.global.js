(function () {
// shared/kb-core.js —— 中文友好的分词 + BM25，前后端共用同一套逻辑
const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff]/;
const WORD_SRC = "[A-Za-z][A-Za-z0-9_\\-.]*|\\d+(?:\\.\\d+)?|[\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\u3040-\\u30ff]";

function isCJK(t) { return !!t && CJK_RE.test(t); }
function tokenize(text) {
  const s = String(text || "").toLowerCase();
  const re = new RegExp(WORD_SRC, "g");
  const toks = [];
  let prev = null, m;
  while ((m = re.exec(s)) !== null) {
    const t = m[0];
    if (isCJK(t)) {
      toks.push(t);
      if (prev !== null) toks.push(prev + t);
      prev = t;
    } else {
      toks.push(t);
      prev = null;
    }
  }
  return toks;
}
function snippet(text, terms, width = 190) {
  const t = String(text || "");
  const cjk2 = terms.filter(x => isCJK(x) && x.length === 2).sort((a, b) => b.length - a.length);
  const en = terms.filter(x => !isCJK(x)).sort((a, b) => b.length - a.length);
  const cjk1 = terms.filter(x => isCJK(x) && x.length === 1);
  let pos = -1;
  for (const t of [...cjk2, ...en, ...cjk1]) {
    const p = t.toLowerCase().indexOf(t);
    if (p >= 0) { pos = p; break; }
  }
  if (pos < 0) {
    const flat = t.replace(/\s+/g, " ");
    return flat.slice(0, width) + (flat.length > width ? "…" : "");
  }
  const start = Math.max(0, pos - Math.floor(width / 3));
  const out = t.slice(start, start + width).replace(/\n/g, " ");
  return (start > 0 ? "…" : "") + out + (start + width < t.length ? "…" : "");
}
function searchIndex(index, query, top) {
  top = top || 8;
  const terms = [...new Set(tokenize(query))];
  if (!terms.length || !index) return [];
  const postings = index.postings || {};
  const docs = index.docs || [];
  const docMap = new Map(docs.map(d => [d.id, d]));
  const N = docs.length || 1;
  const avgdl = docs.reduce((a, d) => a + (d.ntok || 1), 0) / N || 1;
  const tfMap = new Map(), df = new Map();
  for (const t of terms) {
    const list = postings[t];
    if (!list || !list.length) continue;
    df.set(t, list.length);
    for (const [id, tf] of list) {
      let m = tfMap.get(id);
      if (!m) { m = new Map(); tfMap.set(id, m); }
      m.set(t, tf);
    }
  }
  const hasCJK = terms.some(isCJK);
  const k1 = 1.5, b = 0.75;
  const scored = [];
  for (const [id, m] of tfMap) {
    const d = docMap.get(id);
    if (!d) continue;
    let score = 0, bg = 0;
    for (const [t, tf] of m) {
      const n = df.get(t) || 1;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      const dl = d.ntok || 1;
      score += idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * dl / avgdl));
      if (isCJK(t) && t.length === 2) bg++;
    }
    if (hasCJK) score *= bg ? 1 : 0.3;
    const blob = ((d.title || "") + " " + (d.locator || "")).toLowerCase();
    if (terms.some(t => blob.includes(t))) score *= 1.2;
    scored.push({ score, d });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, top).map(x => ({
    score: Math.round(x.score * 1000) / 1000,
    source: x.d.source, kind: x.d.kind, locator: x.d.locator, title: x.d.title,
    snippet: snippet(x.d.text, terms)
  }));
}
function buildContext(index, query, top) {
  const hits = searchIndex(index, query, top || 8);
  const parts = hits.map((h, i) => "[" + (i + 1) + "] 来源：" + h.source + " · " + h.locator + "\n" +
    (index.docs.find(d => d.source === h.source && d.locator === h.locator) || {}).text);
  const cites = hits.map((h, i) => "[" + (i + 1) + "] " + h.source + " · " + h.locator);
  return { ctx: parts.join("\n\n---\n\n"), cites, hits };
}

/* =======================================================================
   字段抽取（不依赖大模型）：中文资料多是「标签：值」写法，正则抽最稳
   ======================================================================= */

const FIELD_ALIASES = {
  "项目名称": ["项目名称", "项目", "工程名称"],
  "合同编号": ["合同编号", "协议编号", "编号"],
  "合同总金额": ["合同总金额", "合同总额", "合同金额", "总金额", "总价", "合同价款"],
  "首付款": ["首付款", "首期款", "预付款", "首款"],
  "甲方": ["甲方", "委托方", "需方", "买方"],
  "乙方": ["乙方", "受托方", "供方", "卖方", "服务方"],
  "合同期限": ["合同期限", "服务期限", "履约期限", "合同期间", "项目周期"],
  "签署日期": ["签署日期", "签订日期", "签约日期", "签署时间"],
  "验收标准": ["验收标准", "验收要求", "验收条件"],
  "违约责任": ["违约责任", "违约金", "违约条款"],
  "负责人": ["项目负责人", "负责人", "项目经理", "联系人", "责任人"],
  "联系电话": ["联系电话", "联系方式", "电话", "手机"],
  "公司地址": ["公司地址", "办公地址", "地址"],
  "设备编号": ["设备编号", "设备号", "资产编号"],
  "巡检日期": ["巡检日期", "检查日期", "检测日期"],
  "巡检区域": ["巡检区域", "检查区域", "巡检地点", "区域"],
  "巡检人": ["巡检人", "检查人", "记录人"],
  "设备状态": ["设备状态", "运行状态", "状态"]
};

function fieldLabels(field) {
  const raw = FIELD_ALIASES[field] || [];
  const all = [...new Set([String(field), ...raw.map(String)])].filter(Boolean);
  return all.sort((a, b) => b.length - a.length);
}
function escRe(s) {
  return String(s).replace(/[.*+?^$()|[\]\\]/g, "\\$&");
}
function labelPattern(labels) {
  return new RegExp("(?:" + labels.map(escRe).join("|") + ")\\s*[：:]\\s*([^\\n\\r]{1,120})");
}
function normalizeValue(field, raw) {
  if (raw === null || raw === undefined) return null;
  let v = String(raw).trim();
  if (!v) return null;
  v = v.replace(/^[（(【\[]|[）)】\]]$/g, "").trim();
  v = v.replace(/[。；;，,、]+$/, "").trim();
  if (!v) return null;
  const f = String(field);
  if (/金额|价款|费用|总价|报酬|款/.test(f)) {
    const m = v.match(/([0-9][0-9,，]*(?:\.[0-9]+)?)\s*(亿元|万元|亿|万|元)/);
    if (m) {
      const num = parseFloat(m[1].replace(/[，,]/g, ""));
      let yuan = num;
      if (m[2] === "万元" || m[2] === "万") yuan = Math.round(num * 10000);
      else if (m[2] === "亿元" || m[2] === "亿") yuan = Math.round(num * 100000000);
      return String(yuan) + "元";
    }
    const plain = v.match(/[0-9][0-9,，]*(?:\.[0-9]+)?/);
    if (plain) return plain[0].replace(/[，,]/g, "");
  }
  if (/电话|手机|联系方式/.test(f)) {
    const m = v.match(/(?:\+?86[-\s]?)?(?:1[3-9]\d{9}|0\d{2,3}-\d{7,8}|\d{7,8})/);
    if (m) return m[0];
  }
  if (/日期|时间/.test(f)) {
    const m = v.match(/\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\d{4}[-/]\d{1,2}[-/]\d{1,2}/);
    if (m) return m[0].replace(/\s+/g, "");
  }
  if (/编号/.test(f)) {
    const m = v.match(/[A-Za-z0-9][A-Za-z0-9._\-\/]{2,}/);
    if (m) return m[0];
  }
  return v;
}
function findLabelValue(text, field) {
  const re = labelPattern(fieldLabels(field));
  const m = re.exec(String(text || ""));
  if (!m) return null;
  return normalizeValue(field, m[1]);
}
const LOOSE_BLOCK = ["邮箱", "电话", "号码", "地址", "姓名", "列表", "信息", "如下", "情况", "要求", "标准", "时间", "日期", "金额", "园区", "项目", "公司"];

/** 表格列取值：表头行含目标标签时，取下一行同列的单元格 */
function tableCellValue(text, field) {
  const lines = String(text || "").split(/\n+/);
  const labels = fieldLabels(field);
  for (let i = 0; i < lines.length - 1; i++) {
    const head = lines[i].split("|").map(s => s.trim());
    if (head.length < 2) continue;
    const col = head.findIndex(h => h && labels.some(l => h === l || h.includes(l)));
    if (col < 0) continue;
    const row = lines[i + 1].split("|").map(s => s.trim());
    if (row.length !== head.length) continue;
    const v = row[col];
    if (v) return normalizeValue(field, v);
  }
  return null;
}

/** 宽松取值：标签后紧跟 2-4 个汉字（无冒号写法），仅对「人」类字段启用以免误命中 */
function looseLabelValue(text, field) {
  if (!/负责人|人|联系人|签收人/.test(String(field))) return null;
  const labels = fieldLabels(field);
  const t = String(text || "");
  for (const l of labels) {
    if (l.length < 2) continue;
    const re = new RegExp(escRe(l) + "\\s*([\u4e00-\u9fff]{2,4})(?![\u4e00-\u9fff])");
    const m = re.exec(t);
    if (m && !LOOSE_BLOCK.includes(m[1])) return normalizeValue(field, m[1]);
  }
  return null;
}

function docTextOf(index, hit) {
  const d = (index.docs || []).find(x => x.source === hit.source && x.locator === hit.locator);
  return d ? String(d.text || "") : "";
}

/**
 * 逐字段抽取：先用「字段名+同义词」检索定位候选文档，再在候选文档全文里按标签正则取值
 * 返回 { values, evidence }
 */
function extractFields(index, fields, globalQuery, perFieldTop) {
  const list = (fields || []).map(f => String(f).trim()).filter(Boolean);
  const values = {}, evidence = {};
  const perTop = perFieldTop || 4;
  for (const f of list) {
    const labels = fieldLabels(f);
    const q = labels.join(" ");
    let hits = searchIndex(index, q, perTop);
    if (!hits.length && globalQuery) hits = searchIndex(index, globalQuery + " " + q, perTop);
    let val = null, src = null, conf = "high";
    const pick = (h, v, c) => { val = v; src = h; conf = c; };
    for (const h of hits) {
      const v = findLabelValue(docTextOf(index, h), f);
      if (v) { pick(h, v, "high"); break; }
    }
    if (!val) {
      for (const h of hits) {
        const v = tableCellValue(docTextOf(index, h), f);
        if (v) { pick(h, v, "mid"); break; }
      }
    }
    if (!val) {
      for (const h of hits) {
        const v = looseLabelValue(docTextOf(index, h), f);
        if (v) { pick(h, v, "mid"); break; }
      }
    }
    if (!val && globalQuery) {
      const wide = searchIndex(index, globalQuery, 12);
      for (const h of wide) {
        const v = findLabelValue(docTextOf(index, h), f)
          || tableCellValue(docTextOf(index, h), f)
          || looseLabelValue(docTextOf(index, h), f);
        if (v) { pick(h, v, "mid"); break; }
      }
    }
    if (!val && /名称/.test(f) && hits.length) {
      const h = hits[0];
      const t = String(h.title || "").replace(/\.[a-z0-9]+$/i, "").trim();
      if (t) pick(h, t, "low");
    }
    values[f] = val;
    evidence[f] = src ? {
      source: src.source, locator: src.locator, score: src.score,
      snippet: src.snippet, confidence: conf
    } : null;
  }
  return { values, evidence };
}

/** 问句里是否直接点名了某个已知字段（用于「纯检索模式」直接给结论） */
function detectFieldInQuery(query, fields) {
  const q = String(query || "");
  const known = fields && fields.length ? fields : Object.keys(FIELD_ALIASES);
  const hitField = known.find(f => {
    const labels = fieldLabels(f);
    return labels.some(l => l.length >= 2 && q.includes(l));
  });
  if (!hitField) return null;
  const labels = fieldLabels(hitField);
  const matchedLabel = labels.find(l => l.length >= 2 && q.includes(l)) || hitField;
  return { field: hitField, label: matchedLabel };
}

/** 无模型时的降级回答：直接给命中的字段值 + 出处，否则给证据片段 */
function degradedAnswer(index, query, hits, fields) {
  const detect = detectFieldInQuery(query, fields);
  const lines = [];
  let primary = null;
  if (detect) {
    const { values, evidence } = extractFields(index, [detect.field], query, 4);
    const v = values[detect.field];
    if (v) {
      const ev = evidence[detect.field];
      primary = { field: detect.field, value: v, evidence: ev };
      lines.push("**" + detect.field + "：" + v + "**");
      if (ev) lines.push("出处：" + ev.source + " · " + ev.locator);
      lines.push("");
    }
  }
  if (!primary) {
    lines.push("资料中检索到以下相关内容（纯检索模式，未使用大模型生成）：");
    lines.push("");
  } else {
    lines.push("其他相关证据：");
    lines.push("");
  }
  (hits || []).slice(0, primary ? 4 : 6).forEach((h, i) => {
    lines.push("[" + (i + 1) + "] " + h.source + " · " + h.locator);
    lines.push("　　" + h.snippet);
  });
  return { answer: lines.join("\n").trim(), primary };
}

/** 无模型时的降级「写材料」：把命中资料整理成可用的要点稿 */
function degradedDoc(index, query, hits, fields) {
  const lines = [];
  lines.push("# " + String(query || "资料汇编"));
  lines.push("");
  lines.push("> 大模型当前不可用，以下内容按库内资料自动整理（纯检索模式）。");
  lines.push("");
  const det = detectFieldInQuery(query, fields);
  const keyFields = [];
  if (det) {
    const ex = extractFields(index, [det.field], query, 4);
    if (ex.values[det.field]) keyFields.push([det.field, ex.values[det.field], ex.evidence[det.field]]);
  }
  if (keyFields.length) {
    lines.push("## 关键信息");
    lines.push("");
    for (const [f, v, ev] of keyFields) {
      lines.push("- **" + f + "**：" + v + (ev ? "（" + ev.source + " · " + ev.locator + "）" : ""));
    }
    lines.push("");
  }
  lines.push("## 资料要点");
  lines.push("");
  (hits || []).slice(0, 8).forEach((h, i) => {
    lines.push("### " + (i + 1) + ". " + h.source + " · " + h.locator);
    lines.push("");
    const d = (index.docs || []).find(x => x.source === h.source && x.locator === h.locator);
    const txt = String((d && d.text) || h.snippet || "");
    txt.split(/\n+/).map(s => s.trim()).filter(Boolean).slice(0, 12).forEach(s => {
      lines.push("- " + s);
    });
    lines.push("");
  });
  return lines.join("\n").trim();
}

if (typeof window !== "undefined") {
  window.KBCore = {
    isCJK: isCJK, tokenize: tokenize, snippet: snippet,
    searchIndex: searchIndex, buildContext: buildContext,
    FIELD_ALIASES: FIELD_ALIASES, fieldLabels: fieldLabels,
    labelPattern: labelPattern, normalizeValue: normalizeValue,
    findLabelValue: findLabelValue, tableCellValue: tableCellValue,
    looseLabelValue: looseLabelValue, extractFields: extractFields,
    detectFieldInQuery: detectFieldInQuery,
    degradedAnswer: degradedAnswer, degradedDoc: degradedDoc
  };
}

})();
