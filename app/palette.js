'use strict';

// 所有品牌共享 HEX 色库，品牌只决定色号的解释和显示。
const BRANDS = ['MARD', 'COCO', '漫漫', '盼盼', '咪小窝'];
const HEX_MAP = new Map(BEAD_DATA.map(color => [color.hex, color]));

function normalizeCode(code) {
  return String(code).trim().toUpperCase().replace(/^([A-Z]{0,2})0+(?=\d+$)/, '$1');
}

function displayCode(code) {
  return code && code !== '-' ? normalizeCode(code) : '—';
}

const CODE_INDEX = new Map(BRANDS.map(brand => {
  const codes = new Map();
  for (const color of BEAD_DATA) {
    const raw = color[brand];
    if (!raw || raw === '-') continue;
    const key = normalizeCode(raw);
    if (!codes.has(key)) codes.set(key, []);
    codes.get(key).push(color);
  }
  return [brand, codes];
}));

function codeMatches(brand, code) {
  return CODE_INDEX.get(brand)?.get(normalizeCode(code)) || [];
}

function resolveCode(brand, input) {
  const code = normalizeCode(input);
  const matches = codeMatches(brand, code);
  if (matches.length === 1) return { code, hex: matches[0].hex };
  if (matches.length > 1) return { code, ambiguous: true };
  return { code };
}

// ── 预设色盘与套装 ──
function trayBadge(name) {
  const cleaned = String(name || '').trim()
    .replace(/^第\s*/, '')
    .replace(/^(?:色盘|盘|盒|TRAY|BOX)\s*/i, '')
    .replace(/\s*(?:号?盘|号?盒)$/i, '');
  const text = cleaned || String(name || '').trim();
  const limit = /[^\x00-\xff]/.test(text) ? 2 : 3;
  return text.length > limit ? text.slice(0, limit) : text;
}

const PRESET_TRAYS = new Map(Object.values(typeof TRAY_DEFS !== 'undefined' ? TRAY_DEFS : {}).map(def => {
  const hexes = def.codes.map(code => resolveCode('MARD', code).hex).filter(Boolean);
  return [def.id, { id: def.id, name: def.name, badge: def.badge || trayBadge(def.name), hexes, preset: true }];
}));

const PRESET_KITS_LIST = (typeof PRESET_KITS !== 'undefined' ? PRESET_KITS : []).map(def => {
  const trays = def.trays.map(id => PRESET_TRAYS.get(id)).filter(Boolean);
  const colors = def.emptyDefault ? [] : [...new Set(trays.flatMap(tray => tray.hexes))];
  return { ...def, trays, colors };
});

const PRESET_KITS_MAP = new Map(PRESET_KITS_LIST.map(kit => [kit.id, kit]));
const DEFAULT_KIT_REF = { type: 'preset', id: PRESET_KITS_LIST[0]?.id || 'full-291' };

function hydrateTrays(rawTrays) {
  if (!Array.isArray(rawTrays)) return [];
  const trays = [];
  for (let i = 0; i < rawTrays.length; i++) {
    const raw = rawTrays[i];
    if (!raw || typeof raw !== 'object') continue;
    if (raw.presetTrayId && PRESET_TRAYS.has(raw.presetTrayId)) {
      trays.push(PRESET_TRAYS.get(raw.presetTrayId));
      continue;
    }
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const hexes = Array.isArray(raw.hexes)
      ? [...new Set(raw.hexes.filter(hex => HEX_MAP.has(hex)))]
      : [];
    if (!name || !hexes.length) continue;
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `custom-tray-${i + 1}`;
    trays.push({ id, name, badge: trayBadge(name), hexes, preset: false });
  }
  return trays;
}

function serializeTrays(trays) {
  return (trays || []).map(tray => (
    tray.preset
      ? { presetTrayId: tray.id }
      : { id: tray.id, name: tray.name, hexes: [...tray.hexes] }
  ));
}

