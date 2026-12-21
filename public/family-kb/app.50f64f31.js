/* 检索引擎来自 shared/kb-core.global.js（普通脚本，IIFE 封装）。
   新版页面会预先加载它；旧版页面没加载时，这里动态补一次，避免检索失效。 */
var coreSearch = null;
function ensureCore(cb) {
  if (window.KBCore && typeof window.KBCore.searchIndex === "function") {
    if (!coreSearch) coreSearch = window.KBCore.searchIndex;
    cb();
    return;
  }
  if (!document.getElementById("kbcore-inject")) {
    var s = document.createElement("script");
    s.id = "kbcore-inject";
    s.src = "shared/kb-core.global.js";
    s.onload = function () { coreSearch = window.KBCore.searchIndex; cb(); };
    s.onerror = function () { cb(); };
    document.head.appendChild(s);
  } else {
    setTimeout(function () { ensureCore(cb); }, 200);
  }
}

const $ = id => document.getElementById(id);
const API = String(window.KB_API_BASE || "").replace(/\/+$/, "");
let TOKEN = window.KB_TOKEN || "";
let INDEX = null;
let TEMPLATES = [];
let FILL_ROWS = [];

const esc = s => String(s == null ? "" : s).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

function mdToHtml(md) {
  const lines = String(md || "").split("\n");
  let html = "";
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i].trim();
    if (!s) continue;
    if (s.startsWith("|") && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) {
      const head = s.replace(/^\||\|$/g, "").split("|").map(x => x.trim());
      html += "<table><thead><tr>" + head.map(h => "<th>" + inline(h) + "</th>").join("") + "</tr></thead><tbody>";
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        const row = lines[i].trim().replace(/^\||\|$/g, "").split("|").map(x => x.trim());
        html += "<tr>" + head.map((_, j) => "<td>" + inline(row[j] || "") + "</td>").join("") + "</tr>";
        i++;
      }
      i--;
      html += "</tbody></table>";
      continue;
    }
    const h = s.match(/^(#{1,4})\s+(.*)$/);
    if (h) { html += "<h" + Math.min(h[1].length, 4) + ">" + inline(h[2]) + "</h" + Math.min(h[1].length, 4) + ">"; continue; }
    if (/^[-*+]\s+/.test(s)) { html += "<p>• " + inline(s.replace(/^[-*+]\s+/, "")) + "</p>"; continue; }
    if (/^\d+[.)]\s+/.test(s)) { html += "<p>" + inline(s) + "</p>"; continue; }
    html += "<p>" + inline(s) + "</p>";
  }
  return html;
  function inline(t) {
    return esc(t)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>");
  }
}

const j = (path, opt) => window.kbFetch(path, opt);

function login() { return window.kbLogin(); }

async function boot() {
  const r = await j("/api/kb");
  if (r.error) { $("gerr").textContent = r.error; $("gate").classList.remove("off"); return; }
  INDEX = r.index;
  $("gate").classList.add("off");
  $("stat").textContent = (r.index.meta.files || 0) + " 文件 · " + (r.index.meta.docs || 0) + " 知识块";
  const si = $("syncinfo");
  if (si && r.index.meta.last_sync) {
    const ago = Math.floor((Date.now() / 1000 - r.index.meta.last_sync) / 60);
    si.textContent = "最近入库：" + (ago < 1 ? "刚刚" : (ago < 60 ? ago + " 分钟前" : Math.round(ago / 60) + " 小时前"));
  }
  loadFiles();
  loadTemplates();
}

function noticeBar(r) {
  if (!r || !r.degraded) return "";
  return '<div class="notice">大模型当前不可用：' + esc(r.reason || "未知原因") +
    '。已自动切换到纯检索模式——检索、填表、资料整理照常可用，充值/换 Key 后自动恢复。</div>';
}

function doSearch() {
  const q = $("q1").value.trim();
  if (!q || !INDEX) return;
  ensureCore(function () {
    const hits = coreSearch ? coreSearch(INDEX, q, 10) : [];
    $("r1").innerHTML = hits.length ? hits.map(h =>
      '<div class="card"><div class="meta"><span class="tag">' + esc(h.source) + "</span>" + esc(h.locator) + " · score " + h.score + '</div><div>' + esc(h.snippet) + "</div></div>"
    ).join("") : '<p class="hint">没有命中</p>';
  });
}

async function doAsk() {
  const q = $("q2").value.trim();
  if (!q) return;
  $("r2").innerHTML = '<p class="hint">思考中…</p>';
  const r = await j("/api/chat", { method: "POST", body: JSON.stringify({ mode: "ask", q: q }) });
  if (r.answer) {
    $("r2").innerHTML = noticeBar(r) +
      '<div class="card md">' + mdToHtml(r.answer) + "</div>" +
      (r.cites ? "<pre>" + esc(r.cites.join("\n")) + "</pre>" : "");
  } else $("r2").innerHTML = '<p class="hint">' + esc(r.error || "服务端没配模型 Key") + "</p>";
}

