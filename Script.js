// =========================================================================
// Mihomo 三端通用全局扩展脚本（Clash Verge Rev / FlClash / Clash Mi）
// 1. 自定义分流网址（纯文本编辑：直接增删或把域名剪切到另一个分组即可）
//    - 修改分组后，路由规则 和 DNS 服务器会自动同步切换，无需改两处！
//    - 默认写纯域名（如 "grok.com"）等价于 DOMAIN-SUFFIX（匹配主域名及子域名）
//    - 精确匹配加前缀 "full:"（DOMAIN），关键词匹配加前缀 "keyword:"（DOMAIN-KEYWORD），
//      GeoSite 分类加前缀 "geosite:"（GEOSITE，同时生成对应的 DNS nameserver-policy）
//    - 代理分组默认走 "Proxies"（meta 分组默认走 "Meta"），如需指定地区/策略组（如 JP / US / HK / TW / SG / OpenAI），
//      可写成 "域名@组名"（如 "grok.com@US"），其 DNS 也会自动跟随该策略组！
//    - 若切换至其他订阅且缺少 "Proxies" 或指定的 "@组名"，将自动回退到该订阅的主 select 代理组
// =========================================================================
const CUSTOM_PROXY_GROUPS = [
  {
    name: "Meta",
    type: "select",
    candidates: ["Proxies", "HK", "JP", "SG", "TW", "US"],
    insertAfter: "OpenAI",
  },
];

const CUSTOM_SITES = {
  // Meta 系（默认 Meta 代理组，支持 "域名@组名"）
  meta: [
    // 核心与补充域名（便于直观增删，且补齐 geosite 未收录的域名）
    "meta.com",
    "meta.ai",
    "atmeta.com",
    "llama.com",
    "metademolab.com",
    "metastatus.com",
    "metacdn.net",
    "metausercontent.com",
    "metaaiusercontent.com",
    "metaaivm.com",
    "muse.ai",
    "vibes.ai",
    "facebook.com",
    "facebook.net",
    "facebookmail.com",
    "fb.com",
    "fb.me",
    "fb.gg",
    "fb.watch",
    "fbcdn.net",
    "fbsbx.com",
    "fburl.com",
    "instagram.com",
    "cdninstagram.com",
    "ig.me",
    "instagr.am",
    "threads.net",
    "threads.com",
    "messenger.com",
    "m.me",
    "fbmessenger.com",
    "whatsapp.com",
    "whatsapp.net",
    "wa.me",
    "oculus.com",
    "oculuscdn.com",
    "ocul.us",
    "workplace.com",
    // GeoSite 全量规则（覆盖 550+ Meta / Meta AI / Facebook / Instagram / Threads / WhatsApp / Messenger / Oculus / Workplace 域名）
    "geosite:meta",
    "geosite:meta-ai",
  ],

  // 代理（默认 Proxies，支持 "域名@组名"）
  proxy: [
    "grok.com",
    "bgm.tv",
    "act.hoyoverse.com",
    "hoyolab.com",
    "keyword:hoyoverse",
    "login.live.com@Microsoft",
    "keyword:microsoft@Microsoft",
    "voachinese.com",
    "ippure.com",
    "who.1ms.dog",
  ],

  // 直连（DIRECT + 自动走国内加密 DNS）
  direct: [
    "steamck.com",
    "steambk.com",
    "live.pixel-asoul.club",
    "keyword:ecust",
  ],

  // 拒绝访问（REJECT）
  reject: [
    // 示例（需要时取消注释或替换）：
    // "ad.example.com",
    // "full:exact-reject.example.com",
  ],
};

// 国内加密 DNS（纯 IP DoH，免二次域名引导解析）
const DOMESTIC_DNS_RAW = [
  "https://223.5.5.5/dns-query",
  "https://120.53.53.53/dns-query",
];
// 用于 nameserver / nameserver-policy 时显式锁定 DIRECT 出口
const DOMESTIC_DNS = DOMESTIC_DNS_RAW.map((u) => `${u}#DIRECT`);

// 海外加密 DNS（纯 IP DoH 避免引导域名被污染；TCP 模式适配 udp:false 节点）
function buildProxyDns(group) {
  const target = group || "Proxies";
  return [
    `https://1.1.1.1/dns-query#${target}`,
    `https://8.8.8.8/dns-query#${target}`,
  ];
}