function hydrateCustomKits(rawKits) {
  if (!Array.isArray(rawKits)) return [];
  const kits = [];
  const seenIds = new Set();
  for (const raw of rawKits) {
    if (!raw || typeof raw !== 'object') continue;
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!id || !name || seenIds.has(id)) continue;
    seenIds.add(id);
    const colors = Array.isArray(raw.colors)
      ? [...new Set(raw.colors.filter(hex => HEX_MAP.has(hex)))]
      : [];
    const trays = hydrateTrays(raw.trays);
    kits.push({
      id,
      name,
      colors,
      trays,
      baseKitId: typeof raw.baseKitId === 'string' ? raw.baseKitId : null,
      updatedAt: Number(raw.updatedAt) || 0,
    });
  }
  return kits;
}

function resolveKitBaseline(activeKit, customKits) {
  if (activeKit?.type === 'custom') {
    const custom = (customKits || []).find(kit => kit.id === activeKit.id);
    if (custom) {
      return {
        ref: { type: 'custom', id: custom.id },
        name: custom.name,
        isCustom: true,
        colors: new Set(custom.colors),
        scopeColors: new Set(custom.colors),
        trays: custom.trays,
      };
    }
  }
  const preset = PRESET_KITS_MAP.get(activeKit?.id) || PRESET_KITS_MAP.get(DEFAULT_KIT_REF.id);
  if (!preset) {
    return { ref: DEFAULT_KIT_REF, name: '全库 291色', isCustom: false, colors: new Set(), scopeColors: null, trays: [] };
  }
  return {
    ref: { type: 'preset', id: preset.id },
    name: preset.name,
    isCustom: false,
    // 所有预设套装初始均不选中任何色卡，与自由选色保持一致；scopeColors 保留该预设的色库范围。
    colors: new Set(),
    scopeColors: preset.emptyDefault ? null : new Set(preset.colors),
    trays: preset.trays,
  };
}

function sameHexSet(a, b) {
  if (a.size !== b.size) return false;
  for (const hex of a) if (!b.has(hex)) return false;
  return true;
}

function sameTrays(a, b) {
  const sa = JSON.stringify(serializeTrays(a));
  const sb = JSON.stringify(serializeTrays(b));
  return sa === sb;
}

function isKitDirty(activeKit, customKits, palette, workingTrays) {
  const baseline = resolveKitBaseline(activeKit, customKits);
  return !sameHexSet(palette, baseline.colors) || !sameTrays(workingTrays, baseline.trays);
}

// 返回当前套装允许展示的颜色 HEX 集合；全库默认套装返回 null（展示全部 291 色）。
function getKitScopeHexes(activeKit, customKits, palette, workingTrays) {
  const baseline = resolveKitBaseline(activeKit, customKits);
  if (!baseline.isCustom && baseline.ref.id === DEFAULT_KIT_REF.id) return null;
  const scope = new Set(baseline.scopeColors || baseline.colors);
  for (const tray of workingTrays || []) {
    for (const hex of tray.hexes) scope.add(hex);
  }
  for (const hex of palette || []) scope.add(hex);
  return scope;
}

function buildTrayLookup(trays) {
  const lookup = new Map();
  for (const tray of trays || []) {
    for (let i = 0; i < tray.hexes.length; i++) {
      const hex = tray.hexes[i];
      if (!lookup.has(hex)) {
        lookup.set(hex, { tray, badge: tray.badge || trayBadge(tray.name), index: i });
      }
    }
  }
  return lookup;
}

function mergeWorkingTrays(existingTrays, importedTrays) {
  const next = (existingTrays || []).map(tray => (
    tray.preset ? tray : { ...tray, hexes: [...tray.hexes] }
  ));
  const importedHexes = new Set(importedTrays.flatMap(tray => tray.hexes));
  // 若导入的色号原本在别的自定义盘里，从旧自定义盘移出以保持单色单盘归属；预设盘保留物理 6×4 完整性。
  for (const tray of next) {
    if (!tray.preset) tray.hexes = tray.hexes.filter(hex => !importedHexes.has(hex));
  }
  const filtered = next.filter(tray => tray.preset || tray.hexes.length > 0);
  for (const imp of importedTrays) {
    const cleanHexes = [...new Set(imp.hexes.filter(hex => HEX_MAP.has(hex)))];
    if (!cleanHexes.length) continue;
    const match = filtered.find(tray => !tray.preset && tray.name === imp.name);
    if (match) {
      match.hexes.push(...cleanHexes.filter(hex => !match.hexes.includes(hex)));
    } else {
      filtered.push({
        id: `custom-tray-${Date.now().toString(36)}-${filtered.length + 1}`,
        name: imp.name,
        badge: trayBadge(imp.name),
        hexes: cleanHexes,
        preset: false,
      });
    }
  }
  return filtered;
}

