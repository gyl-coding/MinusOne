// 极客工具箱插件：强密码生成(离线) + 纯前端 SVG 二维码(离线) + 简繁/编码/翻译 + 公网IP/短链(按需触发)

const ICON_KEY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="4.5"/><path d="M21 2l-9.6 9.6"/><path d="M15.5 7.5l3 3L22 7l-3-3"/></svg>';
const ICON_QR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM17 17h4v4M14 21h3"/></svg>';
const ICON_TXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8l6 6"/><path d="M4 14l6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="M22 22l-5-10-5 10"/><path d="M14 18h6"/></svg>';
const ICON_NET = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18"/></svg>';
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

// ---------- 1. 强密码生成器（CSPRNG 纯离线） ----------
function generatePassword(len, opts) {
  let pool = "";
  const groups = [];
  if (opts.upper) { pool += "ABCDEFGHJKLMNPQRSTUVWXYZ"; groups.push("ABCDEFGHJKLMNPQRSTUVWXYZ"); }
  if (opts.lower) { pool += "abcdefghijkmnopqrstuvwxyz"; groups.push("abcdefghijkmnopqrstuvwxyz"); }
  if (opts.num) { pool += "23456789"; groups.push("23456789"); }
  if (opts.sym) { pool += "!@#$%^&*-_+=?"; groups.push("!@#$%^&*-_+=?"); }
  if (!pool) { pool = "abcdefghijkmnopqrstuvwxyz23456789"; groups.push(pool); }
  const n = Math.max(8, Math.min(32, Number(len) || 16));
  const rnd = new Uint32Array(n + groups.length);
  crypto.getRandomValues(rnd);
  const chars = [];
  for (let i = 0; i < groups.length && chars.length < n; i++) {
    chars.push(groups[i][rnd[i] % groups[i].length]);
  }
  for (let i = chars.length; i < n; i++) {
    chars.push(pool[rnd[i] % pool.length]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rnd[i] % (i + 1);
    const t = chars[i];
    chars[i] = chars[j];
    chars[j] = t;
  }
  return chars.join("");
}

function passwordStrength(pwd, opts) {
  const kinds = [opts.upper, opts.lower, opts.num, opts.sym].filter(Boolean).length;
  const score = (pwd.length >= 16 ? 2 : pwd.length >= 12 ? 1 : 0) + (kinds >= 3 ? 2 : kinds >= 2 ? 1 : 0);
  if (score >= 4) return { label: "极强", cls: "s-hi", pct: 100 };
  if (score >= 2) return { label: "较强", cls: "s-mid", pct: 68 };
  return { label: "一般", cls: "s-lo", pct: 38 };
}

// ---------- 2. 纯前端零依赖 ISO/IEC 18004 QR Code (Version 1-6, ECC Level L, Byte Mode) ----------
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsPoly(ecLen) {
  let p = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(p.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < p.length; j++) {
      next[j] ^= p[j];
      next[j + 1] ^= gfMul(p[j], factor);
    }
    p = next;
  }
  return p;
}

function rsEncode(data, ecLen) {
  const gen = rsPoly(ecLen);
  const out = new Uint8Array(data.length + ecLen);
  out.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = out[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        out[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return out.slice(data.length);
}

// [version, size, totalDataBytes, ecBytesPerBlock, blocks, alignCenter]
const QR_SPECS = [
  [1, 21, 19, 7, 1, 0],
  [2, 25, 34, 10, 1, 18],
  [3, 29, 55, 15, 1, 22],
  [4, 33, 80, 20, 1, 26],
  [5, 37, 108, 26, 1, 30],
  [6, 41, 136, 18, 2, 34]
];

function buildQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || "https://github.com/gyl-coding/MinusOne"));
  const spec = QR_SPECS.find(s => bytes.length <= s[2] - 2);
  if (!spec) return null;
  const [, size, totalData, ecPerBlock, blocks, alignPos] = spec;

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = totalData * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const pads = [0xec, 0x11];
  let pi = 0;
  while (bits.length < maxBits) {
    pushBits(pads[pi++ & 1], 8);
  }

  const dataBytes = new Uint8Array(totalData);
  for (let i = 0; i < totalData; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
    dataBytes[i] = v;
  }

  const perBlock = totalData / blocks;
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < blocks; b++) {
    const slice = dataBytes.slice(b * perBlock, (b + 1) * perBlock);
    dataBlocks.push(slice);
    ecBlocks.push(rsEncode(slice, ecPerBlock));
  }

  const codewords = [];
  for (let i = 0; i < perBlock; i++) {
    for (let b = 0; b < blocks; b++) codewords.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (let b = 0; b < blocks; b++) codewords.push(ecBlocks[b][i]);
  }

  const mat = Array.from({ length: size }, () => new Int8Array(size));
  const used = Array.from({ length: size }, () => new Uint8Array(size));

  const setMod = (r, c, val) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    mat[r][c] = val ? 1 : 0;
    used[r][c] = 1;
  };

  const drawFinder = (r0, c0) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        setMod(r0 + r, c0 + c, inBox && (onBorder || inCore));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  if (alignPos > 0) {
    for (let r = -2; r <= 2; r++) {
      for (let c = -2; c <= 2; c++) {
        const dark = Math.max(Math.abs(r), Math.abs(c)) !== 1;
        setMod(alignPos + r, alignPos + c, dark);
      }
    }
  }

  for (let i = 8; i < size - 8; i++) {
    setMod(6, i, (i & 1) === 0);
    setMod(i, 6, (i & 1) === 0);
  }
  setMod(size - 8, 8, 1); // Dark module

  // Reserve format info cells
  for (let i = 0; i < 9; i++) {
    if (!used[8][i]) used[8][i] = 1;
    if (!used[i][8]) used[i][8] = 1;
  }
  for (let i = 0; i < 8; i++) {
    used[8][size - 1 - i] = 1;
    used[size - 1 - i][8] = 1;
  }

  // Place data bits with mask 0 ((r + c) % 2 === 0)
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < size; i++) {
      const r = upward ? size - 1 - i : i;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (used[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
        }
        bitIdx++;
        if (((r + c) & 1) === 0) bit ^= 1;
        mat[r][c] = bit;
      }
    }
    upward = !upward;
  }

  // Format info for ECC Level L (01) + Mask 0 (000) => 0x77C4
  const fmtBits = 0x77c4;
  const bitAt = i => (fmtBits >> (14 - i)) & 1;
  const topLeftCoords = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  for (let i = 0; i < 15; i++) {
    const [r, c] = topLeftCoords[i];
    mat[r][c] = bitAt(i);
  }
  for (let i = 0; i < 7; i++) mat[size - 1 - i][8] = bitAt(i);
  for (let i = 0; i < 8; i++) mat[8][size - 8 + i] = bitAt(7 + i);

  return mat;
}

