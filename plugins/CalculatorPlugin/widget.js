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
    <div class="calc-slim-badge" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2.5" width="16" height="19" rx="3"/><path d="M8 6.5h8"/><path d="M8 11h1.5M12 11h1.5M16 11h.5M8 14.5h1.5M12 14.5h1.5M16 14.5h.5M8 18h1.5M12 18h4.5"/></svg>
    </div>
    <div class="calc-left">
      <div class="calc-out"><span class="calc-slim-title">计算器</span><span class="calc-expr"></span><span class="calc-val">0</span></div>
      <div class="calc-hist"></div>
    </div>
    <div class="calc-keys"></div>`;
  el.appendChild(wrap);
  const slimTitleEl = wrap.querySelector(".calc-slim-title");
  const exprEl = wrap.querySelector(".calc-expr");
  const valEl = wrap.querySelector(".calc-val");
  const histEl = wrap.querySelector(".calc-hist");
  const keysEl = wrap.querySelector(".calc-keys");
  const saved = ctx.getPluginConfig() || {};
  let history = Array.isArray(saved.history) ? saved.history.slice(0, 8) : [];
  let expr = "";
  let value = "0";
  let hasInput = false;
  let lastFormula = "";
  let justEvaluated = false;
  // 保留原按键节点，刷新结果时不打断焦点和键盘连续输入。
  wrap.tabIndex = -1;
  const focusCalculator = () => {
    if (!ctx.isEditing?.()) wrap.focus({ preventScroll: true });
  };
  wrap.addEventListener("pointerdown", focusCalculator);

  function prettyMath(s) {
    return String(s || "").replace(/\*/g, "×").replace(/\//g, "÷");
  }

  keysEl.innerHTML = KEYS.map(k => {
    const cls = k === "=" ? "eq" : ("0123456789.".includes(k) ? "" : "op");
    const label = k === "*" ? "×" : k === "/" ? "÷" : k;
    return `<button type="button" data-k="${k}" class="${cls}">${label}</button>`;
  }).join("");
  function render() {
    const isSlim = ctx.instance.size === "Slim";
    if (isSlim) {
      if (justEvaluated) {
        if (slimTitleEl) {
          slimTitleEl.classList.remove("is-hidden");
          slimTitleEl.textContent = lastFormula ? `${lastFormula}=` : "计算器";
        }
        valEl.textContent = value;
      } else if (!expr) {
        if (hasInput) {
          if (slimTitleEl) {
            slimTitleEl.textContent = "";
            slimTitleEl.classList.add("is-hidden");
          }
          valEl.textContent = value;
        } else {
          if (slimTitleEl) {
            slimTitleEl.classList.remove("is-hidden");
            slimTitleEl.textContent = "计算器";
          }
          valEl.textContent = value;
        }
      } else if (!hasInput) {
        const opMatch = expr.match(/^(.*)([+\-*/()])$/);
        if (opMatch && opMatch[1]) {
          if (slimTitleEl) {
            slimTitleEl.classList.remove("is-hidden");
            slimTitleEl.textContent = opMatch[1];
          }
          valEl.textContent = opMatch[2];
        } else {
          if (slimTitleEl) {
            slimTitleEl.textContent = "";
            slimTitleEl.classList.add("is-hidden");
          }
          valEl.textContent = expr;
        }
      } else {
        if (slimTitleEl) {
          slimTitleEl.classList.remove("is-hidden");
          slimTitleEl.textContent = expr;
        }
        valEl.textContent = value;
      }
      exprEl.textContent = "";
    } else {
      if (slimTitleEl) {
        slimTitleEl.classList.remove("is-hidden");
        slimTitleEl.textContent = "计算器";
      }
      if (justEvaluated && lastFormula) {
        exprEl.textContent = `${prettyMath(lastFormula)} =`;
        valEl.textContent = value;
      } else {
        exprEl.textContent = prettyMath(expr);
        valEl.textContent = (hasInput || !expr) ? value : prettyMath(expr);
      }
    }
    histEl.textContent = history.length ? prettyMath(history[0]) : "";
  }

  function isNumberText(v) {
    return /^-?\d*\.?\d+%?$/.test(v);
  }

  function press(k) {
    if (k === "C") {
      expr = "";
      value = "0";
      hasInput = false;
      lastFormula = "";
      justEvaluated = false;
    } else if (k === "=") {
      const full = hasInput
        ? `${expr}${isNumberText(value) ? value : ""}`
        : (expr.replace(/[+\-*/]+$/, "") || value);
      const r = evaluate(full);
      if (r.ok) {
        const resStr = fmt(r.value);
        const text = `${full} = ${resStr}`;
        history.unshift(text);
        history = history.slice(0, 8);
        lastFormula = full;
        expr = "";
        value = resStr;
        hasInput = true;
        ctx.savePluginConfig({ history });
      } else {
        lastFormula = "";
        value = r.error;
        hasInput = false;
      }
      justEvaluated = true;
    } else if (k === "Backspace") {
      if (justEvaluated) {
        lastFormula = "";
        justEvaluated = false;
      }
      if (hasInput && /^[0-9.]+$/.test(value)) {
        if (value.length > 1) {
          value = value.slice(0, -1);
        } else {
          value = "0";
          hasInput = false;
        }
      } else if (expr) {
        expr = expr.slice(0, -1);
      }
    } else if (/[0-9.]/.test(k)) {
      if (justEvaluated) {
        expr = "";
        lastFormula = "";
        value = "0";
        hasInput = false;
        justEvaluated = false;
      }
      if (!hasInput) {
        value = k === "." ? "0." : k;
        hasInput = true;
      } else if (!(value.includes(".") && k === ".")) {
        value = value === "0" && k !== "." ? k : (value + k);
      }
    } else {
      const mapped = k === "×" ? "*" : k === "÷" ? "/" : k;
      if (justEvaluated) {
        lastFormula = "";
        justEvaluated = false;
        if (mapped === "(") {
          expr = "(";
          value = "0";
          hasInput = false;
          render();
          return;
        }
        expr = isNumberText(value) ? value : "";
        hasInput = false;
      }
      if (mapped === "%") {
        if (hasInput && isNumberText(value)) value += "%";
      } else if (mapped === "(") {
        if (hasInput && isNumberText(value)) {
          expr += value;
          hasInput = false;
        }
        value = "0";
        expr += "(";
      } else if (mapped === ")") {
        if (hasInput && isNumberText(value)) {
          expr += value;
          hasInput = false;
        }
        value = "0";
        expr += ")";
      } else {
        if (hasInput && isNumberText(value)) {
          expr += value + mapped;
          hasInput = false;
        } else if (/[+\-*/]$/.test(expr)) {
          expr = expr.slice(0, -1) + mapped;
        } else if (expr) {
          expr += mapped;
        } else {
          expr = `${value}${mapped}`;
        }
        value = "0";
      }
    }
    render();
  }

  function onKey(e) {
    if (ctx.isEditing?.() || document.body.classList.contains("paused")) return;
    if (el.closest(".lib-prev-card, .is-stack-hidden")) return;
    const focused = document.activeElement;
    if (!wrap.contains(focused) && !(focused === document.body && el.matches(":hover"))) return;
    if (e.target?.isContentEditable || e.defaultPrevented) return;
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key === "Escape" && !wrap.contains(focused)) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      press("C");
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const map = { Enter: "=", "=": "=", Backspace: "Backspace", Delete: "C", "*": "*", x: "*", "/": "/", "+": "+", "-": "-", "%": "%", "(": "(", ")": ")" };
    const pad = { NumpadAdd: "+", NumpadSubtract: "-", NumpadMultiply: "*",
      NumpadDivide: "/", NumpadDecimal: ".", NumpadEnter: "=", NumpadEqual: "=" };
    const k = pad[e.code] || map[e.key] || (/^[0-9.]$/.test(e.key) ? e.key : "");
    if (!k) return;
    e.preventDefault();
    e.stopPropagation();
    const button = keysEl.querySelector(`[data-k="${k}"]`);
    if (button && !e.repeat) button.animate([{ transform: "scale(.92)", filter: "brightness(.89)" }, { transform: "scale(1)", filter: "none" }], 120);
    press(k);
  }

  keysEl.addEventListener("click", e => {
    const btn = e.target.closest("button[data-k]");
    if (!btn || ctx.isEditing?.()) return;
    e.stopPropagation();
    press(btn.dataset.k);
  });
  window.addEventListener("keydown", onKey, true);
  if (el.closest(".tb-content")) focusCalculator();
  render();

  return {
    onResize() { el.dataset.size = ctx.instance.size; render(); },
    unmount() {
      window.removeEventListener("keydown", onKey, true);
      wrap.removeEventListener("pointerdown", focusCalculator);
      el.classList.remove("w-calc");
      wrap.remove();
    }
  };
}
