// 宫格与快捷启动共用样式。只挂载当前工具，退出时释放计时器、快捷键和事件。
const tools = [
  ["calculator", "计算器", "#ff9500", "M5 2h14v20H5z M8 6h8 M8 11h1m3 0h1m3 0h.1M8 15h1m3 0h1m3 0v4M8 19h5"],
  ["capture", "截图工具", "#168aff", "M6 2v14a2 2 0 002 2h14M2 6h14a2 2 0 012 2v14"],
  ["colorpicker", "取色器", "#ad67eb", "M14 6l3-3a3 3 0 014 4l-3 3M12 5l7 7M14 7L4 17l-1 4 4-1L17 10"],
  ["clipboard", "剪贴板", "#1ab597", "M9 4H5v18h14V4h-4M9 2h6v5H9zM9 12h6m-6 5h4"],
  ["json", "JSON", "#4087ed", "M9 3C3 3 9 12 3 12c6 0 0 9 6 9M15 3c6 0 0 9 6 9-6 0 0 9-6 9"],
  ["time", "时间戳", "#ec627d", "M21 12a9 9 0 11-18 0 9 9 0 0118 0M12 6v6l4 2"],
  ["finance", "汇率转换", "#25b775", "M3 8h17l-5-5M21 16H4l5 5"],
  ["digits", "大写表", "#e89130", "M3 9h18M12 3c0 10-3 14-9 18M12 9c1 6 4 10 9 12"]
];

function localTime(ms) {
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) return "";
  return new Date(ms - d.getTimezoneOffset() * 60000).toISOString().slice(0, 23).replace("T", " ");
}

const numerals = "零壹贰叁肆伍陆柒捌玖";

// 按四位一组处理整数，角分始终从原字符串读取，避免浮点舍入。
export function amountInWords(raw) {
  const text = String(raw).trim().replace(/^[¥￥]\s*|\s*[¥￥]$/, "");
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,2})?$/.test(text)) return "";
  const [digits, fraction = ""] = text.replaceAll(",", "").split(".");
  const integer = digits.replace(/^0+(?=\d)/, "");
  if (integer.length > 16) return "";
  let result = "", zero = false;
  for (let i = 0; i < integer.length; i++) {
    const power = integer.length - i - 1;
    const digit = Number(integer[i]);
    if (!digit) zero = true;
    else {
      if (zero && result) result += "零";
      result += numerals[digit] + ["", "拾", "佰", "仟"][power % 4];
      zero = false;
    }
    if (power % 4 === 0 && Number(integer.slice(Math.max(0, i - 3), i + 1))) {
      result += ["", "万", "亿", "万亿"][power / 4];
    }
  }
  if (result) result += "元";
  const [jiao, fen] = fraction.padEnd(2, "0");
  if (jiao !== "0") result += numerals[jiao] + "角";
  if (fen !== "0") result += (result && jiao === "0" ? "零" : "") + numerals[fen] + "分";
  return !result ? "零元整" : jiao === "0" && fen === "0" ? result + "整" : result;
}

