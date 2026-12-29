// kb-config.js —— 普通脚本（不是 module）：登录 + 上传这类关键交互不依赖任何模块加载
window.KB_API_BASE = "https://family-kb-4as.pages.dev";
window.KB_TOKEN = localStorage.getItem("kb_token") || "";
window.KB_READY = true;

function kbEsc(s) {
  return String(s == null ? "" : s).replace(/[&<>]/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c];
  });
}

window.kbFetch = async function (path, opt) {
  const o = Object.assign({}, opt || {});
  o.headers = Object.assign({}, o.headers || {});
  if (o.body instanceof FormData) delete o.headers["Content-Type"];
  else o.headers["Content-Type"] = "application/json";
  if (window.KB_TOKEN) o.headers["Authorization"] = "Bearer " + window.KB_TOKEN;
  const r = await fetch((window.KB_API_BASE || "") + path, o);
  const t = await r.text();
  try { return JSON.parse(t); } catch (e) { return { error: t.slice(0, 300) }; }
};

window.kbLogin = async function () {
  const el = document.getElementById("pwd");
  const errEl = document.getElementById("gerr");
  const gate = document.getElementById("gate");
  const pwd = el ? el.value.trim() : "";
  if (!pwd) return;
  try {
    const r = await window.kbFetch("/api/login", {
      method: "POST", body: JSON.stringify({ password: pwd })
    });
    if (r && r.ok) {
      window.KB_TOKEN = r.token || "";
      localStorage.setItem("kb_token", window.KB_TOKEN);
      if (gate) gate.classList.add("off");
      if (window.KB_ON_LOGIN) {
        try { await window.KB_ON_LOGIN(); } catch (e) { console.error(e); }
      }
    } else {
      if (errEl) errEl.textContent = (r && r.error) || "口令不对";
    }
  } catch (e) {
    if (errEl) errEl.textContent = "请求失败（网络或跨域被拦）：" + String(e).slice(0, 140);
  }
};

/* 上传：用 XMLHttpRequest 拿真实进度，慢网下也能看到百分比（移动端友好） */
window.kbUpload = function (fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const msg = document.getElementById("upmsg");
  const fd = new FormData();
  files.forEach(function (f) { fd.append("files", f, f.name); });
  const catEl = document.getElementById("cat");
  const cat = catEl ? String(catEl.value || "").trim() : "";
  if (cat) fd.append("category", cat);
  const xhr = new XMLHttpRequest();
  xhr.open("POST", (window.KB_API_BASE || "") + "/api/upload");
  if (window.KB_TOKEN) xhr.setRequestHeader("Authorization", "Bearer " + window.KB_TOKEN);
  xhr.timeout = 300000;
  xhr.upload.onprogress = function (e) {
    if (msg && e.lengthComputable) {
      const pct = Math.round(e.loaded / e.total * 100);
      msg.innerHTML = '<p class="hint">上传中… ' + pct + '%（共 ' + files.length + " 个文件）</p>";
    }
  };
  xhr.ontimeout = function () {
    if (msg) msg.innerHTML = '<p class="hint">上传超时：网络太慢或文件太大，请重试</p>';
  };
  xhr.onerror = function () {
    if (msg) msg.innerHTML = '<p class="hint">上传失败：网络中断或被浏览器拦截（微信/部分内置浏览器可能限制跨域上传）</p>';
  };
  xhr.onload = function () {
    let r = null;
    try { r = JSON.parse(xhr.responseText); } catch (e) { r = null; }
    if (xhr.status === 200 && r && r.ok) {
      const names = (r.uploaded || []).map(x => x.name).join("、");
      const skipped = r.skipped || [];
      const skipTxt = skipped.length
        ? "；跳过 " + skipped.length + " 个（" + skipped.map(x => x.name + " " + x.reason).join("、") + "）" : "";
      var ing = r.ingested || [];
      var pend = r.pending || [];
      var parts = [];
      if (ing.length) {
        parts.push("已入库 " + ing.length + " 个（" + ing.map(function (x) { return x.name; }).join("、") +
          "），检索、问答和填表现在就能引用");
      }
      if (pend.length) {
        parts.push(pend.length + " 个正在后台处理（PDF 等格式几分钟内可检索）");
      }
      if (!parts.length) parts.push("已上传");
      if (msg) {
        msg.innerHTML = '<div class="notice ok">' + kbEsc(parts.join("；")) + kbEsc(skipTxt) + "。</div>";
      }
      if (window.KB_ON_UPLOAD) { try { window.KB_ON_UPLOAD(); } catch (e) { console.error(e); } }
    } else {
      if (msg) msg.innerHTML = '<p class="hint">上传失败：' + kbEsc((r && r.error) || ("HTTP " + xhr.status)) + "</p>";
    }
  };
  if (msg) msg.innerHTML = '<p class="hint">准备上传 ' + files.length + " 个文件…</p>";
  xhr.send(fd);
};

document.addEventListener("DOMContentLoaded", function () {
  const fi = document.getElementById("fileInput");
  if (fi) {
    fi.addEventListener("change", function (e) {
      window.kbUpload(e.target.files);
      e.target.value = "";
    });
  }
  const pick = document.getElementById("pick");
  if (pick) {
    // 只是给个提示；真正打开文件选择器靠 label[for] 的原生行为
    pick.addEventListener("click", function () {
      const m = document.getElementById("upmsg");
      if (m) m.innerHTML = '<p class="hint">请在弹出的窗口里选择文件（手机上可从「浏览/文件」里选）</p>';
    });
  }
});

(async function () {
  const gate = document.getElementById("gate");
  if (!window.KB_TOKEN) { if (gate) gate.classList.remove("off"); return; }
  try {
    const s = await window.kbFetch("/api/session");
    if (s && s.ok) {
      if (gate) gate.classList.add("off");
      if (window.KB_ON_LOGIN) window.KB_ON_LOGIN();
    } else {
      localStorage.removeItem("kb_token");
      window.KB_TOKEN = "";
      if (gate) gate.classList.remove("off");
    }
  } catch (e) {
    if (gate) gate.classList.remove("off");
  }
})();