function renderQrSvg(text) {
  const mat = buildQrMatrix(text);
  if (!mat) return '<div class="qtl-qr-err">文本超过 134 字节上限</div>';
  const n = mat.length;
  const pad = 2;
  const vb = n + pad * 2;
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (mat[r][c]) d += `M${c + pad},${r + pad}h1v1h-1z`;
    }
  }
  return `<svg class="qtl-qr-svg" viewBox="0 0 ${vb} ${vb}" shape-rendering="crispEdges"><rect width="${vb}" height="${vb}" rx="2" fill="#ffffff"/><path d="${d}" fill="#111114"/></svg>`;
}

// ---------- 3. 离线简繁转换表（高频常用字） ----------
const SIMP_STR = "万与专业丛东丝丢两严丧个临为丽举么义乌乐乔习乡书买乱争于亏云亚产亩亲亿仅从仑仓仪们价众优伙会伞伟传伤伦伪伫体余佣佩佳使例供侠侦侧侨侪依侦侧侵便促俄俊俗保信俩修俯俱仓个倍倒候借倦值倾假伟偏做停健偶偷偿储催傲傻像僚僧儒优儿允元兄充兆先光克免兑党兰关兴兹养兼兽内冈册再写军农冠冬冯冰冲决况冷净凄准凉凌减凑凝几凡凤凭凯出击函凿刀分切刑划列刘则刚创初删判刨利别刮到制刷券刹刺刻剂剃削前剐剑剔剖剥剧剩剪副割劝办功加务劣动助努劫励劲劳势勃勇勉勋勒勘勤劝匀包匆汇匮区医华协单卖卢卫却卷厂厅历厉压厌厕厢厦厨去县参双发变叙叠叶号叹叽吓吕吗吨听启吴呐吸吹吻吼呀呆呈告员鸣咏呢周味呵呼命咀咆咖咨咬咳咸咽哀品哄哇哈响哑哗哟哥哨哩哭哲哺哼唆唇唉唐唤唬售唯唱唾商啊问启善喇喊喜喝喧喻丧乔单营嘴嘻嘿器喷吓严四回因团园困围固国图圆圈圣在场坏块坚坛坝坞坟坠坡坤坦坪垂型垒垢垦垫垮埃埋城域培基堂堆堕堡堤堪堰报塑塔涂塞填境增墨壁压壮声壳壶处备复夏夕外多夜够大天太夫央失头夷夸夹夺奖套奥女奴奶奸好如妇妈妖妙妥妨妹妻姆姐姑姓委姚姜威娃娄娇娘娜娱娶婆婉婚婴婶媒嫁嫌嫩子孔孕字存孙孝孟季孤学孩宁它宇守安宋完宏宗官定宛宜宝实宠审客宣室宪宫宰害宴宵家容宽宾宿寂寄密富寒寓寝察寡实寸对寻导寿将尊小少尔尘尚尝尤尧就尸尺尼尽尾局层居屈届屋屎屏屑展属屠屡履山岁岂岗岛岩岭岳岸峡峰峻崇崎崔崖崩嵌巍川州巡巢工左巧巨差己已巴巷币师希帐帕帖帘帝带帧席帮常帽幅幕干平年并幸广庄庆庇床序库应底店庙府庞废度座庭康庸廉廊廓延廷建开异弃弄弊式引弘张弥弦弯弱弹强归当录形彩彬彭影彻彼往征径待很律徐徒得徘徊微德心必忆忌忍志忘忙忠忧快念忽态怎怒怕怜思怠急怨总恒恋恳恶恼悄悦悬悯悲情惊惠惧惨惩惫惭惯想惹愁愈愉意愚感愧慈态慕慢慧慰慷憋懒懂应戈戏成我戒战截户房所扁扇手才扎扑扒打扔托扛扣执扩扫扬扭扮扯扰扳扶批找承技抄把抑抓投抗折抚抛抠抢护报披抬抱抵抹押抽拂担拆拉拌拍拐拒拓拔拖拘拙招拜拟拢拣拥拦拧拨择括拭拯拱拳拷拼拾拿持挂指按挎挑挖挚挛挝挠挡挣挤挥挪振挺挽捂捆捉捍捎捏捐捕捞损捡换捣捧据捶捷捻掀掂授掉掌掏掐排掖掘掠探接控推掩措掬掰掷掸掺揉描提插揖握揣揩揪揭援揽搀搁搂搅搏搓搜搞搬搭携摄摆摇摊摔摘摧摩摸撑撒撕撞撤撩撬播撮撰撵撼擂擅操擎擒擦攀攒支收改攻放政故效敌敏救教敛敝敞敢散敦敬数敲整敷文斋斑斗料斜斤斥断斯新方施旁旅旋族旗无既日旦旧旨早旬旭旺昂昆昌明昏易昔星映春昨昭是显晃晋晒晓晕晚晨普景晰晴晶智暂暑暖暗暮暴曦曲更书曼曾替最月有朋服朗望朝期木未末本术朱朴机杀杂权杆杉李杏材村束条来杨杭杯杰松板极构析枕林枚果枝枢枣枪枫架枯柜柠查柬柱柳柴标栈栋栏树栖样根格栽桂桃框案桌桐桑桓桥桦桨桩梦梧梨梭梯械梳检棉棋棍棒棕棘棚森棱棵棺椅植椎椒椰椭椿杨楼概榄榆槽樊樟模横樱橡橱檀欣款歇歌止正此步武歧歪岁历归歹死歼残殇殊殖殴段杀壳毁殿每毒比毕毛毫氏民气氢氧氨氮氯水永汁求汇汉汗汝江池污汤汪汹汽沃沈沉沐沙沛沟没沥沦沧沪沫沮河沸油治沼沾沿泄泉泊法泛泡波泣泥注泪泰泳泽洁洋洒洗洛洞津洪洲活洼洽派流浅浆浇浊测济浑浓浙浚浦浩浪浮浴海浸涂消涉涌涎涛涝涟涡涣涤润涧涨涩渊渐渔渗渠渡渣渤温测港游渺湃湖湘湛湾湿溃溅溉源溜溢溪溯溶溺满滤滥滨滩滴漂漆漏演漠漫漱涨渐洁潘潜潮泽澄澈澎澜澡澳激濒瀑灌火灭灯灰灵灶灼灾灿炉炊炎炒炕炫炭炮炸点炼炽烂烈烘烦烧烫热烹烽焦焰然煌煎煞煤照煮煽熊熏熔熙熟燃燕燥爆爪爬爱爵父爷爸爽片版牌牙牛牡牢牧物牲牵特牺犀犬犯状犹狂狈狐狗狠独狭狮狱狸狼猎猛猜猪猫献猴猩猾猿狱玄率玉王玖玛玩玫环现玲玻珊珍珠班现球理琉琐琢琳琴琼瑞瑟瑰瑶璃瓜瓢瓦瓶瓷甘甚甜生甥用甩田由甲申电男甸画畅界畏畔留畜略番疆疏疑疗疫疯疲疼疾病症痊痒痕痛痢痪痰痴痹瘟瘤瘦瘫瘾癌登白百的皆皇皮皱盈益盏盐监盒盔盖盗盘盛盟目盲直相盼盾省眉看真眠眼着睁睛睡督睦瞄瞎瞒瞧矛矣知短矮矫石矿码砂砌砍研砖砚破砸砾础硅硕硝硫硬确硼碎碗碟碧碰碳碴磁磨磷礁示礼社祖祝神祥票祭禁禄禅福离禽禾秀私秋种科秒秘租秤秦秧秩积称移稀程稍税稚稠稳稿稻稼稽穆穗穴究穷空穿突窃窄窍窑窒窗窝窥立竖站竞竟章童竭端竹竿笑笔笋笛符笨第笼等筋筑筒答策筛筝筹签简算管箭箱篇篓篷篮篱籍米类粉粒粗粘粟粥粮粹精糊糕糖糟糠系素索紧紫累繁纠红纤约级纪纬纯纱纲纳纵纷纸纹纺纽线练组绅细织终绊绍经绑绒结绕绘给绚络绝绞统绢绣继绩绪续绰绳维绵综绿缀缅缆缉缎缓缔缕编缘缚缝缠缩缴网罗罚罢罩罪置署羊美羞群羹羽翁翅翔翘翠翼耀老考者而耍耐耕耗耳耸耻耽耿聊聋职联聘聚聪肃肆肉肌肋肖肘肚肛肝肠股肢肤肥肩肯育肺肾肿胀胁胃胆背胎胖胚胜胞胡脉脊脏脐脑脓脚脱脸腊腐腔腕腥腮腰腹腾腿膏肤膨膳臀臣自臭至致臼舅与兴举旧舌舍舒舞舟航般舰舱船良色艳艺艾节芋芒芜芦芬芭花芳芹芽苇苍苏苑苔苗苛苞苟若苦英苹范茄茅茎茧荐草荒荣药荷茶草荆荐荒荡荣荤荧荫药荷莓莫莱莲获莹莺莽菇菊菌菜菠菩菱菲萌萎萝萤营萧萨落著葛葡董葫芦葬葱葵蒂蒋蒙蒜蒲蒸蓄蓉盖蓑蓝蓟蓬蔑蔓蔗蔚蔡蔬蔽蕉蕊蕴蕾薄薪薯藏艺藤药藩藻蘑芦苏苹范茎茶草荐荒荡荣荤荧荫药荷莓莫莱莲获莹莺莽菇菊菌菜菠菩菱菲萌萎萝萤营萧萨落著葛葡董葫芦葬葱葵蒂蒋蒙蒜蒲蒸蓄蓉盖蓑蓝蓟蓬蔑蔓蔗蔚蔡蔬蔽蕉蕊蕴蕾薄薪薯藏虎虏虐虑虚虫虹虽虾蚀蚁蚂蚊蚕蛋蛙蛛蛤蛮蛰蛾蜂蜗蝉蜡蝇蝎蟹蠕血行街衡衣补表衫衬衰衷袋袍袖被袭裁裂装裕裤裙裸裹褐褒襟西要覆见观规觅视览觉角解触言誉警计订认讥讨让训议讯记讲讳讶许论讼讽设访诀证评诅识诈诉诊词译试诗诚话诞诡询诣该详语误诱诲说诵请诸诺读课谁调谅谈谊谋谍谎谐谓谚谜谢谣谦谨谱谭警譬谷豆象豪猪貌贝贞负贡财责贤败账货质贩贪贫贬购贮贯贱贴贵贷贸费贺贼贾贿赁赂赃资赊赋赌赎赏赐赔赖赘赚赛赞赠赢赤赫走赴赵赶起趁超越趋趟趣足跃跋跌跑距跟跨跪路跳踏踩踢踪蹲躁身躲车轧轨轩转轮软轰轴轻载轿较辅辆辈辉辑输辐辖辕辛辞辨辩农迅迎近返还这进远违连迟追退送适逃逆选逊透逐递途逗通逛逝速造逢逻逼逾遇遍道遗遥遭遮遵避邀迈还那邦邪邮邻郁郊郎郑部郭都鄂乡鄙配酒酬酷酸醉醒采释里重野量金针钉钓钙钝钞钟钠钢钥钦钩钮钱钳钻钾铁铃铅铆铜铝铡铣铭铬铲银铸铺链销锁锄锅锈锋锌锐错锚锡锣锤锥锦锨锭键锯锰错钱锦锡错锣锤锥锦锭键锯锰镇镊镜镣长门闪闭问闯闰闲间闷闸闹闺闻闽阀阁阅阉阎阐阔队防阳阴阵阶阻阿附际陆陈陋陌降限陕院除险陪陵陶陷隅隆随隐隔障隶难雀雁雄雅集雇雌雏雕雨雪雯雳零雷雾需震霉霍霜霞露霸霹青静非靠面革靴靶鞋鞍鞠韦韧韩音韵页顶项顺须顽顾顿颁颂预颅领颇颈颊频颓颖颗题颜额风飘飙飞食饥饭饮饰饱饲饵饶饺饼饿馁馆馋首香马驭驯驰驱驳驴驶驷驸驹驻驼驾驿骂骄骆骇验骏骑骗骚骤骨高鬓斗闹郁鬼魁魂魄魅魔鱼鲁鲜鲤鲫鲸鳄鸟鸡鸣鸥鸦鸭鸯鸳鸵鸽鸿鹅鹊鹏鹤鹰鹿麦麻黄黎黑默鼓鼠鼻齐齿龄龙龟";
const TRAD_STR = "萬與專業叢東絲丟兩嚴喪個臨為麗舉麼義烏樂喬習鄉書買亂爭於虧雲亞產畝親億僅從侖倉儀們價眾優夥會傘偉傳傷倫偽佇體餘傭佩佳使例供俠偵側僑儕依偵側侵便促俄俊俗保信倆修俯俱倉個倍倒候借倦值傾假偉偏做停健偶偷償儲催傲傻像僚僧儒優兒允元兄充兆先光克免兌黨蘭關興茲養兼獸內岡冊再寫軍農冠冬馮冰衝決況冷淨淒準涼凌減湊凝幾凡鳳憑凱出擊函鑿刀分切刑劃列劉則剛創初刪判刨利別刮到製刷券剎刺刻劑剃削前剮劍剔剖剝劇剩剪副割勸辦功加務劣動助努劫勵勁勞勢勃勇勉勳勒勘勤勸勻包匆匯匱區醫華協單賣盧衛卻卷廠廳歷厲壓厭廁廂廈廚去縣參雙發變敘疊葉號嘆嘰嚇呂嗎噸聽啟吳吶吸吹吻吼呀呆呈告員鳴詠呢周味呵呼命咀咆咖咨咬咳鹹咽哀品哄哇哈響啞嘩喲哥哨哩哭哲哺哼唆唇唉唐喚唬售唯唱唾商啊問啟善喇喊喜喝喧喻喪喬單營嘴嘻嘿器噴嚇嚴四回因團園困圍固國圖圓圈聖在場壞塊堅壇壩塢墳墜坡坤坦坪垂型壘垢墾墊垮埃埋城域培基堂堆墮堡堤堪堰報塑塔塗塞填境增墨壁壓壯聲殼壺處備復夏夕外多夜夠大天太夫央失頭夷誇夾奪獎套奧女奴奶奸好如婦媽妖妙妥妨妹妻姆姐姑姓委姚姜威娃婁嬌娘娜娛娶婆婉婚嬰嬸媒嫁嫌嫩子孔孕字存孫孝孟季孤學孩寧它宇守安宋完宏宗官定宛宜寶實寵審客宣室憲宮宰害宴宵家容寬賓宿寂寄密富寒寓寢察寡實寸對尋導壽將尊小少爾塵尚嘗尤堯就屍尺尼盡尾局層居屈屆屋屎屏屑展屬屠屢履山歲豈崗島岩嶺岳岸峽峰峻崇崎崔崖崩嵌巍川州巡巢工左巧巨差己已巴巷幣師希帳帕帖簾帝帶幀席幫常帽幅幕干平年並幸廣莊慶庇床序庫應底店廟府龐廢度座庭康庸廉廊廓延廷建開異棄弄弊式引弘張彌弦彎弱彈強歸當錄形彩彬彭影徹彼往征徑待很律徐徒得徘徊微德心必憶忌忍志忘忙忠憂快念忽態怎怒怕憐思怠急怨總恆戀懇惡惱悄悅懸憫悲情驚惠懼慘懲憊慚慣想惹愁愈愉意愚感愧慈態慕慢慧慰慷憋懶懂應戈戲成我戒戰截戶房所扁扇手才扎撲扒打扔托扛扣執擴掃揚扭扮扯擾扳扶批找承技抄把抑抓投抗折撫拋摳搶護報披抬抱抵抹押抽拂擔拆拉拌拍拐拒拓拔拖拘拙招拜擬攏揀擁攔擰撥擇括拭拯拱拳拷拼拾拿持掛指按挎挑挖摯攣撾撓擋掙擠揮挪振挺挽捂捆捉捍捎捏捐捕撈損撿換搗捧據捶捷掀掂授掉掌掏掐排掖掘掠探接控推掩措掬掰擲撣摻揉描提插揖握揣揩揪揭援攬攙擱摟攪搏搓搜搞搬搭攜攝擺搖攤摔摘摧摩摸撐撒撕撞撤撩撬播撮撰攆撼擂擅操擎擒擦攀攢支收改攻放政故效敵敏救教斂敝敞敢散敦敬數敲整敷文齋斑斗料斜斤斥斷斯新方施旁旅旋族旗無既日旦舊旨早旬旭旺昂昆昌明昏易昔星映春昨昭是顯晃晉曬曉暈晚晨普景晰晴晶智暫暑暖暗暮暴曦曲更書曼曾替最月有朋服朗望朝期木未末本術朱朴機殺雜權桿杉李杏材村束條來楊杭杯傑松板極構析枕林枚果枝樞棗槍楓架枯櫃檸查柬柱柳柴標棧棟欄樹棲樣根格栽桂桃框案桌桐桑桓橋樺槳樁夢梧梨梭梯械梳檢棉棋棍棒棕棘棚森棱棵棺椅植椎椒椰橢椿楊樓概欖榆槽樊樟模橫櫻橡櫥檀欣款歇歌止正此步武歧歪歲歷歸歹死殲殘殤殊殖毆段殺殼毀殿每毒比畢毛毫氏民氣氫氧氨氮氯水永汁求匯漢汗汝江池污湯汪洶汽沃沈沉沐沙沛溝沒瀝淪滄滬沫沮河沸油治沼沾沿泄泉泊法泛泡波泣泥注淚泰泳澤潔洋灑洗洛洞津洪洲活窪洽派流淺漿澆濁測濟渾濃浙浚浦浩浪浮浴海浸塗消涉湧涎濤澇漣渦渙滌潤澗漲澀淵漸漁滲渠渡渣渤溫測港遊渺湃湖湘湛灣濕潰濺溉源溜溢溪溯溶溺滿濾濫濱灘滴漂漆漏演漠漫漱漲漸潔潘潛潮澤澄澈澎瀾澡澳激瀕瀑灌火滅燈灰靈灶灼災燦爐炊炎炒炕炫炭炮炸點煉熾爛烈烘煩燒燙熱烹烽焦焰然煌煎煞煤照煮煽熊熏熔熙熟燃燕燥爆爪爬愛爵父爺爸爽片版牌牙牛牡牢牧物牲牽特犧犀犬犯狀猶狂狽狐狗狠獨狹獅獄狸狼獵猛猜豬貓獻猴猩猾猿獄玄率玉王玖瑪玩玫環現玲玻珊珍珠班現球理琉瑣琢琳琴瓊瑞瑟瑰瑤璃瓜瓢瓦瓶瓷甘甚甜生甥用甩田由甲申電男甸畫暢界畏畔留畜略番疆疏疑療疫瘋疲疼疾病症痊癢痕痛痢瘓痰痴痺瘟瘤瘦癱癮癌登白百的皆皇皮皺盈益盞鹽監盒盔蓋盜盤盛盟目盲直相盼盾省眉看真眠眼著睜睛睡督睦瞄瞎瞞瞧矛矣知短矮矯石礦碼砂砌砍研磚硯破砸礫礎硅碩硝硫硬確硼碎碗碟碧碰碳碴磁磨磷礁示禮社祖祝神祥票祭禁祿禪福離禽禾秀私秋種科秒秘租秤秦秧秩積稱移稀程稍稅稚稠穩稿稻稼稽穆穗穴究窮空穿突竊窄竅窯窒窗窩窺立豎站競竟章童竭端竹竿笑筆筍笛符笨第籠等筋築筒答策篩箏籌簽簡算管箭箱篇簍篷籃籬籍米類粉粒粗粘粟粥糧粹精糊糕糖糟糠系素索緊紫累繁糾紅纖約級紀緯純紗綱納縱紛紙紋紡紐線練組紳細織終絆紹經綁絨結繞繪給絢絡絕絞統絹繡繼績緒續綽繩維綿綜綠綴緬纜緝緞緩締縷編緣縛縫纏縮繳網羅罰罷罩罪置署羊美羞群羹羽翁翅翔翹翠翼耀老考者而耍耐耕耗耳聳恥耽耿聊聾職聯聘聚聰肅肆肉肌肋肖肘肚肛肝腸股肢膚肥肩肯育肺腎腫脹脅胃膽背胎胖胚勝胞胡脈脊臟臍腦膿腳脫臉臘腐腔腕腥腮腰腹騰腿膏膚膨膳臀臣自臭至致臼舅與興舉舊舌舍舒舞舟航般艦艙船良色艷藝艾節芋芒蕪蘆芬芭花芳芹芽葦蒼蘇苑苔苗苛苞苟若苦英蘋範茄茅莖繭薦草荒榮藥荷茶草荊薦荒蕩榮葷熒蔭藥荷莓莫萊蓮獲瑩鶯莽菇菊菌菜菠菩菱菲萌萎蘿螢營蕭薩落著葛葡董葫蘆葬蔥葵蒂蔣蒙蒜蒲蒸蓄蓉蓋蓑藍薊蓬蔑蔓蔗蔚蔡蔬蔽蕉蕊蘊蕾薄薪薯藏藝藤藥藩藻蘑蘆蘇蘋範莖茶草薦荒蕩榮葷熒蔭藥荷莓莫萊蓮獲瑩鶯莽菇菊菌菜菠菩菱菲萌萎蘿螢營蕭薩落著葛葡董葫蘆葬蔥葵蒂蔣蒙蒜蒲蒸蓄蓉蓋蓑藍薊蓬蔑蔓蔗蔚蔡蔬蔽蕉蕊蘊蕾薄薪薯藏虎虜虐慮虛蟲虹雖蝦蝕蟻螞蚊蠶蛋蛙蛛蛤蠻蟄蛾蜂蝸蟬蠟蠅蠍蟹蠕血行街衡衣補表衫襯衰衷袋袍袖被襲裁裂裝裕褲裙裸裹褐褒襟西要覆見觀規覓視覽覺角解觸言譽警計訂認譏討讓訓議訊記講諱訝許論訟諷設訪訣證評詛識詐訴診詞譯試詩誠話誕詭詢詣該詳語誤誘誨說誦請諸諾讀課誰調諒談誼謀諜謊諧謂諺謎謝謠謙謹譜譚警譬谷豆象豪豬貌貝貞負貢財責賢敗賬貨質販貪貧貶購貯貫賤貼貴貸貿費賀賊賈賄賃賂贓資賒賦賭贖賞賜賠賴贅賺賽贊贈贏赤赫走赴趙趕起趁超越趨趟趣足躍跋跌跑距跟跨跪路跳踏踩踢蹤蹲躁身躲車軋軌軒轉輪軟轟軸輕載轎較輔輛輩輝輯輸輻轄轅辛辭辨辯農迅迎近返還這進遠違連遲追退送適逃逆選遜透逐遞途逗通逛逝速造逢邏逼逾遇遍道遺遙遭遮遵避邀邁還那邦邪郵鄰郁郊郎鄭部郭都鄂鄉鄙配酒酬酷酸醉醒采釋里重野量金針釘釣鈣鈍鈔鐘鈉鋼鑰欽鉤鈕錢鉗鑽鉀鐵鈴鉛鉚銅鋁鍘銑銘鉻鏟銀鑄鋪鏈銷鎖鋤鍋鏽鋒鋅銳錯錨錫鑼錘錐錦鍁錠鍵鋸錳錯錢錦錫錯鑼錘錐錦錠鍵鋸錳鎮鑷鏡鐐長門閃閉問闖閏閒間悶閘鬧閨聞閩閥閣閱閹閻闡闊隊防陽陰陣階阻阿附際陸陳陋陌降限陝院除險陪陵陶陷隅隆隨隱隔障隸難雀雁雄雅集雇雌雛雕雨雪雯靂零雷霧需震霉霍霜霞露霸霹青靜非靠面革靴靶鞋鞍鞠韋韌韓音韻頁頂項順須頑顧頓頒頌預顱領頗頸頰頻頹穎顆題顏額風飄飆飛食飢飯飲飾飽飼餌饒餃餅餓餒館饞首香馬馭馴馳驅駁驢駛駟駙駒駐駝駕驛罵驕駱駭驗駿騎騙騷驟骨高鬢鬥鬧郁鬼魁魂魄魅魔魚魯鮮鯉鯽鯨鱷鳥雞鳴鷗鴉鴨鴦鴛鴕鴿鴻鵝鵲鵬鶴鷹鹿麥麻黃黎黑默鼓鼠鼻齊齒齡龍龜";

