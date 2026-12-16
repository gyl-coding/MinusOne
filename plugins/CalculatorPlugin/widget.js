// 轻量计算器插件：递归下降表达式求值（严禁 eval / new Function），四档尺寸适配。
const KEYS = ["C", "(", ")", "/", "7", "8", "9", "*", "4", "5", "6", "-", "1", "2", "3", "+", "0", ".", "%", "="];

// 递归下降：expr = term ((+|-) term)*; term = factor ((*|/) factor)*; factor = number | '(' expr ')' | factor '%'
function evaluate(input) {
  const s = String(input).replace(/\s+/g, "");
  if (!s) return { ok: false, error: "空表达式" };
  let i = 0;
  function peek() { return s[i] || ""; }
  function expr() {
    let v = term();
    while (peek() === "+" || peek() === "-") {
      const op = s[i++];
      const r = term();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  function term() {
    let v = factor();
    while (peek() === "*" || peek() === "/") {
      const op = s[i++];
      const r = factor();
      if (op === "/" && r === 0) throw new Error("除数不能为零");
      v = op === "*" ? v * r : v / r;
    }
    return v;
  }
  function factor() {
    let v;
    if (peek() === "(") {
      i++;
      v = expr();
      if (peek() !== ")") throw new Error("括号不匹配");
      i++;
    } else if (peek() === "-" || peek() === "+") {
      const sign = s[i++] === "-" ? -1 : 1;
      v = sign * factor();
    } else {
      const start = i;
      while (/[0-9.]/.test(peek())) i++;
      if (start === i) throw new Error("表达式不完整");
      v = Number(s.slice(start, i));
      if (!Number.isFinite(v)) throw new Error("数字无效");
    }
    while (peek() === "%") { i++; v = v / 100; }
    return v;
  }
  try {
    const value = expr();
    if (i < s.length) return { ok: false, error: "表达式无效" };
    if (!Number.isFinite(value)) return { ok: false, error: "结果超出范围" };
    return { ok: true, value };
  } catch (err) {
    return { ok: false, error: err.message || "计算失败" };
  }
}

function fmt(v) {
  if (!Number.isFinite(v)) return "错误";
  const r = Math.round(v * 1e10) / 1e10;
  return String(r);
}

export function mount(el, ctx) {
  el.classList.add("w-calc");
  el.dataset.size = ctx.instance.size;
  const wrap = document.createElement("div");
  wrap.className = "calc-wrap";
  wrap.innerHTML = `
    <div class="calc-left">
      <div class="calc-out"><span class="calc-expr"></span><span class="calc-val">0</span></div>
      <div class="calc-hist"></div>
    </div>
    <div class="calc-keys"></div>`;
  el.appendChild(wrap);
  const exprEl = wrap.querySelector(".calc-expr");
  const valEl = wrap.querySelector(".calc-val");
  const histEl = wrap.querySelector(".calc-hist");
  const keysEl = wrap.querySelector(".calc-keys");
  const saved = ctx.getPluginConfig() || {};
  let history = Array.isArray(saved.history) ? saved.history.slice(0, 8) : [];
  let expr = "";
  let value = "0";
  let justEvaluated = false;

  function render() {
    keysEl.innerHTML = KEYS.map(k => {
      const cls = k === "=" ? "eq" : ("0123456789.".includes(k) ? "" : "op");
      const label = k === "*" ? "×" : k === "/" ? "÷" : k;
      return `<button type="button" data-k="${k}" class="${cls}">${label}</button>`;
    }).join("");
    exprEl.textContent = expr;
    valEl.textContent = value;
    histEl.textContent = history.length ? history[0] : "";
  }

  function isNumberText(v) {
    return /^-?\d*\.?\d+%?$/.test(v);
  }

  function press(k) {
    if (k === "C") {
      expr = "";
      value = "0";
      justEvaluated = false;
    } else if (k === "=") {
      const full = expr ? `${expr}${isNumberText(value) ? value : ""}` : value;
      const r = evaluate(full);
      if (r.ok) {
        const text = `${full} = ${fmt(r.value)}`;
        history.unshift(text);
        history = history.slice(0, 8);
        expr = "";
        value = fmt(r.value);
        ctx.savePluginConfig({ history });
      } else {
        value = r.error;
      }
      justEvaluated = true;
    } else if (k === "Backspace") {
      if (justEvaluated) { expr = ""; justEvaluated = false; }
      if (/^[0-9.]+$/.test(value)) {
        value = value.length > 1 ? value.slice(0, -1) : "0";
      }
    } else if (/[0-9.]/.test(k)) {
      if (justEvaluated) {
        expr = "";
        value = "0";
        justEvaluated = false;
      }
      if (value === "0") value = k === "." ? "0." : k;
      else if (!(value.includes(".") && k === ".")) value += k;
    } else {
      const mapped = k === "×" ? "*" : k === "÷" ? "/" : k;
      if (justEvaluated) {
        expr = "";
        justEvaluated = false;
      }
      const commit = isNumberText(value) && value !== "0" ? value : "";
      if (mapped === "%") {
        if (isNumberText(value) && value !== "0") value += "%";
      } else if (mapped === "(") {
        if (commit) expr += commit;
        value = "0";
        expr += "(";
      } else {
        if (commit) expr += commit;
        expr += mapped;
        value = "0";
      }
    }
    render();
  }

  function onKey(e) {
    if (ctx.isEditing?.() || document.body.classList.contains("paused")) return;
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    const map = { Enter: "=", Escape: "C", Backspace: "Backspace", Delete: "C", "*": "*", x: "*", "/": "/", "+": "+", "-": "-", "%": "%", "(": "(", ")": ")" };
    const k = map[e.key] || (/^[0-9.]$/.test(e.key) ? e.key : "");
    if (!k) return;
    e.preventDefault();
    press(k);
  }

  keysEl.addEventListener("click", e => {
    const btn = e.target.closest("button[data-k]");
    if (!btn || ctx.isEditing?.()) return;
    e.stopPropagation();
    press(btn.dataset.k);
  });
  window.addEventListener("keydown", onKey);
  render();

  return {
    onResize() { el.dataset.size = ctx.instance.size; render(); },
    unmount() {
      window.removeEventListener("keydown", onKey);
      el.classList.remove("w-calc");
      wrap.remove();
    }
  };
}