function readPaletteState(readItem) {
  const read = key => {
    try { return readItem(key); }
    catch { return null; }
  };
  const storedBrand = read('beadpal.brand');
  let storedPalette;
  try { storedPalette = JSON.parse(read('beadpal.palette')); }
  catch { storedPalette = null; }
  let storedCustomKits;
  try { storedCustomKits = JSON.parse(read('beadpal.customKits')); }
  catch { storedCustomKits = null; }
  let storedActiveKit;
  try { storedActiveKit = JSON.parse(read('beadpal.activeKit')); }
  catch { storedActiveKit = null; }
  let storedWorkingTrays;
  try { storedWorkingTrays = JSON.parse(read('beadpal.workingTrays')); }
  catch { storedWorkingTrays = null; }

  const customKits = hydrateCustomKits(storedCustomKits);
  const baseline = resolveKitBaseline(storedActiveKit, customKits);
  const workingTrays = Array.isArray(storedWorkingTrays)
    ? hydrateTrays(storedWorkingTrays)
    : baseline.trays;

  return {
    brand: BRANDS.includes(storedBrand) ? storedBrand : BRANDS[0],
    palette: new Set(Array.isArray(storedPalette) ? storedPalette.filter(hex => HEX_MAP.has(hex)) : []),
    customKits,
    activeKit: baseline.ref,
    workingTrays,
    tileStyle: read('beadpal.tileStyle') === 'flat' ? 'flat' : 'bead',
  };
}