const S2T = new Map();
const T2S = new Map();
(() => {
  const n = Math.min(SIMP_STR.length, TRAD_STR.length);
  for (let i = 0; i < n; i++) {
    const s = SIMP_STR[i];
    const t = TRAD_STR[i];
    if (s !== t) {
      if (!S2T.has(s)) S2T.set(s, t);
      if (!T2S.has(t)) T2S.set(t, s);
    }
  }
})();

function convertChinese(text, toTrad) {
  const map = toTrad ? S2T : T2S;
  let out = "";
  for (const ch of String(text || "")) out += map.get(ch) || ch;
  return out;
}

function encodeBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function decodeBase64Utf8(b64) {
  const bin = atob(b64.trim());
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function mount(el, ctx) {
  el.classList.add("w-qtool");
  el.dataset.size = ctx.instance.size;

  const isPreview = Boolean(el.closest(".lib-prev-stage")) || String(ctx.instance?.id || "").startsWith("prev");
  const saved = ctx.getPluginConfig() || {};
  const cfg = {
    tab: ["qr", "pwd", "text", "net"].includes(saved.tab) ? saved.tab : "pwd",
    pwdLen: Math.max(8, Math.min(32, Number(saved.pwdLen) || 16)),
    upper: saved.upper !== false,
    lower: saved.lower !== false,
    num: saved.num !== false,
    sym: saved.sym !== false,
    qrText: typeof saved.qrText === "string" && saved.qrText ? saved.qrText : "https://github.com/gyl-coding/MinusOne"
  };

  let curPwd = generatePassword(cfg.pwdLen, cfg);
  let textInput = "Hello MinusOne 桌面负一屏";
  let textOutput = "";
  let textBusy = false;
  let ipInfo = { ip: "点击查询", geo: "按需 HTTPS 查询" };
  let ipBusy = false;
  let shortIn = "";
  let shortOut = "";
  let shortBusy = false;
  let copiedHint = "";
  let copyTimer = null;
  let unmounted = false;
  const inflight = new Set();

  const root = document.createElement("div");
  root.className = "qtl-wrap";
  el.prepend(root);

  function persist() {
    ctx.savePluginConfig(cfg);
  }

  function flashCopy(text, label = "已复制") {
    if (!text) return;
    ctx.copyText?.(text);
    copiedHint = label;
    render();
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copiedHint = "";
      if (!unmounted) render();
    }, 1500);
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

  async function queryIp() {
    if (isPreview || ipBusy) return;
    ipBusy = true;
    render();
    try {
      const json = await fetchJson("https://api.ip.sb/geoip");
      if (json?.ip) {
        ipInfo = {
          ip: String(json.ip),
          geo: [json.country, json.city, json.isp || json.organization].filter(Boolean).join(" · ") || "公网地址"
        };
        try { ctx.writeCache("ip.json", JSON.stringify({ ts: Date.now(), data: ipInfo })); } catch {}
      } else {
        throw new Error("bad ip");
      }
    } catch {
      try {
        const j2 = await fetchJson("https://api.ipify.org?format=json");
        if (j2?.ip) {
          ipInfo = { ip: String(j2.ip), geo: "公网 IPv4" };
          try { ctx.writeCache("ip.json", JSON.stringify({ ts: Date.now(), data: ipInfo })); } catch {}
        }
      } catch {
        ipInfo = { ip: "查询失败", geo: "请检查网络连接" };
      }
    } finally {
      ipBusy = false;
      if (!unmounted) render();
    }
  }

  async function translateText() {
    if (isPreview || textBusy) return;
    const q = textInput.trim();
    if (!q) return;
    textBusy = true;
    textOutput = "翻译中...";
    render();
    try {
      const hasCn = /[\u4e00-\u9fa5]/.test(q);
      const pair = hasCn ? "zh-CN|en" : "en|zh-CN";
      const json = await fetchJson(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(q.slice(0, 280))}&langpair=${encodeURIComponent(pair)}`);
      const res = json?.responseData?.translatedText;
      textOutput = res ? String(res).trim() : "未获取到译文";
    } catch {
      textOutput = "翻译请求超时，请稍后重试";
    } finally {
      textBusy = false;
      if (!unmounted) render();
    }
  }

  async function shortenUrl() {
    if (isPreview || shortBusy) return;
    const u = shortIn.trim();
    if (!/^https?:\/\//i.test(u)) {
      shortOut = "请输入 http(s):// 开头网址";
      render();
      return;
    }
    shortBusy = true;
    shortOut = "生成中...";
    render();
    try {
      const json = await fetchJson(`https://is.gd/create.php?format=json&url=${encodeURIComponent(u)}`);
      if (json?.shorturl) {
        shortOut = String(json.shorturl);
      } else {
        shortOut = json?.errormessage || "生成失败";
      }
    } catch {
      shortOut = "请求超时，请重试";
    } finally {
      shortBusy = false;
      if (!unmounted) render();
    }
  }

  function render() {
    const sz = ctx.instance.size || "Large";
    el.dataset.size = sz;
    const strInfo = passwordStrength(curPwd, cfg);

    if (sz === "Slim") {
      root.innerHTML = `
        <div class="qtl-slim">
          <div class="qtl-slim-ic">${ICON_KEY}</div>
          <button type="button" class="qtl-slim-mid" data-act="copy-pwd" title="点击复制强密码">
            <span class="qtl-slim-lbl">${esc(copiedHint || "强密码")}</span>
            <code class="qtl-slim-pwd">${esc(curPwd)}</code>
          </button>
          <button type="button" class="qtl-ico-btn" data-act="gen-pwd" title="生成新密码">${ICON_REFRESH}</button>
        </div>`;
      return;
    }

    if (sz === "Small") {
      const isQr = cfg.tab === "qr";
      root.innerHTML = `
        <div class="qtl-head">
          <button type="button" class="qtl-mode-btn" data-act="toggle-sm" title="切换密码 / 二维码">${isQr ? ICON_QR : ICON_KEY}<span>${isQr ? "二维码" : "强密码"}</span></button>
          <div class="qtl-acts">
            ${!isQr ? `<button type="button" class="qtl-ico-btn" data-act="gen-pwd" title="重新生成">${ICON_REFRESH}</button>` : ""}
            <button type="button" class="qtl-ico-btn${copiedHint ? " is-ok" : ""}" data-act="${isQr ? "copy-qr" : "copy-pwd"}" title="复制">${copiedHint ? ICON_CHECK : ICON_COPY}</button>
          </div>
        </div>
        ${isQr ? `
          <div class="qtl-sm-qr">${renderQrSvg(cfg.qrText)}</div>` : `
          <div class="qtl-sm-pwd">
            <button type="button" class="qtl-pwd-box" data-act="copy-pwd" title="点击复制">${esc(copiedHint || curPwd)}</button>
            <div class="qtl-len-row">
              <span>长度 ${cfg.pwdLen}</span>
              <input type="range" class="qtl-rng" data-pwd-len min="8" max="32" value="${cfg.pwdLen}" />
            </div>
            <div class="qtl-str-bar"><i class="${strInfo.cls}" style="width:${strInfo.pct}%"></i><span>${strInfo.label}</span></div>
          </div>`}`;
      return;
    }

    if (sz === "Medium") {
      let pane = "";
      if (cfg.tab === "pwd") {
        pane = `
          <div class="qtl-pane-pwd">
            <div class="qtl-pwd-row">
              <code class="qtl-pwd-code" data-act="copy-pwd" title="点击复制">${esc(copiedHint || curPwd)}</code>
              <button type="button" class="qtl-ico-btn" data-act="gen-pwd" title="刷新">${ICON_REFRESH}</button>
              <button type="button" class="qtl-ico-btn${copiedHint ? " is-ok" : ""}" data-act="copy-pwd" title="复制">${copiedHint ? ICON_CHECK : ICON_COPY}</button>
            </div>
            <div class="qtl-len-row">
              <span>长度 ${cfg.pwdLen}</span>
              <input type="range" class="qtl-rng" data-pwd-len min="8" max="32" value="${cfg.pwdLen}" />
              <em class="qtl-str-tag ${strInfo.cls}">${strInfo.label}</em>
            </div>
            <div class="qtl-opts">
              <button type="button" class="qtl-opt${cfg.upper ? " is-on" : ""}" data-opt="upper">A-Z</button>
              <button type="button" class="qtl-opt${cfg.lower ? " is-on" : ""}" data-opt="lower">a-z</button>
              <button type="button" class="qtl-opt${cfg.num ? " is-on" : ""}" data-opt="num">0-9</button>
              <button type="button" class="qtl-opt${cfg.sym ? " is-on" : ""}" data-opt="sym">!@#</button>
            </div>
          </div>`;
      } else if (cfg.tab === "qr") {
        pane = `
          <div class="qtl-med-qr">
            <div class="qtl-med-qr-l">
              <textarea class="qtl-ta" data-qr-in placeholder="输入网址或文本生成本地二维码..." maxlength="120">${esc(cfg.qrText)}</textarea>
              <button type="button" class="qtl-act-btn" data-act="copy-qr">${copiedHint || "复制文本"}</button>
            </div>
            <div class="qtl-med-qr-r">${renderQrSvg(cfg.qrText)}</div>
          </div>`;
      } else if (cfg.tab === "text") {
        pane = `
          <div class="qtl-med-txt">
            <input type="text" class="qtl-in" data-txt-in value="${esc(textInput)}" placeholder="输入中文或英文..." maxlength="240" />
            <div class="qtl-btn-row">
              <button type="button" class="qtl-chip" data-act="s2t">简→繁</button>
              <button type="button" class="qtl-chip" data-act="t2s">繁→简</button>
              <button type="button" class="qtl-chip" data-act="b64e">Base64</button>
              <button type="button" class="qtl-chip primary" data-act="trans">${textBusy ? "译..." : "翻译"}</button>
            </div>
            <div class="qtl-out-box" data-act="copy-txt" title="点击复制结果">${esc(textOutput || "选择上方转换动作")}</div>
          </div>`;
      } else {
        pane = `
          <div class="qtl-med-net">
            <div class="qtl-ip-card">
              <div class="qtl-ip-main" data-act="copy-ip" title="点击复制 IP">
                <b>${esc(ipInfo.ip)}</b>
                <span>${esc(ipInfo.geo)}</span>
              </div>
              <button type="button" class="qtl-act-btn" data-act="query-ip">${ipBusy ? "查询中" : "查 IP"}</button>
            </div>
            <div class="qtl-short-row">
              <input type="text" class="qtl-in" data-short-in value="${esc(shortIn)}" placeholder="https://... 生成短链" />
              <button type="button" class="qtl-act-btn" data-act="mk-short">${shortBusy ? "..." : "缩短"}</button>
            </div>
            ${shortOut ? `<div class="qtl-out-line" data-act="copy-short" title="点击复制短链">${esc(shortOut)}</div>` : ""}
          </div>`;
      }

      root.innerHTML = `
        <div class="qtl-med">
          <div class="qtl-rail">
            <button type="button" class="qtl-rail-btn${cfg.tab === "pwd" ? " is-on" : ""}" data-tab="pwd" title="强密码">${ICON_KEY}</button>
            <button type="button" class="qtl-rail-btn${cfg.tab === "qr" ? " is-on" : ""}" data-tab="qr" title="二维码">${ICON_QR}</button>
            <button type="button" class="qtl-rail-btn${cfg.tab === "text" ? " is-on" : ""}" data-tab="text" title="文本与翻译">${ICON_TXT}</button>
            <button type="button" class="qtl-rail-btn${cfg.tab === "net" ? " is-on" : ""}" data-tab="net" title="公网 IP 与短链">${ICON_NET}</button>
          </div>
          <div class="qtl-med-body">${pane}</div>
        </div>`;
      return;
    }

    // Large (312x312)
    let lgBody = "";
    if (cfg.tab === "qr") {
      lgBody = `
        <div class="qtl-lg-qr">
          <div class="qtl-qr-stage">${renderQrSvg(cfg.qrText)}</div>
          <div class="qtl-qr-foot">
            <input type="text" class="qtl-in" data-qr-in value="${esc(cfg.qrText)}" placeholder="输入链接或文字，本地即时生成 SVG 二维码" maxlength="120" />
            <button type="button" class="qtl-act-btn" data-act="copy-qr">${copiedHint || "复制内容"}</button>
          </div>
        </div>`;
    } else if (cfg.tab === "pwd") {
      lgBody = `
        <div class="qtl-lg-pwd">
          <div class="qtl-pwd-hero" data-act="copy-pwd" title="点击复制密码">
            <code>${esc(curPwd)}</code>
            <span>${esc(copiedHint || "点击密码或右侧按钮复制")}</span>
          </div>
          <div class="qtl-len-row lg">
            <span>密码长度：<b>${cfg.pwdLen}</b> 位</span>
            <em class="qtl-str-tag ${strInfo.cls}">强度：${strInfo.label}</em>
          </div>
          <input type="range" class="qtl-rng lg" data-pwd-len min="8" max="32" value="${cfg.pwdLen}" />
          <div class="qtl-opts lg">
            <button type="button" class="qtl-opt${cfg.upper ? " is-on" : ""}" data-opt="upper">大写 A-Z</button>
            <button type="button" class="qtl-opt${cfg.lower ? " is-on" : ""}" data-opt="lower">小写 a-z</button>
            <button type="button" class="qtl-opt${cfg.num ? " is-on" : ""}" data-opt="num">数字 0-9</button>
            <button type="button" class="qtl-opt${cfg.sym ? " is-on" : ""}" data-opt="sym">符号 !@#</button>
          </div>
          <div class="qtl-lg-actions">
            <button type="button" class="qtl-act-btn" data-act="gen-pwd">${ICON_REFRESH}<span>重新生成</span></button>
            <button type="button" class="qtl-act-btn primary" data-act="copy-pwd">${copiedHint ? ICON_CHECK : ICON_COPY}<span>${copiedHint || "复制密码"}</span></button>
          </div>
        </div>`;
    } else if (cfg.tab === "text") {
      lgBody = `
        <div class="qtl-lg-txt">
          <textarea class="qtl-ta lg" data-txt-in placeholder="输入待转换或翻译的文本..." maxlength="300">${esc(textInput)}</textarea>
          <div class="qtl-btn-row lg">
            <button type="button" class="qtl-chip" data-act="s2t">简→繁</button>
            <button type="button" class="qtl-chip" data-act="t2s">繁→简</button>
            <button type="button" class="qtl-chip" data-act="b64e">B64 编码</button>
            <button type="button" class="qtl-chip" data-act="b64d">B64 解码</button>
            <button type="button" class="qtl-chip" data-act="urle">URL 编码</button>
            <button type="button" class="qtl-chip primary" data-act="trans">${textBusy ? "翻译中..." : "中英互译"}</button>
          </div>
          <div class="qtl-out-box lg" data-act="copy-txt" title="点击复制输出结果">${esc(textOutput || "转换结果将显示在此，点击可一键复制")}</div>
        </div>`;
    } else {
      lgBody = `
        <div class="qtl-lg-net">
          <div class="qtl-net-card">
            <div class="qtl-net-top">
              <span>本机公网 IP（按需查询）</span>
              <button type="button" class="qtl-act-btn primary" data-act="query-ip">${ipBusy ? "查询中..." : "立即查询"}</button>
            </div>
            <div class="qtl-ip-big" data-act="copy-ip" title="点击复制 IP">${esc(ipInfo.ip)}</div>
            <div class="qtl-ip-geo">${esc(ipInfo.geo)}</div>
          </div>
          <div class="qtl-net-card">
            <div class="qtl-net-top"><span>短链接生成（is.gd）</span></div>
            <div class="qtl-short-row">
              <input type="text" class="qtl-in" data-short-in value="${esc(shortIn)}" placeholder="输入 https:// 长网址..." />
              <button type="button" class="qtl-act-btn primary" data-act="mk-short">${shortBusy ? "生成中" : "缩短"}</button>
            </div>
            <div class="qtl-out-line lg" data-act="copy-short" title="点击复制短链">${esc(shortOut || "生成结果将显示在此，点击复制")}</div>
          </div>
        </div>`;
    }

    root.innerHTML = `
      <div class="qtl-head lg">
        <div class="qtl-tabs">
          <button type="button" class="qtl-tab${cfg.tab === "qr" ? " is-on" : ""}" data-tab="qr">二维码</button>
          <button type="button" class="qtl-tab${cfg.tab === "pwd" ? " is-on" : ""}" data-tab="pwd">强密码</button>
          <button type="button" class="qtl-tab${cfg.tab === "text" ? " is-on" : ""}" data-tab="text">文本翻译</button>
          <button type="button" class="qtl-tab${cfg.tab === "net" ? " is-on" : ""}" data-tab="net">IP·短链</button>
        </div>
        ${copiedHint ? `<span class="qtl-hint">${esc(copiedHint)}</span>` : ""}
      </div>
      <div class="qtl-lg-body">${lgBody}</div>`;
  }

  root.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    if (e.target.closest("input, textarea")) {
      e.stopPropagation();
      return;
    }
    const tabBtn = e.target.closest("[data-tab]");
    if (tabBtn) {
      e.stopPropagation();
      cfg.tab = tabBtn.dataset.tab;
      persist();
      render();
      return;
    }
    const optBtn = e.target.closest("[data-opt]");
    if (optBtn) {
      e.stopPropagation();
      const k = optBtn.dataset.opt;
      cfg[k] = !cfg[k];
      if (!cfg.upper && !cfg.lower && !cfg.num && !cfg.sym) cfg[k] = true;
      curPwd = generatePassword(cfg.pwdLen, cfg);
      persist();
      render();
      return;
    }
    const actEl = e.target.closest("[data-act]");
    if (!actEl) return;
    e.stopPropagation();
    const act = actEl.dataset.act;
    if (act === "toggle-sm") {
      cfg.tab = cfg.tab === "qr" ? "pwd" : "qr";
      persist();
      render();
    } else if (act === "gen-pwd") {
      curPwd = generatePassword(cfg.pwdLen, cfg);
      render();
    } else if (act === "copy-pwd") {
      flashCopy(curPwd, "已复制密码");
    } else if (act === "copy-qr") {
      flashCopy(cfg.qrText, "已复制内容");
    } else if (act === "s2t") {
      textOutput = convertChinese(textInput, true);
      render();
    } else if (act === "t2s") {
      textOutput = convertChinese(textInput, false);
      render();
    } else if (act === "b64e") {
      try { textOutput = encodeBase64Utf8(textInput); } catch { textOutput = "编码失败"; }
      render();
    } else if (act === "b64d") {
      try { textOutput = decodeBase64Utf8(textInput); } catch { textOutput = "无效 Base64 文本"; }
      render();
    } else if (act === "urle") {
      try { textOutput = encodeURIComponent(textInput); } catch { textOutput = "编码失败"; }
      render();
    } else if (act === "trans") {
      translateText();
    } else if (act === "copy-txt") {
      if (textOutput) flashCopy(textOutput, "已复制结果");
    } else if (act === "query-ip") {
      queryIp();
    } else if (act === "copy-ip") {
      if (/^\d+\.\d+\./.test(ipInfo.ip) || ipInfo.ip.includes(":")) flashCopy(ipInfo.ip, "已复制 IP");
    } else if (act === "mk-short") {
      shortenUrl();
    } else if (act === "copy-short") {
      if (/^https:\/\//i.test(shortOut)) flashCopy(shortOut, "已复制短链");
    }
  });

  root.addEventListener("input", e => {
    if (ctx.isEditing?.()) return;
    if (e.target.matches("[data-pwd-len]")) {
      cfg.pwdLen = Number(e.target.value) || 16;
      curPwd = generatePassword(cfg.pwdLen, cfg);
      persist();
      render();
    } else if (e.target.matches("[data-qr-in]")) {
      cfg.qrText = e.target.value;
      persist();
      const stage = root.querySelector(".qtl-qr-stage, .qtl-med-qr-r");
      if (stage) stage.innerHTML = renderQrSvg(cfg.qrText);
    } else if (e.target.matches("[data-txt-in]")) {
      textInput = e.target.value;
    } else if (e.target.matches("[data-short-in]")) {
      shortIn = e.target.value;
    }
  });

  if (!isPreview) {
    ctx.readCache("ip.json").then(raw => {
      if (!raw || unmounted) return;
      try {
        const parsed = JSON.parse(raw);
        if (parsed?.data?.ip) {
          ipInfo = parsed.data;
          render();
        }
      } catch {}
    }).catch(() => {});
  }

  render();

  return {
    onResize() {
      render();
    },
    unmount() {
      unmounted = true;
      if (copyTimer) clearTimeout(copyTimer);
      for (const ctrl of inflight) {
        try { ctrl.abort(); } catch {}
      }
      inflight.clear();
      el.classList.remove("w-qtool");
      root.remove();
    }
  };
}
