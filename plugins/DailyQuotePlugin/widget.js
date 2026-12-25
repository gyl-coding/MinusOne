// 每日一读插件：古诗词 + 一言金句 + 离线成语词典（HTTPS + 本地精选兜底 + >=30min 缓存）
const REFRESH_TTL = 30 * 60 * 1000;

const FALLBACK_POEMS = [
  { content: "山重水复疑无路，柳暗花明又一村。", title: "游山西村", dynasty: "宋", author: "陆游", lines: ["莫笑农家腊酒浑，丰年留客足鸡豚。", "山重水复疑无路，柳暗花明又一村。", "箫鼓追随春社近，衣冠简朴古风存。", "从今若许闲乘月，拄杖无时夜叩门。"] },
  { content: "醉后不知天在水，满船清梦压星河。", title: "题龙阳县青草湖", dynasty: "元", author: "唐温如", lines: ["西风吹老洞庭波，一夜湘君白发多。", "醉后不知天在水，满船清梦压星河。"] },
  { content: "行到水穷处，坐看云起时。", title: "终南别业", dynasty: "唐", author: "王维", lines: ["中岁颇好道，晚家南山陲。", "兴来每独往，胜事空自知。", "行到水穷处，坐看云起时。", "偶然值林叟，谈笑无还期。"] },
  { content: "春风得意马蹄疾，一日看尽长安花。", title: "登科后", dynasty: "唐", author: "孟郊", lines: ["昔日龌龊不足夸，今朝放荡思无涯。", "春风得意马蹄疾，一日看尽长安花。"] },
  { content: "长风破浪会有时，直挂云帆济沧海。", title: "行路难·其一", dynasty: "唐", author: "李白", lines: ["金樽清酒斗十千，玉盘珍羞直万钱。", "停杯投箸不能食，拔剑四顾心茫然。", "长风破浪会有时，直挂云帆济沧海。"] },
  { content: "人生如逆旅，我亦是行人。", title: "临江仙·送钱穆父", dynasty: "宋", author: "苏轼", lines: ["一别都门三改火，天涯踏尽红尘。", "依然一笑作春温。", "无波真古井，有节是秋筠。", "人生如逆旅，我亦是行人。"] },
  { content: "晚来天欲雪，能饮一杯无。", title: "问刘十九", dynasty: "唐", author: "白居易", lines: ["绿蚁新醅酒，红泥小火炉。", "晚来天欲雪，能饮一杯无。"] },
  { content: "竹杖芒鞋轻胜马，谁怕？一蓑烟雨任平生。", title: "定风波", dynasty: "宋", author: "苏轼", lines: ["莫听穿林打叶声，何妨吟啸且徐行。", "竹杖芒鞋轻胜马，谁怕？一蓑烟雨任平生。", "回首向来萧瑟处，归去，也无风雨也无晴。"] }
];

const FALLBACK_QUOTES = [
  { text: "把时间分给靠谱的人和值得的事，生活自然会慢慢轻盈起来。", from: "每日一读", who: "" },
  { text: "凡是过往，皆为序章。", from: "暴风雨", who: "莎士比亚" },
  { text: "知足且上进，温柔而坚定。", from: "生活札记", who: "" },
  { text: "慢一点没关系，只要你在往前走。", from: "每日一读", who: "" },
  { text: "世界上只有一种真正的英雄主义，那就是认清生活的真相后依然热爱生活。", from: "米开朗琪罗传", who: "罗曼·罗兰" },
  { text: "保持热爱，奔赴下一场山海。", from: "每日一读", who: "" },
  { text: "风物长宜放眼量。", from: "七律·和柳亚子先生", who: "" },
  { text: "星光不问赶路人，时光不负有心人。", from: "每日一读", who: "" }
];