function mountLocal(name, box, ctx) {
  const copy = (button, text) => {
    ctx.copyText(text);
    button.textContent = "已复制";
  };
  if (name === "digits") {
    box.classList.add("tb-digits");
    box.innerHTML = `<div class="tb-money"><input aria-label="人民币金额" placeholder="¥ 输入金额" inputmode="decimal" maxlength="32">
      <button type="button" disabled>复制</button></div>
      <output aria-live="polite">人民币大写</output><div class="tb-number-grid"></div>`;
    const input = box.querySelector("input");
    const result = box.querySelector("output");
    const clip = box.querySelector("button");
    input.oninput = () => {
      const value = amountInWords(input.value);
      result.textContent = value || (input.value.trim() ? "请输入最多16位整数、2位小数" : "人民币大写");
      clip.disabled = !value;
      clip.textContent = "复制";
    };
    clip.onclick = () => copy(clip, result.textContent);
    const entries = [
      ...[...numerals].map((han, n) => [n, han]),
      ["个", "个"], ["十", "拾"], ["百", "佰"], ["千", "仟"], ["万", "万"],
      [".", "点"], ["￥", "元"], ["0.1", "角"], ["0.01", "分"], ["整数", "整"]
    ];
    entries.forEach(([n, han]) => {
      const b = document.createElement("button");
      b.className = "ql-tile";
      b.innerHTML = `<small>${n}</small><b>${han}</b>`;
      b.onclick = () => ctx.copyText(han);
      box.lastElementChild.append(b);
    });
    return;
  }
  if (name === "json") {
    box.innerHTML = `<textarea spellcheck="false" placeholder="粘贴 JSON" aria-label="JSON"></textarea>
      <div class="tb-actions"><button>格式化</button><button>压缩</button><button>复制</button></div>`;
    const input = box.querySelector("textarea");
    const [pretty, compact, clip] = box.querySelectorAll("button");
    const reset = () => { pretty.textContent = "格式化"; clip.textContent = "复制"; };
    input.oninput = reset;
    function format(indent) {
      reset();
      try {
        input.value = JSON.stringify(JSON.parse(input.value), null, indent);
      } catch { pretty.textContent = "格式错误"; }
    }
    pretty.onclick = () => format(2);
    compact.onclick = () => format(0);
    clip.onclick = () => copy(clip, input.value);
    return;
  }
  box.innerHTML = `<input aria-label="时间戳" placeholder="秒或毫秒时间戳">
    <input aria-label="本地时间" placeholder="YYYY-MM-DD HH:mm:ss">
    <div class="tb-actions"><button>现在</button><button>复制时间戳</button></div>`;
  const [stamp, date] = box.querySelectorAll("input");
  const [now, clip] = box.querySelectorAll("button");
  function sync(ms, fromDate = false) {
    const value = localTime(ms);
    if (fromDate) stamp.value = value ? String(ms) : "";
    else date.value = value;
    clip.disabled = !value;
    clip.textContent = value ? "复制时间戳" : "无效时间";
  }
  stamp.oninput = () => {
    const v = stamp.value.trim();
    sync(/^-?\d+$/.test(v) ? Number(v) * (v.replace("-", "").length <= 10 ? 1000 : 1) : NaN);
  };
  date.oninput = () => sync(Date.parse(date.value.trim().replace(" ", "T")), true);
  now.onclick = () => { stamp.value = String(Date.now()); stamp.oninput(); };
  clip.onclick = () => copy(clip, stamp.value.trim());
  now.click();
}

export function mount(el, ctx) {
  el.classList.add("w-toolbox");
  const root = document.createElement("div");
  root.className = "tb-root";
  el.append(root);
  let child;
  let active;
  function clear() {
    child?.unmount?.();
    child = null;
    active = null;
    root.replaceChildren();
  }
  function home() {
    clear();
    root.className = "tb-root ql-grid";
    tools.forEach(([name, title, color, path]) => {
      const tile = document.createElement("button");
      tile.className = "ql-tile";
      tile.dataset.tool = name;
      tile.style.setProperty("--ql-c", color);
      tile.setAttribute("aria-label", title);
      tile.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg><span>${title}</span>`;
      tile.onclick = () => { if (!ctx.isEditing?.()) open(name, title); };
      root.append(tile);
    });
  }
  async function open(name, title) {
    clear();
    root.className = "tb-root tb-open";
    root.innerHTML = `<div class="tb-nav"><button type="button" class="tb-back" aria-label="返回工具箱">
      <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
        <rect width="5" height="5" rx="1.4"/><rect x="7" width="5" height="5" rx="1.4"/>
        <rect y="7" width="5" height="5" rx="1.4"/><rect x="7" y="7" width="5" height="5" rx="1.4"/>
      </svg><span>工具箱</span></button><span>›</span><b>${title}</b></div><div class="tb-content"></div>`;
    root.querySelector(".tb-back").onclick = home;
    const box = active = root.lastElementChild;
    box.dataset.size = ctx.instance.size;
    if (["digits", "time", "json"].includes(name)) {
      box.classList.add("tb-local");
      mountLocal(name, box, ctx);
      return;
    }
    try {
      const mod = await ctx.loadTool(name);
      if (box !== active) return;
      if (!mod) throw new Error(title);
      child = mod.mount(box, {
        ...ctx, fxOnly: name === "finance", toolNav: root.firstElementChild,
        getPluginConfig: () => ({ ...ctx.getPluginConfig()?.[name], ...(name === "finance" ? { tab: "fx" } : {}) }),
        savePluginConfig: data => ctx.savePluginConfig({ ...ctx.getPluginConfig(), [name]: data })
      });
    } catch {
      if (box === active) box.textContent = title + "加载失败，请检查插件是否已安装";
    }
  }
  home();
  return {
    onResize() {
      el.dataset.size = ctx.instance.size;
      if (active) active.dataset.size = ctx.instance.size;
      child?.onResize?.();
    },
    onCaptureHotkey: msg => child?.onCaptureHotkey?.(msg),
    onCaptureResult: msg => child?.onCaptureResult?.(msg),
    onClipboardUpdated: items => child?.onClipboardUpdated?.(items),
    onClipboardCopied: msg => child?.onClipboardCopied?.(msg),
    unmount() { clear(); root.remove(); }
  };
}