function hexToHsl(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn, s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

// ── 系列分组 ──
// 字母品牌按字母系列（A/B/…/IC/DH）；纯数字品牌按数量级（1-99/100+/200+）
function seriesKey(code) {
  if (!code || code === '-') return null;
  if (/^\d+$/.test(code)) {
    if (code.length <= 2) return '1-99';
    return code[0] + '00+';
  }
  return (code.match(/^[A-Z]+/) || ['?'])[0];
}
// 色号排序键：系列前缀 + 数字值（缺失排最后）
function codeSortKey(code) {
  if (!code || code === '-') return ['\uffff', 0];
  if (/^\d+$/.test(code)) return ['', parseInt(code, 10)];
  const m = code.match(/^([A-Z]+)(\d+)$/);
  return m ? [m[1], parseInt(m[2], 10)] : ['\ufffe', 0];
}

function orderedColors(brand, view, workingTrays = []) {
  const colors = [...BEAD_DATA];
  if (view === 'hue') {
    colors.sort((a, b) => {
      const [h1, s1, l1] = hexToHsl(a.hex), [h2, s2, l2] = hexToHsl(b.hex);
      return (s1 < .12 ? h1 + 9999 : h1) - (s2 < .12 ? h2 + 9999 : h2) || l1 - l2;
    });
    return colors;
  }
  colors.sort((a, b) => {
    const ka = codeSortKey(a[brand]), kb = codeSortKey(b[brand]);
    return ka[0].localeCompare(kb[0]) || ka[1] - kb[1];
  });
  if (view === 'tray' && workingTrays.length) {
    const lookup = buildTrayLookup(workingTrays);
    const ordered = [];
    const seen = new Set();
    for (const tray of workingTrays) {
      for (const hex of tray.hexes) {
        if (seen.has(hex)) continue;
        const color = HEX_MAP.get(hex);
        if (color && lookup.get(hex)?.tray === tray) {
          ordered.push(color);
          seen.add(hex);
        }
      }
    }
    for (const color of colors) {
      if (!seen.has(color.hex)) ordered.push(color);
    }
    return ordered;
  }
  return colors;
}
function groupBySeries(colors, brand) {
  const groups = new Map();
  for (const color of colors) {
    const key = seriesKey(color[brand]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(color);
  }
  return groups;
}
function groupByTray(colors, workingTrays = []) {
  const lookup = buildTrayLookup(workingTrays);
  const groups = new Map();
  const unassigned = [];
  for (const color of colors) {
    const info = lookup.get(color.hex);
    if (!info) { unassigned.push(color); continue; }
    const key = info.tray.name;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(color);
  }
  if (unassigned.length) groups.set('未分盘', unassigned);
  return groups;
}

function paletteForExport(brand, view, palette, workingTrays = []) {
  const trayMap = buildTrayLookup(workingTrays);
  return {
    brand,
    view,
    workingTrays,
    trayMap,
    colors: orderedColors(brand, view, workingTrays).filter(color => palette.has(color.hex)),
  };
}

// ── 模糊建议 ──
const CONFUSE = { O: '0', Q: '0', D: '0', I: '1', L: '1', T: '7', B: '8', S: '5', Z: '2', G: '6', A: '4' };
function variants(token) {
  const out = new Set([token]);
  for (let i = 0; i < token.length; i++) {
    const alt = CONFUSE[token[i]];
    if (alt) for (const v of [...out]) out.add(v.slice(0, i) + alt + v.slice(i + 1));
  }
  return [...out];
}
function lev1Neighbors(token, codes) {
  const near = [];
  for (const c of codes) {
    if (Math.abs(c.length - token.length) > 1) continue;
    let d = 0, i = 0, j = 0;
    while (i < c.length && j < token.length && d <= 1) {
      if (c[i] === token[j]) { i++; j++; } else { d++; j++; if (i < c.length && c[i] === token[j]) i++; }
    }
    d += (c.length - i) + (token.length - j);
    if (d <= 1) near.push(c);
  }
  return near;
}
function suggest(token, brand) {
  const codes = new Set();
  for (const matches of CODE_INDEX.get(brand).values()) {
    if (matches.length === 1) codes.add(matches[0][brand]);
  }
  const found = new Set();
  for (const v of variants(token)) if (codes.has(v)) found.add(v);
  if (found.size < 3) for (const n of lev1Neighbors(token, codes)) found.add(n);
  return [...found].slice(0, 3);
}


// 普通文本允许当前品牌标签，发现外部品牌标签时拒绝整次导入。
const BRAND_LABEL = /\b(?:MARD|COCO)(?=\b|[A-Z]{0,2}\d)|漫漫|盼盼|咪小窝/gi;

function checkImportBrand(label, brand) {
  const declared = String(label).trim().toUpperCase();
  if (declared && declared !== brand) {
    throw new Error(`当前为 ${brand}，粘贴内容标注了 ${declared}。请核对品牌后再导入。`);
  }
}

function parseCodeTokens(value, brand) {
  const content = String(value).replace(BRAND_LABEL, label => {
    checkImportBrand(label, brand);
    return ' ';
  });
  const found = [];
  for (const raw of content.split(/[\s,，、;；:：\[\]{}"'“”]+/).filter(Boolean)) {
    const token = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (token.length <= 5 && /\d/.test(token)) found.push(resolveCode(brand, token));
    else found.push({ code: raw, unparsed: true });
  }
  return found;
}

function parsePaste(text, brand) {
  let json;
  try { json = JSON.parse(text); }
  catch { json = text; }
  checkImportBrand(json?.brand ?? json?.品牌 ?? '', brand);
  const entries = Array.isArray(json) ? json : json?.colors ?? json?.codes ?? [json];
  if (!Array.isArray(entries)) throw new Error('请粘贴色号列表');
  const found = [];
  for (const entry of entries) {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      checkImportBrand(entry.brand ?? entry.品牌 ?? '', brand);
    }
    const value = typeof entry === 'object' ? entry?.code ?? entry?.色号 : entry;
    if (typeof value !== 'string' && typeof value !== 'number') continue;
    found.push(...parseCodeTokens(value, brand));
  }
  return found;
}

function cleanTrayHeader(raw) {
  return String(raw || '').trim()
    .replace(/^#+\s*/, '')
    .replace(/^【(.+?)】$/, '$1')
    .replace(/[:：]\s*$/, '')
    .trim();
}

function parseTrayHeaderLine(line, brand) {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const cleanedBrandLine = trimmed.replace(BRAND_LABEL, label => {
    checkImportBrand(label, brand);
    return ' ';
  }).trim();
  if (!cleanedBrandLine) return null;

  const colonIdx = cleanedBrandLine.search(/[:：]/);
  if (colonIdx > 0) {
    const left = cleanTrayHeader(cleanedBrandLine.slice(0, colonIdx));
    const right = cleanedBrandLine.slice(colonIdx + 1).trim();
    // 只有左侧不是逗号分隔的色号列表且不直接是单一有效色号时，才视作盘名标题
    if (left && left.length <= 24 && !/[,，、]/.test(left) && !resolveCode(brand, left).hex) {
      return { name: left, rest: right };
    }
  }
  if (/^#+\s*\S+/.test(cleanedBrandLine) || /^【[^】]+】$/.test(cleanedBrandLine)) {
    const name = cleanTrayHeader(cleanedBrandLine);
    if (name) return { name, rest: '' };
  }
  if (/^(?:第\s*)?(?:盘|色盘|盒|tray|box)\s*[A-Z0-9\u4e00-\u9fa5_-]*(?:\s*(?:号?盘|号?盒))?$/i.test(cleanedBrandLine)
    || /^[A-Z0-9\u4e00-\u9fa5_-]+\s*(?:号?盘|号?盒)$/i.test(cleanedBrandLine)) {
    return { name: cleanTrayHeader(cleanedBrandLine), rest: '' };
  }
  return null;
}

function parseTrayPaste(text, brand) {
  let json = null;
  try { json = JSON.parse(text); }
  catch { json = null; }

  const trays = [];
  let hasExplicitTrays = false;
  const ensureTray = name => {
    let existing = trays.find(t => t.name === name);
    if (!existing) {
      existing = { name, items: [] };
      trays.push(existing);
    }
    return existing;
  };

  if (json && typeof json === 'object') {
    checkImportBrand(json?.brand ?? json?.品牌 ?? '', brand);
    const list = Array.isArray(json)
      ? json
      : Array.isArray(json.trays ?? json.色盘)
        ? (json.trays ?? json.色盘)
        : null;
    if (list && list.some(entry => entry && typeof entry === 'object' && !Array.isArray(entry))) {
      for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        if (!entry || typeof entry !== 'object') continue;
        checkImportBrand(entry.brand ?? entry.品牌 ?? '', brand);
        const rawName = entry.tray ?? entry.色盘 ?? entry.name ?? entry.盘名;
        const name = cleanTrayHeader(rawName) || `导入盘 ${i + 1}`;
        if (rawName) hasExplicitTrays = true;
        const codes = entry.codes ?? entry.colors ?? entry.色号 ?? [];
        const items = Array.isArray(codes)
          ? codes.flatMap(c => parseCodeTokens(typeof c === 'object' ? (c?.code ?? c?.色号 ?? '') : c, brand))
          : parseCodeTokens(codes, brand);
        if (items.length) ensureTray(name).items.push(...items);
      }
      return { trays: trays.filter(t => t.items.length), hasExplicitTrays };
    }
    if (Array.isArray(json.codes ?? json.colors ?? json.色号)) {
      const items = (json.codes ?? json.colors ?? json.色号)
        .flatMap(c => parseCodeTokens(typeof c === 'object' ? (c?.code ?? c?.色号 ?? '') : c, brand));
      return { trays: items.length ? [{ name: '导入盘 1', items }] : [], hasExplicitTrays: false };
    }
    const entries = Object.entries(json).filter(([k]) => !/^(?:brand|品牌)$/i.test(k));
    if (entries.length && entries.every(([, v]) => Array.isArray(v) || typeof v === 'string')) {
      hasExplicitTrays = true;
      for (const [k, v] of entries) {
        const name = cleanTrayHeader(k);
        const items = Array.isArray(v)
          ? v.flatMap(c => parseCodeTokens(typeof c === 'object' ? (c?.code ?? c?.色号 ?? '') : c, brand))
          : parseCodeTokens(v, brand);
        if (name && items.length) ensureTray(name).items.push(...items);
      }
      return { trays: trays.filter(t => t.items.length), hasExplicitTrays };
    }
  }

  let currentTray = null;
  for (const line of String(text).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const header = parseTrayHeaderLine(trimmed, brand);
    if (header) {
      hasExplicitTrays = true;
      currentTray = ensureTray(header.name);
      if (header.rest) currentTray.items.push(...parseCodeTokens(header.rest, brand));
      continue;
    }
    if (!currentTray) currentTray = ensureTray('导入盘 1');
    currentTray.items.push(...parseCodeTokens(trimmed, brand));
  }
  return { trays: trays.filter(t => t.items.length), hasExplicitTrays };
}

// 按解析结果去重：有效色按 HEX，异常条目按色号+问题。返回唯一条目与被合并的重复条目。
function dedupeCandidates(items) {
  const seen = new Set();
  const unique = [];
  const merged = [];
  for (const c of items) {
    const k = c.hex ? `hex:${c.hex}` : `issue:${c.code}:${c.issue || ''}`;
    if (seen.has(k)) { merged.push(c); continue; }
    seen.add(k);
    unique.push(c);
  }
  return { unique, merged };
}

// GPL 以 RGB 对照色库，色号名称由当前品牌决定。
function parseGpl(text, brand) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines.shift()?.trim() !== 'GIMP Palette') throw new Error('文件不是有效的 GPL 色板：缺少 GIMP Palette 标识');
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#') || /^(Name|Columns):/i.test(line)) continue;
    const m = line.match(/^(\d+)\s+(\d+)\s+(\d+)(?:\s+.*)?$/);
    if (!m || m.slice(1).some(x => Number(x) > 255)) {
      found.push({ code: `第 ${i + 2} 行`, unparsed: true, issue: '无法解析 RGB，请检查文件' });
      continue;
    }
    const hex = '#' + m.slice(1).map(x => Number(x).toString(16).padStart(2, '0')).join('').toUpperCase();
    const color = HEX_MAP.get(hex);
    if (!color) {
      found.push({ code: hex, unparsed: true, issue: '此颜色不在色库中' });
    } else {
      found.push({ code: displayCode(color[brand]), hex });
    }
  }
  if (!found.length) throw new Error('GPL 文件中没有颜色');
  return found;
}
// ── 调色板分析（CIELAB 感知色差、色阶聚类、冗余检测、套装内替换） ──
function hexToLab(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const lin = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const rl = lin(r), gl = lin(g), bl = lin(b);
  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
  const y = (rl * 0.2126729 + gl * 0.7151522 + bl * 0.0721750) / 1.00000;
  const z = (rl * 0.0193339 + gl * 0.1191920 + bl * 0.9503041) / 1.08883;
  const f = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const LAB_MAP = new Map(BEAD_DATA.map(color => [color.hex, hexToLab(color.hex)]));

function labOf(hex) {
  return LAB_MAP.get(hex) || hexToLab(hex);
}

function deltaE76(labA, labB) {
  const dL = labA[0] - labB[0];
  const da = labA[1] - labB[1];
  const db = labA[2] - labB[2];
  return Math.sqrt(dL * dL + da * da + db * db);
}

const RAMP_ORDER = ['红', '粉', '橙', '棕肤', '黄', '绿', '青', '蓝', '紫', '中性'];

function rampFamilyOf(hex) {
  const [h, s] = hexToHsl(hex);
  const [L, a, b] = labOf(hex);
  const chroma = Math.sqrt(a * a + b * b);
  if (chroma < 10 || s < 0.12) return '中性';
  if (h < 18 || h >= 345) return L >= 68 ? '粉' : '红';
  if (h < 50) return (chroma < 42 || L < 58) ? '棕肤' : '橙';
  if (h < 78) return '黄';
  if (h < 162) return '绿';
  if (h < 205) return '青';
  if (h < 258) return '蓝';
  if (h < 318) return '紫';
  return '粉';
}

function buildColorRamps(hexes) {
  const groups = new Map();
  for (const hex of hexes) {
    if (!HEX_MAP.has(hex)) continue;
    const fam = rampFamilyOf(hex);
    if (!groups.has(fam)) groups.set(fam, []);
    groups.get(fam).push(hex);
  }
  const ramps = [];
  for (const fam of RAMP_ORDER) {
    const list = groups.get(fam);
    if (!list || !list.length) continue;
    // 行内按感知明度 L* 从暗到亮排列
    list.sort((a, b) => labOf(a)[0] - labOf(b)[0]);
    ramps.push({ name: fam, hexes: list });
  }
  return ramps;
}

function findSimilarPairs(hexes, threshold = 10) {
  const list = [...new Set([...hexes].filter(h => HEX_MAP.has(h)))];
  const pairs = [];
  const flagged = new Set();
  for (let i = 0; i < list.length; i++) {
    const la = labOf(list[i]);
    for (let j = i + 1; j < list.length; j++) {
      const de = deltaE76(la, labOf(list[j]));
      if (de <= threshold) {
        pairs.push({ a: list[i], b: list[j], deltaE: Math.round(de * 10) / 10 });
        flagged.add(list[i]);
        flagged.add(list[j]);
      }
    }
  }
  pairs.sort((p1, p2) => p1.deltaE - p2.deltaE);
  return { pairs, flagged };
}

function findSimilarGroups(hexes, threshold = 10) {
  const { pairs, flagged } = findSimilarPairs(hexes, threshold);
  const adj = new Map();
  for (const { a, b } of pairs) {
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b);
    adj.get(b).add(a);
  }
  const visited = new Set();
  const groups = [];
  const groupOf = new Map();
  for (const start of adj.keys()) {
    if (visited.has(start)) continue;
    const comp = [];
    const stack = [start];
    visited.add(start);
    while (stack.length) {
      const cur = stack.pop();
      comp.push(cur);
      for (const nxt of adj.get(cur) || []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          stack.push(nxt);
        }
      }
    }
    comp.sort((a, b) => labOf(a)[0] - labOf(b)[0]);
    const idx = groups.length;
    groups.push(comp);
    for (const h of comp) groupOf.set(h, idx);
  }
  groups.sort((g1, g2) => g2.length - g1.length || labOf(g1[0])[0] - labOf(g2[0])[0]);
  groupOf.clear();
  groups.forEach((comp, idx) => { for (const h of comp) groupOf.set(h, idx); });
  return { groups, groupOf, pairs, flagged };
}