const IDIOMS = [
  { w: "厚积薄发", p: "hòu jī bó fā", m: "多多积蓄，慢慢放出；形容经过长期准备与积累后取得显著成效。", s: "宋·苏轼《杂说送张琥》", e: "多年深耕底层架构，终在新版本中厚积薄发。" },
  { w: "行云流水", p: "xíng yún liú shuǐ", m: "像天空的流云和江河的流水一样自然不受拘束，常形容文章、书法或交互流畅自然。", s: "宋·苏轼《答谢民师书》", e: "这套动效过渡如行云流水般顺滑。" },
  { w: "水到渠成", p: "shuǐ dào qú chéng", m: "水流到的地方自然形成一条水道；比喻条件成熟，事情自然成功。", s: "宋·苏轼《答秦太虚书》", e: "把每个细节打磨到位，好口碑自然水到渠成。" },
  { w: "匠心独运", p: "jiàng xīn dú yùn", m: "在文学、艺术或工程设计上独创性地运用精巧心思。", s: "清·王士祯《分甘余话》", e: "这款桌面组件的微交互设计可谓匠心独运。" },
  { w: "虚怀若谷", p: "xū huái ruò gǔ", m: "胸怀像山谷一样深广，形容非常谦虚，能容纳不同意见。", s: "《老子》第十五章", e: "面对社区用户的建议，他始终虚怀若谷。" },
  { w: "精益求精", p: "jīng yì qiú jīng", m: "已经很好了，还要求更加完美。", s: "《论语·学而》", e: "团队对内存占用精益求精，力求闲时零感。" },
  { w: "高屋建瓴", p: "gāo wū jiàn líng", m: "把瓶子里的水从高层屋顶倾倒下来，比喻居高临下、不可阻遏的形势或全局视野。", s: "《史记·高祖本纪》", e: "先高屋建瓴梳理架构，再落手写模块事半功倍。" },
  { w: "举重若轻", p: "jǔ zhòng ruò qīng", m: "举起沉重的东西像是在搬轻物一样，比喻能力强，处理繁难事务毫不费力。", s: "清·赵翼《瓯北诗话》", e: "复杂的多窗口状态管理被他写得举重若轻。" },
  { w: "一以贯之", p: "yī yǐ guàn zhī", m: "用一个根本原则贯穿于一切事物之中。", s: "《论语·里仁》", e: "从配色到圆角，整套设计规范一以贯之。" },
  { w: "集思广益", p: "jí sī guǎng yì", m: "集中大家的智慧，广泛吸收有益的意见。", s: "三国·诸葛亮《教与军师长史参军掾属》", e: "开源插件生态正是集思广益的成果。" },
  { w: "春风化雨", p: "chūn fēng huà yǔ", m: "适宜草木生长的风雨，比喻良好的熏陶与引导。", s: "《孟子·尽心上》", e: "温和清晰的提示文案如春风化雨，减少用户焦虑。" },
  { w: "见微知著", p: "jiàn wēi zhī zhù", m: "见到事情的苗头，就能知道它的实质和发展趋势。", s: "《韩非子·说林上》", e: "从一条异常日志里见微知著，提前消除了隐患。" },
  { w: "潜移默化", p: "qián yí mò huà", m: "人的思想或习惯在不知不觉中受到影响而发生变化。", s: "北齐·颜之推《颜氏家训》", e: "每天抬眼读一句诗词，日久便能潜移默化。" },
  { w: "笃行致远", p: "dǔ xíng zhì yuǎn", m: "踏实专注地践行目标，方能行稳致远。", s: "《礼记·中庸》化用", e: "不追喧嚣热点，唯有笃行致远。" },
  { w: "化繁为简", p: "huà fán wéi jiǎn", m: "把繁杂冗长的流程或结构提炼得简洁明了。", s: "现代常用成语", e: "好的效率工具总能将高频操作化繁为简。" },
  { w: "相得益彰", p: "xiāng dé yì zhāng", m: "指两个人或两件事物互相配合，双方的能力和作用更能充分显示出来。", s: "《史记·伯夷列传》", e: "毛玻璃材质与深浅色壁纸相得益彰。" },
  { w: "切磋琢磨", p: "qiē cuō zhuó mó", m: "本指加工骨角玉石，比喻共同探讨研究、互相提高。", s: "《诗经·卫风·淇奥》", e: "社区开发者彼此切磋琢磨，插件质量不断提升。" },
  { w: "未雨绸缪", p: "wèi yǔ chóu móu", m: "趁着天没下雨先修缮房屋，比喻事先做好充分准备。", s: "《诗经·豳风·鸱鸮》", e: "为每个外部接口做好超时与离线兜底，正是未雨绸缪。" },
  { w: "豁然开朗", p: "huò rán kāi lǎng", m: "从狭窄幽暗突然变得宽敞明亮，也形容一下子领悟某个道理。", s: "晋·陶渊明《桃花源记》", e: "理清生命周期后，原先的卡顿问题豁然开朗。" },
  { w: "循序渐进", p: "xún xù jiàn jìn", m: "按照一定的步骤和次序逐步深入推进。", s: "《论语·宪问》朱熹注", e: "学习新框架应循序渐进，切忌急于求成。" },
  { w: "实事求是", p: "shí shì qiú shì", m: "从实际情况出发，不夸大不缩小，探求客观规律。", s: "《汉书·河间献王德传》", e: "排查性能瓶颈必须实事求是，用实测数据说话。" },
  { w: "宁静致远", p: "níng jìng zhì yuǎn", m: "心境平稳沉静，不为杂念所扰，才能实现远大抱负。", s: "三国·诸葛亮《诫子书》", e: "屏蔽无关弹窗干扰，方能宁静致远。" },
  { w: "融会贯通", p: "róng huì guàn tōng", m: "把各方面的知识或道理融合在一起，彻底理解掌握。", s: "宋·朱熹《朱子全书》", e: "将前端样式与系统接口融会贯通，体验浑然一体。" },
  { w: "言简意赅", p: "yán jiǎn yì gāi", m: "言语简练而意思完备。", s: "宋·张端义《贵耳集》", e: "小组件卡片寸土寸金，文案应当言简意赅。" }
];