async function doDoc() {
  const topic = $("topic").value.trim();
  if (!topic) return;
  $("r3").innerHTML = '<p class="hint">生成中…</p>';
  const r = await j("/api/chat", { method: "POST", body: JSON.stringify({ mode: "doc", q: topic }) });
  if (r.markdown) {
    const blob = new Blob([r.markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    $("r3").innerHTML = noticeBar(r) +
      '<div class="card md">' + mdToHtml(r.markdown) + "</div>" +
      '<p><a class="dl" download="' + esc(r.title || "材料") + '.md" href="' + url + '">下载 Markdown</a></p>';
  } else $("r3").innerHTML = '<p class="hint">' + esc(r.error || "服务端没配模型 Key") + "</p>";
}

function fmtSize(n) {
  if (n === null || n === undefined) return "-";
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / 1024 / 1024).toFixed(1) + " MB";
}

async function loadFiles() {
  if (!INDEX) return;
  const f = INDEX.files || [];
  $("r5").innerHTML = "<table><tr><th>已入库文件</th><th>类型</th><th>知识块</th><th>备注</th></tr>" +
    f.map(x => "<tr><td>" + esc(x.source) + "</td><td>" + esc(x.kind) + "</td><td>" + esc(x.nchunks) + "</td><td>" + esc(x.note || "") + "</td></tr>").join("") + "</table>";
  loadCloudFiles();
}

async function loadCloudFiles() {
  const r = await j("/api/files");
  if (!r || !r.ok) { $("r6").innerHTML = ""; return; }
  const inbox = r.inbox || [], cloud = r.files || [];
  const dl = $("catlist");
  if (dl) {
    const cats = r.categories || [];
    dl.innerHTML = cats.map(c => '<option value="' + esc(c) + '"></option>').join("");
  }
  let html = "";
  if (inbox.length) {
    html += "<h3>已上传，等待后台入库（PDF / 扫描件几分钟内可检索）</h3><table><tr><th>文件</th><th>大小</th><th>状态</th><th>操作</th></tr>" +
      inbox.map(x => '<tr><td>' + esc(x.key.replace(/^inbox\//, "")) + "</td><td>" + fmtSize(x.size) +
        '</td><td><span class="conf mid">等待入库</span></td><td><a class="dl" href="' + API + "/api/file?key=" +
        encodeURIComponent(x.key) + '">下载</a></td></tr>').join("") + "</table>";
  }
  if (cloud.length) {
    html += "<h3>已入库原件</h3><table><tr><th>文件</th><th>大小</th><th>操作</th></tr>" +
      cloud.map(x => '<tr><td>' + esc(x.key.replace(/^files\//, "")) + "</td><td>" + fmtSize(x.size) +
        '</td><td><a class="dl" href="' + API + "/api/file?key=" + encodeURIComponent(x.key) + '">下载</a></td></tr>').join("") + "</table>";
  }
  $("r6").innerHTML = html || '<p class="hint">云端仓还是空的</p>';
}

// 上传逻辑放在 kb-config.js（普通脚本）：移动端浏览器点得开，且不依赖模块加载
function uploadFiles(fileList) { return window.kbUpload(fileList); }

async function loadTemplates() {
  const r = await j("/api/fill");
  if (!r.templates) return;
  TEMPLATES = r.templates;
  const sel = $("tpl");
  sel.innerHTML = TEMPLATES.map(t => '<option value="' + esc(t.id) + '">' + esc(t.name) + "（" + t.fields.length + " 项）</option>").join("");
}

function confTag(ev) {
  if (!ev) return '<span class="conf low">未找到</span>';
  const c = ev.confidence || "high";
  const label = c === "high" ? "自动" : (c === "mid" ? "推测" : "待确认");
  return '<span class="conf ' + esc(c) + '">' + label + "</span>";
}

function renderFill() {
  const rows = FILL_ROWS.map((r, i) => {
    const ev = r.evidence;
    const miss = !r.value;
    return "<tr><td>" + esc(r.field) + "</td>" +
      '<td><input type="text" data-i="' + i + '" class="' + (miss ? "miss" : "") + '" value="' + esc(r.value) + '"></td>' +
      '<td class="src">' + (ev ? esc(ev.source + " · " + ev.locator) : "资料里没有这个字段，手动填") + confTag(ev) + "</td></tr>";
  }).join("");
  const missCount = FILL_ROWS.filter(r => !r.value).length;
  $("r4").innerHTML =
    '<div class="card"><table class="fill"><tr><th style="width:130px">字段</th><th>值（可直接改）</th><th style="width:240px">出处 / 置信度</th></tr>' +
    rows + "</table>" +
    '<div class="actions">' +
    '<button class="primary" id="bcsv">导出 CSV</button>' +
    '<button class="ghost" id="btsv">复制为表格</button>' +
    '<button class="ghost" id="bclear">清空</button>' +
    "</div>" +
    '<p class="hint">' + (missCount ? ("还有 " + missCount + " 个字段没抽到，可手动补。") : "全部字段已自动填好。") +
    " 导出的 CSV 用 Excel 双击即可打开。</p></div>";
  $("bcsv").onclick = exportCsv;
  $("btsv").onclick = copyTsv;
  $("bclear").onclick = () => { FILL_ROWS.forEach(r => r.value = ""); renderFill(); };
  document.querySelectorAll("table.fill input").forEach(inp => {
    inp.oninput = e => { FILL_ROWS[Number(e.target.dataset.i)].value = e.target.value; };
  });
}

function currentValues() {
  return FILL_ROWS.map(r => r.value || "");
}
function csvQuote(v) {
  const s = String(v == null ? "" : v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function exportCsv() {
  const head = FILL_ROWS.map(r => csvQuote(r.field)).join(",");
  const row = currentValues().map(csvQuote).join(",");
  const name = (TEMPLATES.find(t => t.id === $("tpl").value) || {}).name || "填表结果";
  const blob = new Blob(["﻿" + head + "\r\n" + row + "\r\n"], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
async function copyTsv() {
  const head = FILL_ROWS.map(r => r.field).join("\t");
  const row = currentValues().join("\t");
  try {
    await navigator.clipboard.writeText(head + "\n" + row);
    $("btsv").textContent = "已复制 ✓";
    setTimeout(() => $("btsv").textContent = "复制为表格", 1500);
  } catch (e) {
    $("btsv").textContent = "复制失败";
  }
}

async function doFill() {
  const tpl = $("tpl").value;
  const query = $("fquery").value.trim();
  if (!tpl) { $("r4").innerHTML = '<p class="hint">先选一个模板</p>'; return; }
  $("r4").innerHTML = '<p class="hint">抽取中…</p>';
  const r = await j("/api/fill", { method: "POST", body: JSON.stringify({ template: tpl, query: query }) });
  if (!r.ok) { $("r4").innerHTML = '<p class="hint">' + esc(r.error || "填表失败") + "</p>"; return; }
  FILL_ROWS = r.fields.map(f => ({ field: f, value: r.values[f] || "", evidence: r.evidence[f] || null }));
  renderFill();
}

document.querySelectorAll("nav button").forEach(b => b.onclick = () => {
  document.querySelectorAll("nav button").forEach(x => x.classList.remove("on"));
  document.querySelectorAll("section").forEach(x => x.classList.remove("on"));
  b.classList.add("on");
  $("s-" + b.dataset.t).classList.add("on");
});
$("pwd").onkeydown = e => { if (e.key === "Enter") login(); };
$("b1").onclick = doSearch;
$("b2").onclick = doAsk;
$("b3").onclick = doDoc;
$("b4").onclick = doFill;
$("logout").onclick = () => { localStorage.removeItem("kb_token"); TOKEN = ""; window.KB_TOKEN = ""; location.reload(); };
$("q1").onkeydown = e => { if (e.key === "Enter") doSearch(); };
$("q2").onkeydown = e => { if (e.key === "Enter") doAsk(); };

// 选择文件走原生 label[for]（iOS Safari 不允许对隐藏 input 调 click()），这里只处理拖拽
const dz = $("drop");
if (dz) {
  ["dragenter", "dragover"].forEach(ev => dz.addEventListener(ev, e => {
    e.preventDefault(); dz.classList.add("over");
  }));
  ["dragleave", "drop"].forEach(ev => dz.addEventListener(ev, e => {
    e.preventDefault(); dz.classList.remove("over");
  }));
  dz.addEventListener("drop", e => { e.preventDefault(); uploadFiles(e.dataTransfer.files); });
}

// 登录动作已移到 kb-config.js（普通脚本，页面模块未就绪时也能用）；
// 这里注册钩子，登录成功后由它来加载索引与界面数据
window.KB_ON_LOGIN = boot;
// 上传后必须整体重载：索引在 Worker 端已经更新，不重载就搜不到刚上传的文件
window.KB_ON_UPLOAD = function () { boot(); };
if (window.KB_TOKEN && $("gate").classList.contains("off")) boot();
