const params = new URLSearchParams(location.search);
const lang = params.get("lang");
export const english = lang === "en" || (lang !== "zh" && !navigator.language.toLowerCase().startsWith("zh"));
document.documentElement.lang = english ? "en" : "zh-CN";
document.title = english ? "Info Gap Radar" : "每日信息差雷达";

export function tr(zh: string, en: string) {
  return english ? en : zh;
}

const labels: Record<string, string> = {
  全部: "All", 未确认: "Pending", 深入: "Explore", 采用: "Adopt", 保留: "Save", 跳过: "Skip",
  优先提案: "Priority", 讨论候选: "Consider", 不建卡: "Discard",
  已核实: "Verified", 部分未核实: "Partial", 未核实: "Unverified",
  验证中: "Testing", 已成交: "Won", 暂停: "Paused", 已放弃: "Dropped",
  变现路径: "Revenue", 能力匹配: "Fit", 信息差: "Timing", 启动难度: "Ease", 合规: "Safety",
  变现路径清晰度: "Revenue path", 与现有能力匹配度: "Fit with your skills",
  信息差新鲜度与窗口期: "Timing and novelty", "启动与验证难度（兼职友好）": "Ease of testing",
  合规与持续性: "Compliance and durability",
};

export function labelFor(value: string) {
  return english && Object.prototype.hasOwnProperty.call(labels, value) ? labels[value] : value;
}

export function switchLanguage() {
  const next = new URL(location.href);
  next.searchParams.set("lang", english ? "zh" : "en");
  location.assign(next.href);
}