const ICON_BOOK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>';
const ICON_COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';
const ICON_REFRESH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function dailyIndex(len) {
  const d = new Date();
  return (d.getFullYear() * 37 + (d.getMonth() + 1) * 13 + d.getDate()) % Math.max(1, len);
}

export function mount(el, ctx) {
  el.classList.add("w-quote");
  el.dataset.size = ctx.instance.size;

  const isPreview = Boolean(el.closest(".lib-prev-stage")) || String(ctx.instance?.id || "").startsWith("prev");
  const saved = ctx.getPluginConfig() || {};
  const cfg = {
    mode: ["poem", "quote", "idiom"].includes(saved.mode) ? saved.mode : "poem"
  };

  let poem = FALLBACK_POEMS[dailyIndex(FALLBACK_POEMS.length)];
  let quote = FALLBACK_QUOTES[dailyIndex(FALLBACK_QUOTES.length)];
  let idiomIdx = dailyIndex(IDIOMS.length);
  let idiomQuery = "";
  let loading = false;
  let copied = false;
  let copyTimer = null;
  let lastFetchMs = 0;
  let unmounted = false;
  const inflight = new Set();

  const root = document.createElement("div");
  root.className = "qt-wrap";
  el.prepend(root);

  function persist() {
    ctx.savePluginConfig({ mode: cfg.mode });
  }

  async function fetchJson(url) {
    const ctrl = new AbortController();
    inflight.add(ctrl);
    const tid = setTimeout(() => ctrl.abort(), 7000);
    try {
      const resp = await fetch(url, { signal: ctrl.signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.json();
    } finally {
      clearTimeout(tid);
      inflight.delete(ctrl);
    }
  }

  async function loadPoem(force = false) {
    if (isPreview) return;
    if (!force) {
      try {
        const raw = await ctx.readCache("quote_poem.json");
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.data?.content) {
            poem = parsed.data;
            if (Date.now() - (parsed.ts || 0) < REFRESH_TTL) {
              if (!unmounted) render();
              return;
            }
          }
        }
      } catch {}
    }
    loading = true;
    render();
    try {
      const json = await fetchJson("https://v2.jinrishici.com/one.json");
      const d = json?.data;
      if (d?.content) {
        poem = {
          content: String(d.content).trim(),
          title: String(d.origin?.title || "").trim(),
          dynasty: String(d.origin?.dynasty || "").replace(/代$/, "").trim(),
          author: String(d.origin?.author || "").trim(),
          lines: Array.isArray(d.origin?.content) ? d.origin.content.slice(0, 8) : [String(d.content)]
        };
        try { ctx.writeCache("quote_poem.json", JSON.stringify({ ts: Date.now(), data: poem })); } catch {}
      }
    } catch {
      if (force) {
        const curIdx = FALLBACK_POEMS.findIndex(x => x.content === poem.content);
        poem = FALLBACK_POEMS[(curIdx + 1) % FALLBACK_POEMS.length];
      }
    } finally {
      loading = false;
      if (!unmounted) render();
    }
  }

  async function loadQuote(force = false) {
    if (isPreview) return;
    if (!force) {
      try {
        const raw = await ctx.readCache("quote_hitokoto.json");
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.data?.text) {
            quote = parsed.data;
            if (Date.now() - (parsed.ts || 0) < REFRESH_TTL) {
              if (!unmounted) render();
              return;
            }
          }
        }
      } catch {}
    }
    loading = true;
    render();
    try {
      const json = await fetchJson("https://v1.hitokoto.cn/?encode=json");
      if (json?.hitokoto) {
        quote = {
          text: String(json.hitokoto).trim(),
          from: String(json.from || "").trim(),
          who: String(json.from_who || "").trim()
        };
        try { ctx.writeCache("quote_hitokoto.json", JSON.stringify({ ts: Date.now(), data: quote })); } catch {}
      } else {
        throw new Error("empty");
      }
    } catch {
      try {
        const json = await fetchJson("https://60s.viki.moe/v2/hitokoto");
        if (json?.data?.hitokoto) {
          quote = { text: String(json.data.hitokoto).trim(), from: "一言", who: "" };
          try { ctx.writeCache("quote_hitokoto.json", JSON.stringify({ ts: Date.now(), data: quote })); } catch {}
        } else {
          throw new Error("empty");
        }
      } catch {
        if (force) {
          const curIdx = FALLBACK_QUOTES.findIndex(x => x.text === quote.text);
          quote = FALLBACK_QUOTES[(curIdx + 1) % FALLBACK_QUOTES.length];
        }
      }
    } finally {
      loading = false;
      if (!unmounted) render();
    }
  }

  function currentIdiom() {
    if (idiomQuery) {
      const q = idiomQuery.trim();
      const found = IDIOMS.find(x => x.w.includes(q) || x.m.includes(q) || x.p.includes(q));
      if (found) return found;
    }
    return IDIOMS[idiomIdx % IDIOMS.length];
  }

  function currentCopyPayload() {
    if (cfg.mode === "poem") {
      const meta = [poem.dynasty, poem.author, poem.title ? `《${poem.title}》` : ""].filter(Boolean).join(" · ");
      return meta ? `${poem.content} —— ${meta}` : poem.content;
    }
    if (cfg.mode === "quote") {
      const meta = [quote.who, quote.from ? `《${quote.from}》` : ""].filter(Boolean).join(" ");
      return meta ? `${quote.text} —— ${meta}` : quote.text;
    }
    const idm = currentIdiom();
    return `${idm.w}（${idm.p}）：${idm.m}`;
  }

  function triggerCopy() {
    ctx.copyText?.(currentCopyPayload());
    copied = true;
    render();
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied = false;
      if (!unmounted) render();
    }, 1500);
  }

  function nextItem() {
    if (cfg.mode === "idiom") {
      idiomQuery = "";
      idiomIdx = (idiomIdx + 1) % IDIOMS.length;
      render();
      return;
    }
    const now = Date.now();
    if (now - lastFetchMs < 1200) return;
    lastFetchMs = now;
    if (cfg.mode === "poem") loadPoem(true);
    else loadQuote(true);
  }

  function render() {
    const sz = ctx.instance.size || "Medium";
    el.dataset.size = sz;
    const idm = currentIdiom();
    const modeLabel = cfg.mode === "poem" ? "古诗词" : cfg.mode === "quote" ? "一言" : "成语";

    let mainText = "";
    let subText = "";
    if (cfg.mode === "poem") {
      mainText = poem.content;
      subText = [poem.dynasty ? `[${poem.dynasty}]` : "", poem.author, poem.title ? `《${poem.title}》` : ""].filter(Boolean).join(" ");
    } else if (cfg.mode === "quote") {
      mainText = quote.text;
      subText = [quote.who, quote.from ? `《${quote.from}》` : ""].filter(Boolean).join(" · ") || "每日一言";
    } else {
      mainText = idm.w;
      subText = `${idm.p} · ${idm.m}`;
    }

    if (sz === "Slim") {
      root.innerHTML = `
        <div class="qt-slim" data-act="copy" title="点击复制">
          <div class="qt-slim-ic">${ICON_BOOK}</div>
          <div class="qt-slim-mid">
            <div class="qt-slim-txt">${esc(copied ? "已复制到剪贴板" : mainText)}</div>
            <div class="qt-slim-sub">${esc(subText)}</div>
          </div>
        </div>`;
      return;
    }

    if (sz === "Small") {
      root.innerHTML = `
        <div class="qt-head">
          <button type="button" class="qt-mode-pill" data-act="cycle-mode" title="切换诗词 / 一言 / 成语">${esc(modeLabel)}</button>
          <div class="qt-acts">
            <button type="button" class="qt-ico-btn${copied ? " is-ok" : ""}" data-act="copy" title="复制">${copied ? ICON_CHECK : ICON_COPY}</button>
            <button type="button" class="qt-ico-btn${loading ? " is-spin" : ""}" data-act="next" title="换一条">${ICON_REFRESH}</button>
          </div>
        </div>
        <div class="qt-sm-body" data-act="copy" title="点击复制">
          <div class="qt-sm-txt${cfg.mode === "idiom" ? " is-idiom" : ""}">${esc(mainText)}</div>
          <div class="qt-sm-sub">${esc(copied ? "已复制" : subText)}</div>
        </div>`;
      return;
    }

    if (sz === "Medium") {
      root.innerHTML = `
        <div class="qt-med">
          <div class="qt-bookmark" aria-hidden="true"></div>
          <div class="qt-med-main">
            <div class="qt-head">
              <div class="qt-tabs">
                <button type="button" class="qt-tab${cfg.mode === "poem" ? " is-on" : ""}" data-mode="poem">诗词</button>
                <button type="button" class="qt-tab${cfg.mode === "quote" ? " is-on" : ""}" data-mode="quote">一言</button>
                <button type="button" class="qt-tab${cfg.mode === "idiom" ? " is-on" : ""}" data-mode="idiom">成语</button>
              </div>
              <div class="qt-acts">
                <button type="button" class="qt-ico-btn${copied ? " is-ok" : ""}" data-act="copy" title="复制">${copied ? ICON_CHECK : ICON_COPY}</button>
                <button type="button" class="qt-ico-btn${loading ? " is-spin" : ""}" data-act="next" title="换一条">${ICON_REFRESH}</button>
              </div>
            </div>
            <div class="qt-med-text${cfg.mode === "idiom" ? " is-idiom" : ""}">${esc(mainText)}</div>
            <div class="qt-med-foot">${esc(copied ? "已复制到剪贴板" : subText)}</div>
          </div>
        </div>`;
      return;
    }

    // Large (312x312)
    let largeBody = "";
    if (cfg.mode === "poem") {
      const lines = Array.isArray(poem.lines) && poem.lines.length ? poem.lines : [poem.content];
      largeBody = `
        <div class="qt-lg-card">
          <div class="qt-lg-title">${esc(poem.title || "古诗词赏析")}</div>
          <div class="qt-lg-author">${esc([poem.dynasty ? `[${poem.dynasty}]` : "", poem.author].filter(Boolean).join(" "))}</div>
          <div class="qt-lg-lines">
            ${lines.slice(0, 6).map(line => `<p class="${line.includes(poem.content.slice(0, 4)) ? "is-hl" : ""}">${esc(line)}</p>`).join("")}
          </div>
        </div>`;
    } else if (cfg.mode === "quote") {
      largeBody = `
        <div class="qt-lg-card is-quote">
          <div class="qt-lg-quote">${esc(quote.text)}</div>
          <div class="qt-lg-author">${esc(subText)}</div>
        </div>`;
    } else {
      largeBody = `
        <div class="qt-lg-card is-idiom">
          <div class="qt-idiom-word">${esc(idm.w)}</div>
          <div class="qt-idiom-py">${esc(idm.p)}</div>
          <div class="qt-idiom-sec"><b>释义</b><span>${esc(idm.m)}</span></div>
          <div class="qt-idiom-sec"><b>出处</b><span>${esc(idm.s)}</span></div>
          <div class="qt-idiom-sec"><b>例句</b><span>${esc(idm.e)}</span></div>
        </div>
        <div class="qt-search-bar">
          <input type="text" class="qt-in" data-idiom-q value="${esc(idiomQuery)}" placeholder="搜索成语或释义关键词..." maxlength="12" />
        </div>`;
    }

    root.innerHTML = `
      <div class="qt-head lg">
        <div class="qt-tabs">
          <button type="button" class="qt-tab${cfg.mode === "poem" ? " is-on" : ""}" data-mode="poem">古诗词</button>
          <button type="button" class="qt-tab${cfg.mode === "quote" ? " is-on" : ""}" data-mode="quote">一言</button>
          <button type="button" class="qt-tab${cfg.mode === "idiom" ? " is-on" : ""}" data-mode="idiom">成语词典</button>
        </div>
        <div class="qt-acts">
          <button type="button" class="qt-ico-btn${copied ? " is-ok" : ""}" data-act="copy" title="复制内容">${copied ? ICON_CHECK : ICON_COPY}</button>
          <button type="button" class="qt-ico-btn${loading ? " is-spin" : ""}" data-act="next" title="换一条">${ICON_REFRESH}</button>
        </div>
      </div>
      <div class="qt-lg-body">${largeBody}</div>`;
  }

  function loadActive(force = false) {
    if (cfg.mode === "poem") loadPoem(force);
    else if (cfg.mode === "quote") loadQuote(force);
  }

  root.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    if (e.target.closest("input")) {
      e.stopPropagation();
      return;
    }
    const modeBtn = e.target.closest("[data-mode]");
    if (modeBtn) {
      e.stopPropagation();
      cfg.mode = modeBtn.dataset.mode;
      persist();
      render();
      loadActive(false);
      return;
    }
    const actEl = e.target.closest("[data-act]");
    if (!actEl) return;
    e.stopPropagation();
    const act = actEl.dataset.act;
    if (act === "cycle-mode") {
      const order = ["poem", "quote", "idiom"];
      cfg.mode = order[(order.indexOf(cfg.mode) + 1) % order.length];
      persist();
      render();
      loadActive(false);
    } else if (act === "copy") {
      triggerCopy();
    } else if (act === "next") {
      nextItem();
    }
  });

  root.addEventListener("input", e => {
    if (ctx.isEditing?.()) return;
    if (e.target.matches("[data-idiom-q]")) {
      idiomQuery = e.target.value;
      const card = root.querySelector(".qt-lg-card.is-idiom");
      if (card) {
        const idm = currentIdiom();
        card.innerHTML = `
          <div class="qt-idiom-word">${esc(idm.w)}</div>
          <div class="qt-idiom-py">${esc(idm.p)}</div>
          <div class="qt-idiom-sec"><b>释义</b><span>${esc(idm.m)}</span></div>
          <div class="qt-idiom-sec"><b>出处</b><span>${esc(idm.s)}</span></div>
          <div class="qt-idiom-sec"><b>例句</b><span>${esc(idm.e)}</span></div>`;
      }
    }
  });

  render();
  if (!isPreview) {
    loadActive(false);
  }

  const cancelRefresh = isPreview ? null : ctx.setVisibleInterval(() => {
    if (document.body.classList.contains("paused")) return;
    loadActive(false);
  }, REFRESH_TTL);

  return {
    onConfigUpdated(next) {
      if (!next.mode || next.mode === cfg.mode) return;
      cfg.mode = next.mode;
      loadActive(false); render();
    },
    onResize() {
      render();
    },
    unmount() {
      unmounted = true;
      cancelRefresh?.();
      if (copyTimer) clearTimeout(copyTimer);
      for (const ctrl of inflight) {
        try { ctrl.abort(); } catch {}
      }
      inflight.clear();
      el.classList.remove("w-quote");
      root.remove();
    }
  };
}