function parseEntry(raw, defaultTarget) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;

  let expr = trimmed;
  let target = defaultTarget;
  const atIndex = trimmed.lastIndexOf("@");
  if (atIndex > 0 && defaultTarget !== "DIRECT" && defaultTarget !== "REJECT") {
    expr = trimmed.slice(0, atIndex).trim();
    const customGroup = trimmed.slice(atIndex + 1).trim();
    if (customGroup) target = customGroup;
  }

  let type = "DOMAIN-SUFFIX";
  let value = expr;
  if (expr.startsWith("full:")) {
    type = "DOMAIN";
    value = expr.slice(5).trim();
  } else if (expr.startsWith("keyword:")) {
    type = "DOMAIN-KEYWORD";
    value = expr.slice(8).trim();
  } else if (expr.startsWith("suffix:")) {
    type = "DOMAIN-SUFFIX";
    value = expr.slice(7).trim();
  } else if (expr.startsWith("geosite:")) {
    type = "GEOSITE";
    value = expr.slice(8).trim();
  }

  if (!value) return null;
  return { type, value, target };
}

function main(config, profileName) {
  if (!config || typeof config !== "object") return config;

  // 0. 注入自定义策略组（幂等：已存在则跳过）
  const proxyGroups = Array.isArray(config["proxy-groups"])
    ? [...config["proxy-groups"]]
    : [];
  const validTargets = new Set(["DIRECT", "REJECT"]);
  for (const g of proxyGroups) {
    if (g && typeof g.name === "string" && g.name) validTargets.add(g.name);
  }
  if (Array.isArray(config.proxies)) {
    for (const p of config.proxies) {
      if (p && typeof p.name === "string" && p.name) validTargets.add(p.name);
    }
  }
  for (const def of CUSTOM_PROXY_GROUPS) {
    if (!def || !def.name) continue;
    if (proxyGroups.some((g) => g && g.name === def.name)) continue;

    let proxies = (def.candidates || []).filter((name) => validTargets.has(name));
    if (proxies.length === 0) {
      const firstGroup = proxyGroups.find((g) => g && typeof g.name === "string" && g.name);
      proxies = [firstGroup ? firstGroup.name : "DIRECT"];
    }

    const newGroup = {
      name: def.name,
      type: def.type || "select",
      proxies,
    };

    const afterIdx = def.insertAfter
      ? proxyGroups.findIndex((g) => g && g.name === def.insertAfter)
      : -1;
    if (afterIdx !== -1) {
      proxyGroups.splice(afterIdx + 1, 0, newGroup);
    } else {
      const finalIdx = proxyGroups.findIndex((g) => g && g.name === "Final");
      if (finalIdx !== -1) {
        proxyGroups.splice(finalIdx, 0, newGroup);
      } else {
        proxyGroups.push(newGroup);
      }
    }
    validTargets.add(def.name);
  }
  config["proxy-groups"] = proxyGroups;

  // 计算默认代理组（兼容不含 Proxies 或特定 @组名 的其他订阅）
  const firstSelectGroup = proxyGroups.find(
    (g) => g && g.type === "select" && typeof g.name === "string" && g.name && g.name !== "Meta"
  );
  const firstAnyGroup = proxyGroups.find(
    (g) => g && typeof g.name === "string" && g.name && g.name !== "Meta"
  );
  const defaultProxyGroup = validTargets.has("Proxies")
    ? "Proxies"
    : firstSelectGroup
    ? firstSelectGroup.name
    : firstAnyGroup
    ? firstAnyGroup.name
    : "DIRECT";

  // 1. 解析自定义网址，同时生成置顶规则与动态 DNS 策略
  const prependRules = [];
  const customPolicy = {};
  const proxyDomainSet = new Set();

  const sections = [
    { list: CUSTOM_SITES.reject || [], defaultTarget: "REJECT" },
    { list: CUSTOM_SITES.direct || [], defaultTarget: "DIRECT" },
    { list: CUSTOM_SITES.meta || [], defaultTarget: "Meta" },
    { list: CUSTOM_SITES.proxy || [], defaultTarget: defaultProxyGroup },
  ];

  for (const { list, defaultTarget } of sections) {
    for (const raw of list) {
      const item = parseEntry(raw, defaultTarget);
      if (!item) continue;

      if (item.target !== "DIRECT" && item.target !== "REJECT" && !validTargets.has(item.target)) {
        item.target = defaultProxyGroup;
      }

      prependRules.push(`${item.type},${item.value},${item.target}`);

      if (
        item.type === "DOMAIN" ||
        item.type === "DOMAIN-SUFFIX" ||
        item.type === "GEOSITE"
      ) {
        const policyKey =
          item.type === "DOMAIN"
            ? item.value
            : item.type === "DOMAIN-SUFFIX"
            ? `+.${item.value}`
            : `geosite:${item.value.toLowerCase()}`;
        if (!(policyKey in customPolicy)) {
          if (item.target === "DIRECT") {
            customPolicy[policyKey] = [...DOMESTIC_DNS];
          } else if (item.target !== "REJECT") {
            customPolicy[policyKey] = buildProxyDns(item.target);
            if (item.type === "DOMAIN" || item.type === "DOMAIN-SUFFIX") {
              proxyDomainSet.add(item.value.toLowerCase());
            }
          }
        }
      }
    }
  }

  // 2. 更新规则：置顶自定义规则，并在最终 GEOIP,CN 前插入 GEOSITE,cn,DIRECT
  const existingRules = Array.isArray(config.rules) ? [...config.rules] : [];
  const hasGeositeCn = existingRules.some(
    (r) => typeof r === "string" && /^GEOSITE\s*,\s*CN\s*,/i.test(r.trim())
  );
  if (!hasGeositeCn) {
    const geoipIdx = existingRules.findIndex(
      (r) => typeof r === "string" && /^GEOIP\s*,\s*CN\s*,/i.test(r.trim())
    );
    if (geoipIdx !== -1) {
      existingRules.splice(geoipIdx, 0, "GEOSITE,cn,DIRECT");
    } else {
      const matchIdx = existingRules.findIndex(
        (r) => typeof r === "string" && /^MATCH\s*,/i.test(r.trim())
      );
      if (matchIdx !== -1) {
        existingRules.splice(matchIdx, 0, "GEOSITE,cn,DIRECT");
      }
    }
  }
  config.rules = [...prependRules, ...existingRules];

  // 3. 补齐三端（含 iOS/iPadOS）必备项并过滤与自定义代理域名冲突的 fake-ip-filter 项
  const requiredFakeIpFilter = [
    "+.push.apple.com",
    "time.*.apple.com",
    "time-ios.apple.com",
  ];
  const baseFakeIpFilter = Array.isArray(config.dns && config.dns["fake-ip-filter"])
    ? [...config.dns["fake-ip-filter"]]
    : [
        "*.lan",
        "*.local",
        "localhost.ptlogin2.qq.com",
        "time.*.com",
        "ntp.*.com",
        "+.apt-agent.com",
      ];
  const existingFilterLower = new Set(
    baseFakeIpFilter.map((item) => String(item || "").trim().toLowerCase())
  );
  for (const item of requiredFakeIpFilter) {
    if (!existingFilterLower.has(item.toLowerCase())) {
      baseFakeIpFilter.push(item);
      existingFilterLower.add(item.toLowerCase());
    }
  }

  const fakeIpFilter = baseFakeIpFilter.filter((pattern) => {
    const clean = String(pattern || "").toLowerCase().replace(/^(\*\.|\+\.)/, "");
    for (const d of proxyDomainSet) {
      if (clean === d || clean.endsWith(`.${d}`)) return false;
    }
    return true;
  });

  // 4. 重构 DNS 配置：国内/直连走国内 DoH，海外/代理走对应代理组海外 DoH，杜绝泄露
  const prevDns = config.dns && typeof config.dns === "object" ? config.dns : {};
  config.dns = {
    enable: true,
    ...(prevDns.listen ? { listen: prevDns.listen } : {}),
    ipv6: false,
    "prefer-h3": false,
    "use-hosts": true,
    "use-system-hosts": false,
    "enhanced-mode": "fake-ip",
    "fake-ip-range": prevDns["fake-ip-range"] || "198.18.0.1/16",
    "fake-ip-filter-mode": "blacklist",
    "fake-ip-filter": fakeIpFilter,
    "respect-rules": false,
    "default-nameserver": [
      "223.5.5.5",
      "119.29.29.29",
    ],
    "proxy-server-nameserver": [
      ...DOMESTIC_DNS_RAW,
      "223.5.5.5",
      "119.29.29.29",
    ],
    "direct-nameserver": [
      ...DOMESTIC_DNS_RAW,
    ],
    "direct-nameserver-follow-policy": false,
    "nameserver-policy": {
      ...customPolicy,
      "geosite:private,cn": [...DOMESTIC_DNS],
    },
    nameserver: defaultProxyGroup === "DIRECT" ? [...DOMESTIC_DNS] : buildProxyDns(defaultProxyGroup),
  };

  return config;
}