function hueDiff(h1, h2) {
  const d = Math.abs(h1 - h2) % 360;
  return d > 180 ? 360 - d : d;
}

// 严格限定在 scopeHexes（null 表示全库 291 色）内查找：相近替换、明暗延伸、互补搭配
function findKitAlternatives(targetHex, scopeHexes, selectedSet = new Set(), limit = 5) {
  if (!HEX_MAP.has(targetHex)) return { nearest: [], darker: [], lighter: [], complementary: [] };
  const targetLab = labOf(targetHex);
  const [targetH, targetS] = hexToHsl(targetHex);
  const targetNeutral = targetS < 0.12 || Math.hypot(targetLab[1], targetLab[2]) < 10;
  const pool = scopeHexes
    ? [...scopeHexes].filter(h => h !== targetHex && HEX_MAP.has(h))
    : BEAD_DATA.map(c => c.hex).filter(h => h !== targetHex);

  const scored = pool.map(hex => {
    const lab = labOf(hex);
    const [h, s] = hexToHsl(hex);
    const chroma = Math.hypot(lab[1], lab[2]);
    const de = deltaE76(targetLab, lab);
    return {
      hex,
      h,
      s,
      chroma,
      neutral: s < 0.12 || chroma < 10,
      deltaE: Math.round(de * 10) / 10,
      dL: lab[0] - targetLab[0],
      inPalette: selectedSet.has(hex),
    };
  });
  scored.sort((a, b) => a.deltaE - b.deltaE);

  const sameHue = scored.filter(item => (
    targetNeutral ? item.neutral : (!item.neutral && hueDiff(targetH, item.h) <= 38)
  ));

  const darker = sameHue
    .filter(item => item.dL <= -5 && item.dL >= -38)
    .sort((a, b) => Math.abs(a.dL + 14) - Math.abs(b.dL + 14) || a.deltaE - b.deltaE)
    .slice(0, 3);
  const lighter = sameHue
    .filter(item => item.dL >= 5 && item.dL <= 38)
    .sort((a, b) => Math.abs(a.dL - 14) - Math.abs(b.dL - 14) || a.deltaE - b.deltaE)
    .slice(0, 3);

  let complementary = [];
  if (!targetNeutral) {
    const compH = (targetH + 180) % 360;
    complementary = scored
      .filter(item => !item.neutral && hueDiff(compH, item.h) <= 32)
      .sort((a, b) => (
        (hueDiff(compH, a.h) * 1.4 + Math.abs(a.dL) * 0.45) -
        (hueDiff(compH, b.h) * 1.4 + Math.abs(b.dL) * 0.45)
      ))
      .slice(0, 5);
  }

  return {
    nearest: scored.slice(0, limit),
    darker,
    lighter,
    complementary,
  };
}
