// 滑块表示透光强度。保留主题底色，防止深色壁纸淹没黑字、浅色窗口淹没白字。
export function glassBackground(strength, light, overApp = false) {
  const floor = overApp ? 0.80 : (light ? 0.64 : 0.75);
  const alpha = +(1 - strength * (1 - floor)).toFixed(3);
  return `rgba(${light ? "255, 255, 255" : "30, 31, 37"}, ${alpha})`;
}
