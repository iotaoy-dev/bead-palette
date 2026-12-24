/* 拼豆色板工坊 — 原型
 * 数据：data.js（BEAD_DATA，291 色 × 5 品牌）
 * 品牌：MARD / COCO / 漫漫 / 盼盼 / 咪小窝，用户选择确认
 */
'use strict';

const state = {
  ...readPaletteState(key => localStorage.getItem(key)),
  view: 'lib',
  onlySel: false,
  search: '',
  studioOpen: false,
  studioView: 'ramps',
  studioFocusHex: null,
  studio3dYaw: -0.62,
  studio3dPitch: 0.42,
};

function saveItem(key, value) {
  try { localStorage.setItem(key, value); }
  catch { /* 浏览器可能限制本地存储，会话内仍可使用 */ }
}
function saveWorkingTrays() {
  saveItem('beadpal.workingTrays', JSON.stringify(serializeTrays(state.workingTrays)));
}
function saveCustomKits() {
  const serialized = state.customKits.map(kit => ({
    id: kit.id,
    name: kit.name,
    colors: kit.colors,
    baseKitId: kit.baseKitId || null,
    trays: serializeTrays(kit.trays),
    updatedAt: kit.updatedAt || Date.now(),
  }));
  saveItem('beadpal.customKits', JSON.stringify(serialized));
}
function saveActiveKit() {
  saveItem('beadpal.activeKit', JSON.stringify(state.activeKit));
}

// ── 工具 ──
const $ = s => document.querySelector(s);
const attribution = $('#attribution');
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};
const codeOf = color => displayCode(color[state.brand]);
const esc = s => String(s).replace(/[&<>"]/g, m => ({'&':'&','<':'<','>':'>','"':'"'}[m]));

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2200);
}

function syncKitStatus() {
  // 预设套装的调整视为一次性操作，不做未保存检查；仅自定义套装提示 dirty
  const baseline = resolveKitBaseline(state.activeKit, state.customKits);
  const dirty = baseline.isCustom && isKitDirty(state.activeKit, state.customKits, state.palette, state.workingTrays);
  const saveBtn = $('#open-save');
  const saveLabel = $('#save-label');
  if (saveBtn) saveBtn.classList.toggle('dirty', dirty);
  if (saveLabel) saveLabel.textContent = dirty ? '保存*' : '保存';
  const kitSel = $('#kit-sel');
  if (kitSel) {
    const activeValue = `${state.activeKit.type}:${state.activeKit.id}`;
    const opt = [...kitSel.options || []].find(o => o.value === activeValue);
    if (opt) opt.textContent = `${baseline.name}${dirty ? ' *' : ''}`;
  }
}

function renderKitSelect() {
  const kitSel = $('#kit-sel');
  if (!kitSel) return;
  const baseline = resolveKitBaseline(state.activeKit, state.customKits);
  const dirty = baseline.isCustom && isKitDirty(state.activeKit, state.customKits, state.palette, state.workingTrays);
  kitSel.innerHTML = '';
  const presetGroup = el('optgroup');
  presetGroup.label = '预设套装';
  for (const kit of PRESET_KITS_LIST) {
    const active = state.activeKit.type === 'preset' && state.activeKit.id === kit.id;
    const opt = el('option', '', esc(`${kit.name}${active && dirty ? ' *' : ''}`));
    opt.value = `preset:${kit.id}`;
    presetGroup.appendChild(opt);
  }
  kitSel.appendChild(presetGroup);
  if (state.customKits.length) {
    const customGroup = el('optgroup');
    customGroup.label = '我的套装';
    for (const kit of state.customKits) {
      const active = state.activeKit.type === 'custom' && state.activeKit.id === kit.id;
      const opt = el('option', '', esc(`${kit.name}${active && dirty ? ' *' : ''}`));
      opt.value = `custom:${kit.id}`;
      customGroup.appendChild(opt);
    }
    kitSel.appendChild(customGroup);
  }
  kitSel.value = `${state.activeKit.type}:${state.activeKit.id}`;
}

// 一次用户操作只保存一次，色板始终以 HEX 表示。
function updatePalette(hexes, selected) {
  let changed = 0;
  for (const hex of hexes) {
    if (!HEX_MAP.has(hex) || state.palette.has(hex) === selected) continue;
    if (selected) state.palette.add(hex);
    else state.palette.delete(hex);
    changed++;
  }
  if (changed) {
    saveItem('beadpal.palette', JSON.stringify([...state.palette]));
    syncKitStatus();
  }
  return changed;
}

let lastClickKey = null; // Shift 连选锚点
function searchTokens() {
  return state.search.trim().toUpperCase().split(/[\s,，]+/).filter(Boolean);
}
function matchesSearch(c, token) {
  if (token.startsWith('#')) return c.hex.toUpperCase().includes(token);
  const displayed = codeOf(c).toUpperCase();
  const raw = (c[state.brand] || '').toUpperCase();
  const query = normalizeCode(token);
  return displayed.includes(query) || raw.includes(token);
}
function currentScopeHexes() {
  return getKitScopeHexes(state.activeKit, state.customKits, state.palette, state.workingTrays);
}
function exactSearchResults() {
  const scope = currentScopeHexes();
  const matches = new Set();
  const unmatched = [];
  for (const token of searchTokens()) {
    if (token.startsWith('#')) {
      const color = /^#[0-9A-F]{6}$/.test(token) ? HEX_MAP.get(token) : null;
      if (color && (!scope || scope.has(color.hex))) matches.add(color.hex);
      else unmatched.push(token);
      continue;
    }
    const { hex } = resolveCode(state.brand, token);
    if (hex && (!scope || scope.has(hex))) matches.add(hex);
    else unmatched.push(token);
  }
  return { matches: [...matches].filter(hex => !state.onlySel || state.palette.has(hex)), unmatched };
}
function addExactSearch() {
  const { matches, unmatched } = exactSearchResults();
  const added = updatePalette(matches, true);
  renderLibrary();
  updateCount();
  const result = added ? `已加入 ${added} 色` : matches.length ? '匹配色号已在色板中' : '没有完整匹配的色号';
  toast(unmatched.length ? `${result}；未匹配或有歧义：${unmatched.join('、')}` : result);
}
// 标题随列表滚动，用它在滚动容器中的位置定位分组。
function groupTop(head, lib) {
  return lib.scrollTop + head.getBoundingClientRect().top - lib.getBoundingClientRect().top;
}
function maxScrollTop(lib) {
  return lib.scrollHeight - lib.clientHeight;
}
function updateRail() {
  const lib = $('#library');
  const heads = [...lib.querySelectorAll('.group-head')];
  if (!heads.length) return;
  const top = lib.scrollTop + 2;
  let current = heads[0];
  for (const head of heads) {
    if (groupTop(head, lib) <= top) current = head;
  }
  // 最后一组内容不足一屏时标题吸不了顶，滚动到底就直接判定为当前组
  if (maxScrollTop(lib) > 0 && maxScrollTop(lib) - lib.scrollTop <= 2) current = heads.at(-1);
  const activeTop = groupTop(current, lib);
  const activeIds = new Set(heads.filter(h => Math.abs(groupTop(h, lib) - activeTop) <= 4).map(h => h.id));
  for (const button of $('#rail').querySelectorAll('button')) {
    const active = activeIds.has(button.dataset.group);
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'location');
    else button.removeAttribute('aria-current');
  }
}
function renderLibrary({ scrollToHit = false } = {}) {
  const lib = $('#library');
  lib.innerHTML = '';
  lib.classList.remove('is-searching');
  const rail = $('#rail');
  rail.innerHTML = '';
  const trayLookup = buildTrayLookup(state.workingTrays);
  const scope = currentScopeHexes();
  const tokens = searchTokens();
  let colors = orderedColors(state.brand, state.view, state.workingTrays);
  if (scope) colors = colors.filter(c => scope.has(c.hex));
  if (state.onlySel) colors = colors.filter(c => state.palette.has(c.hex));

  if (!colors.length) {
    const msg = state.onlySel && !state.palette.size
      ? '当前还没有已选颜色。关掉"只看已选"，或点底部"全选" / "导入"。'
      : '没有匹配的颜色';
    lib.appendChild(el('div', 'lib-empty', msg));
    lib.appendChild(attribution);
    $('#no-hit-hint')?.classList.add('hidden');
    rail.classList.add('hidden');
    renderStudio();
    return;
  }

  const frag = document.createDocumentFragment();
  let firstTile = true;
  const createTile = (c, { showTrayBadge, dimmed, updateSelBtn }) => {
    const code = codeOf(c);
    const conflicts = codeMatches(state.brand, code);
    const amb = conflicts.length > 1;
    const isAdded = state.palette.has(c.hex);
    const isHit = tokens.length > 0 && tokens.some(t => matchesSearch(c, t));
    const trayInfo = trayLookup.get(c.hex);
    const tile = el('button', 'tile' + (isAdded ? ' added' : '') + (dimmed ? ' slot-dimmed' : '') + (isHit ? ' search-hit' : ''));
    tile.type = 'button';
    tile.tabIndex = firstTile ? 0 : -1;
    firstTile = false;
    tile.setAttribute('aria-pressed', String(isAdded));
    tile.setAttribute('aria-describedby', 'keyboard-hint');
    const trayLabel = trayInfo ? `，${trayInfo.tray.name}` : '';
    tile.setAttribute('aria-label', `${state.brand} ${code}${amb ? '，色号存在歧义' : ''}${trayLabel}，${c.hex}`);
    if (code === '—') tile.classList.add('empty-note');
    const badgeHtml = showTrayBadge && trayInfo ? `<span class="tile-tray">${esc(trayInfo.badge)}</span>` : '';
    tile.innerHTML = `${badgeHtml}
      <div class="bead" style="background:${c.hex}"></div>
      <div class="tile-code">${esc(code)}${amb ? '?' : ''}</div>`;
    const trayNote = trayInfo ? ` · ${trayInfo.tray.name}` : '';
    if (amb) tile.title = `注意：数据源中 ${code} 对应多个颜色（${conflicts.map(color => color.hex).join(' / ')}），请以实物核对${trayNote}\n点击加入/移出 · Shift+点击连选`;
    else tile.title = `${state.brand} ${code}${trayNote} · ${c.hex}\n点击加入/移出 · Shift+点击连选`;
    tile.addEventListener('click', e => {
      if (e.shiftKey && lastClickKey) {
        // 连选：把锚点与当前块之间的所有颜色加入色板
        const keys = [...lib.querySelectorAll('.tile:not(.slot-dimmed)')].map(t => t.dataset.key);
        const i1 = keys.indexOf(lastClickKey), i2 = keys.indexOf(c.hex);
        if (i1 >= 0 && i2 >= 0) {
          const range = keys.slice(Math.min(i1, i2), Math.max(i1, i2) + 1);
          const n = updatePalette(range, true);
          toast(n ? `已加入 ${n} 个颜色` : '所选颜色都已在色板中');
          lastClickKey = c.hex;
          renderLibrary();
          updateCount();
          lib.querySelector(`[data-key="${c.hex}"]`)?.focus();
          return;
        }
      }
      lastClickKey = c.hex;
      const added = !state.palette.has(c.hex);
      updatePalette([c.hex], added);
      if (state.onlySel) {
        const index = [...lib.querySelectorAll('.tile')].indexOf(tile);
        renderLibrary(); // 只看已选：移出或补回要同步刷新视图（色盘视图下更新占位状态）
        const remaining = [...lib.querySelectorAll('.tile')];
        (remaining[Math.min(index, remaining.length - 1)] || $('#only-sel')).focus();
      } else {
        tile.classList.toggle('added', added);
        tile.setAttribute('aria-pressed', String(added));
        if (added) { tile.classList.remove('pop'); void tile.offsetWidth; tile.classList.add('pop'); }
        updateSelBtn?.(); // 同步所在组的全选按钮状态
      }
      updateCount();
    });
    tile.addEventListener('keydown', e => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const grid = tile.closest('.tray-grid, .tray-grid-free') || lib;
      const tiles = [...grid.querySelectorAll('.tile')];
      const i = tiles.indexOf(tile);
      const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? tiles.length - 1 :
        Math.max(0, Math.min(tiles.length - 1, i + ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key] || 0)));
      tile.tabIndex = -1; tiles[next].tabIndex = 0; tiles[next].focus();
    });
    tile.addEventListener('focus', () => {
      for (const other of lib.querySelectorAll('.tile[tabindex="0"]')) other.tabIndex = -1;
      tile.tabIndex = 0;
    });
    tile.dataset.key = c.hex;
    return tile;
  };

  let groupCount = 0;
  const appendGroupHead = (parent, key, railLabel, items, isPresetGrid) => {
    const head = el('div', 'group-head');
    const headId = `grp-${groupCount++}`;
    head.id = headId;
    const countText = isPresetGrid && state.onlySel
      ? `已选 ${items.filter(c => state.palette.has(c.hex)).length} / ${items.length} 色`
      : `${items.length} 色`;
    head.appendChild(el('span', '', `${esc(key)} <small>${countText}</small>`));
    const selBtn = el('button', 'grp-sel');
    let allIn = false;
    const updateSelBtn = () => {
      const an = items.filter(c => state.palette.has(c.hex)).length;
      allIn = an === items.length;
      selBtn.textContent = allIn ? '移出全部' : (an ? `补全 (${items.length - an})` : '全选');
      selBtn.title = allIn ? '移出当前显示的颜色' : '加入当前显示的颜色';
      selBtn.setAttribute('aria-label', `${key}：${selBtn.textContent}当前显示的颜色`);
    };
    updateSelBtn();
    selBtn.addEventListener('click', () => {
      if (allIn) {
        updatePalette(items.map(c => c.hex), false);
        toast(`已移出 ${key} 当前显示的 ${items.length} 色`);
      } else {
        const n = updatePalette(items.map(c => c.hex), true);
        toast(n ? `${key} 已加入 ${n} 色` : `${key} 都已加入色板`);
      }
      renderLibrary();
      updateCount();
      document.getElementById(headId)?.querySelector('.grp-sel')?.focus();
    });
    head.appendChild(selBtn);
    parent.appendChild(head);
    const rb = el('button', '', esc(railLabel || key));
    rb.title = '跳到 ' + key;
    rb.dataset.group = headId;
    rb.addEventListener('click', () => {
      lib.scrollTo({ top: Math.min(groupTop(head, lib), maxScrollTop(lib)), behavior: 'smooth' });
    });
    rail.appendChild(rb);
    return updateSelBtn;
  };

  if (state.view === 'tray') {
    if (!state.workingTrays.length) {
      lib.appendChild(el('div', 'tray-hint', '当前套装未划分色盘。可在顶栏切换预设套装，或通过「导入 → 含色盘」建立色盘。'));
    }
    if (state.workingTrays.length) {
      const deck = el('div', 'tray-deck');
      for (const tray of state.workingTrays) {
        const items = tray.hexes.map(hex => HEX_MAP.get(hex)).filter(Boolean);
        if (state.onlySel && !items.some(c => state.palette.has(c.hex))) continue;
        if (!items.length) continue;
        const isPresetGrid = Boolean(tray.preset);
        const card = el('section', 'tray-card');
        const updateSelBtn = appendGroupHead(card, tray.name, tray.badge || trayBadge(tray.name), items, isPresetGrid);
        const grid = el('div', isPresetGrid ? 'tray-grid' : 'tray-grid-free');
        for (const c of items) {
          const dimmed = Boolean(isPresetGrid && state.onlySel && !state.palette.has(c.hex));
          grid.appendChild(createTile(c, { showTrayBadge: false, dimmed, updateSelBtn }));
        }
        card.appendChild(grid);
        deck.appendChild(card);
      }
      if (deck.children.length) frag.appendChild(deck);
    }
    let unassigned = orderedColors(state.brand, 'lib').filter(c => !trayLookup.has(c.hex));
    if (scope) unassigned = unassigned.filter(c => scope.has(c.hex));
    if (state.onlySel) unassigned = unassigned.filter(c => state.palette.has(c.hex));
    if (unassigned.length) {
      const key = state.workingTrays.length ? '补充色' : '未分盘';
      const railLabel = state.workingTrays.length ? '补' : '未分';
      const updateSelBtn = appendGroupHead(frag, key, railLabel, unassigned, false);
      for (const c of unassigned) {
        frag.appendChild(createTile(c, { showTrayBadge: false, dimmed: false, updateSelBtn }));
      }
    }
  } else {
    const groups = [];
    if (state.view === 'lib') {
      for (const [key, items] of groupBySeries(colors, state.brand)) {
        groups.push({ key, railLabel: key, items });
      }
    } else {
      groups.push({ key: null, railLabel: null, items: colors });
    }
    for (const { key, railLabel, items } of groups) {
      const updateSelBtn = key ? appendGroupHead(frag, key, railLabel, items, false) : null;
      for (const c of items) {
        frag.appendChild(createTile(c, { showTrayBadge: true, dimmed: false, updateSelBtn }));
      }
    }
  }

  lib.appendChild(frag);
  lib.appendChild(attribution);
  rail.classList.toggle('hidden', (state.view !== 'lib' && state.view !== 'tray') || groupCount <= 1);
  updateRail();
  const firstHit = lib.querySelector('.tile.search-hit');
  const hasQuery = tokens.length > 0;
  lib.classList.toggle('is-searching', hasQuery);
  const noHit = $('#no-hit-hint');
  if (noHit) {
    const q = state.search.trim();
    noHit.textContent = `没有匹配「${q.length > 20 ? `${q.slice(0, 20)}…` : q}」`;
    noHit.classList.toggle('hidden', !(hasQuery && !firstHit));
  }
  if (scrollToHit && firstHit && typeof lib.scrollTo === 'function') {
    const libRect = lib.getBoundingClientRect();
    const tileRect = firstHit.getBoundingClientRect();
    const targetTop = lib.scrollTop + tileRect.top - libRect.top - (lib.clientHeight - tileRect.height) / 2;
    lib.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    void firstHit.offsetWidth;
    firstHit.classList.add('hit-pulse');
  }
  renderStudio();
}

// ── 顶栏计数 ──
function updateCount() {
  const scope = currentScopeHexes();
  const baseline = resolveKitBaseline(state.activeKit, state.customKits);
  const dirty = isKitDirty(state.activeKit, state.customKits, state.palette, state.workingTrays);
  const allSelected = scope
    ? scope.size > 0 && [...scope].every(hex => state.palette.has(hex))
    : state.palette.size === BEAD_DATA.length;
  $('#sel-count').textContent = state.palette.size;
  $('#open-save').disabled = state.palette.size === 0 && !dirty && !baseline.isCustom;
  $('#deselect-all').disabled = !state.palette.size;
  $('#select-all').disabled = allSelected;
  renderStudio();
}

// 文件生成使用点击时的品牌、排序和已选颜色。
function downloadPalette(content, type, filename, count) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = el('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`已导出 ${count} 色`);
}

// ── 候选 → 核对列表 ──
let candidates = []; // 有效条目直接携带 HEX，核对期间使用当前品牌。
let importMode = 'codes'; // 'codes' | 'trays'
let trayReview = null; // { hasExplicitTrays, trays: [{ name, items }] }
let reviewSource = 'paste';

function makeIssueRow(c, trayLabel, onFix, onRemove) {
  const row = el('div', 'rv-row invalid');
  const ambNote = c.issue || (c.ambiguous ? '色号对应多个颜色，请在全库核对' : c.unparsed ? '未解析，请返回修改' : '色号不存在');
  const trayTag = trayLabel ? `<span class="rv-issue-tray">${esc(trayLabel)}</span>` : '';
  row.innerHTML = `${trayTag}<div class="rv-code">${esc(c.code)}${c.ambiguous ? '?' : ''}</div><div class="rv-status">${esc(ambNote)}</div>`;
  if (!c.ambiguous && !c.unparsed) {
    const sugs = el('div', 'rv-sugs');
    for (const suggestion of suggest(c.code, state.brand)) {
      const { hex: shex, code } = resolveCode(state.brand, suggestion);
      const chip = el('button', 'rv-sug', `<i class="mini-swatch" style="background:${shex}"></i>${esc(code)}`);
      chip.title = `替换为 ${code}（${shex}）`;
      chip.addEventListener('click', () => onFix(code, shex));
      sugs.appendChild(chip);
    }
    row.appendChild(sugs);
  }
  row.appendChild(onRemove);
  return row;
}

function makeRemoveBtn(label, onClick) {
  const rm = el('button', 'rv-remove', '✕');
  rm.type = 'button';
  rm.title = '移除这条';
  rm.setAttribute('aria-label', `移除 ${label}`);
  rm.addEventListener('click', onClick);
  return rm;
}

function makeValidCard(c, rmBtn) {
  const hex = c.hex;
  const inPal = state.palette.has(hex);
  const card = el('div', 'review-tile' + (inPal ? ' in-palette' : ''));
  card.innerHTML = `<span class="rv-swatch" style="background:${hex}" aria-hidden="true"></span><span class="review-code">${esc(c.code)}</span>${inPal ? '<span class="review-existing">已加入</span>' : ''}`;
  card.title = `${c.code} · ${hex}${inPal ? ' · 已在色板中' : ''}`;
  card.appendChild(rmBtn);
  return card;
}

function buildReview() {
  const list = $('#review-list');
  const previousScroll = list.scrollTop;
  list.innerHTML = '';

  if (reviewSource === 'tray' && trayReview) {
    const mergedAll = [];
    const issueEntries = [];
    for (const tray of trayReview.trays) {
      const { unique, merged } = dedupeCandidates(tray.items);
      tray.items = unique;
      mergedAll.push(...merged);
      for (const item of tray.items) {
        if (!item.hex) issueEntries.push({ tray, item });
      }
    }
    if (!trayReview.hasExplicitTrays && trayReview.trays.length === 1) {
      list.appendChild(el('p', 'review-notice', '未检测到盘名标题，已暂归入「导入盘 1」，可直接修改下方盘名。'));
    }
    if (mergedAll.length) {
      const codes = [...new Set(mergedAll.map(c => c.code))];
      list.appendChild(el('p', 'review-notice',
        `已自动合并 ${mergedAll.length} 个重复色号：${codes.map(esc).join('、')}`));
    }
    if (issueEntries.length) {
      const section = el('section', 'review-section review-issues');
      section.appendChild(el('h4', 'review-section-title', `需要处理 <span>${issueEntries.length}</span>`));
      for (const { tray, item } of issueEntries) {
        const rm = makeRemoveBtn(item.code, () => {
          tray.items = tray.items.filter(x => x !== item);
          buildReview();
          $('#review-list').focus();
        });
        section.appendChild(makeIssueRow(item, tray.name, (code, shex) => {
          item.code = code;
          item.hex = shex;
          buildReview();
          $('#review-list').focus();
        }, rm));
      }
      list.appendChild(section);
    }

    const activeTrays = trayReview.trays.filter(t => t.items.some(c => c.hex));
    const allValidHexes = new Set();
    let totalValid = 0;
    for (const tray of activeTrays) {
      const valid = tray.items.filter(c => c.hex);
      totalValid += valid.length;
      for (const c of valid) allValidHexes.add(c.hex);
      const section = el('section', 'review-section review-tray-group');
      const head = el('div', 'review-tray-head');
      const nameInput = el('input', 'rv-tray-name');
      nameInput.type = 'text';
      nameInput.maxLength = 24;
      nameInput.value = tray.name;
      nameInput.setAttribute('aria-label', '色盘名称');
      nameInput.addEventListener('input', () => { tray.name = nameInput.value; });
      head.append(nameInput, el('span', 'rv-tray-count', `${valid.length} 色`));
      section.appendChild(head);
      const grid = el('div', 'review-grid');
      for (const c of valid) {
        const rm = makeRemoveBtn(c.code, () => {
          tray.items = tray.items.filter(x => x !== c);
          buildReview();
          $('#review-list').focus();
        });
        grid.appendChild(makeValidCard(c, rm));
      }
      section.appendChild(grid);
      list.appendChild(section);
    }
    if (!totalValid && !issueEntries.length) {
      list.appendChild(el('p', 'review-empty', '没有待加入的颜色，请返回修改。'));
    }
    list.scrollTop = previousScroll;
    $('#review-stat').innerHTML = `有效 <b class="ok">${totalValid}</b>（${activeTrays.length} 盘） / 待处理 <b class="bad">${issueEntries.length}</b>`;
    const newCount = [...allValidHexes].filter(hex => !state.palette.has(hex)).length;
    $('#review-add').textContent = `加入色板并应用色盘（新增 ${newCount}）`;
    $('#review-add').disabled = totalValid === 0;
    $('#review').classList.remove('hidden');
    $('#tab-import').classList.add('hidden');
    $('#modal').classList.add('reviewing');
    return;
  }

  const { unique, merged } = dedupeCandidates(candidates);
  candidates = unique;
  if (merged.length) {
    const codes = [...new Set(merged.map(c => c.code))];
    list.appendChild(el('p', 'review-notice',
      `已自动合并 ${merged.length} 个重复色号：${codes.map(esc).join('、')}`));
  }
  const validItems = candidates.filter(c => c.hex);
  const invalidItems = candidates.filter(c => !c.hex);

  if (invalidItems.length) {
    const section = el('section', 'review-section review-issues');
    section.appendChild(el('h4', 'review-section-title', `需要处理 <span>${invalidItems.length}</span>`));
    for (const c of invalidItems) {
      const rm = makeRemoveBtn(c.code, () => {
        candidates = candidates.filter(x => x !== c);
        buildReview();
        $('#review-list').focus();
      });
      section.appendChild(makeIssueRow(c, '', (code, shex) => {
        c.code = code;
        c.hex = shex;
        buildReview();
        $('#review-list').focus();
      }, rm));
    }
    list.appendChild(section);
  }

  if (validItems.length) {
    const section = el('section', 'review-section');
    section.appendChild(el('h4', 'review-section-title', `有效色 <span>${validItems.length}</span>`));
    const grid = el('div', 'review-grid');
    for (const c of validItems) {
      const rm = makeRemoveBtn(c.code, () => {
        candidates = candidates.filter(x => x !== c);
        buildReview();
        $('#review-list').focus();
      });
      grid.appendChild(makeValidCard(c, rm));
    }
    section.appendChild(grid);
    list.appendChild(section);
  }
  if (!candidates.length) list.appendChild(el('p', 'review-empty', '没有待加入的颜色，请返回修改。'));
  list.scrollTop = previousScroll;
  $('#review-stat').innerHTML = `有效 <b class="ok">${validItems.length}</b> / 待处理 <b class="bad">${invalidItems.length}</b>`;
  const newCount = validItems.filter(c => !state.palette.has(c.hex)).length;
  $('#review-add').textContent = `${invalidItems.length ? '仅加入有效色' : '加入色板'}（${newCount}）`;
  $('#review-add').disabled = newCount === 0;
  $('#review').classList.remove('hidden');
  $('#tab-import').classList.add('hidden');
  $('#modal').classList.add('reviewing');
}

// ── 给 Agent 的提示词 ──
// 只要求返回色号（品牌由用户在工具中确认；要求越简单，AI 遵循度越高）；
// 保留标签排版（矩阵按行列换行），方便用户对照原图逐位核对
function agentPrompt(mode = importMode) {
  if (mode === 'trays') {
    return [
      '请按色盘逐盘识别这些拼豆色卡照片中的所有色号。',
      '注意：标签可能是旋转的，请先转正再识别；只认印在彩色六边形色块里的色号，忽略其他文字。',
      '每盘先单独占一行写明盘名（如 盘1: 或 盘A:；如果照片上没有标注盘名，请按 盘1、盘2 顺序命名）。',
      '接着按标签上的行列排版输出该盘色号：每行对应标签上的一行，行内色号用逗号分隔；数字前不补 0（如 C2 而非 C02）。',
      '不要附加任何其他文字。',
    ].join('\n');
  }
  return [
    '请识别这些拼豆色卡标签照片中的所有色号。',
    '注意：标签可能是旋转的，请先转正再识别；只认印在彩色六边形色块里的色号，忽略其他文字。',
    '色号按标签原样输出（数字前不补 0，如 C2 而非 C02）。',
    '输出时保留标签上的排版：如果色号是矩阵/行列排列，每行对应标签上的一行，行内色号用逗号分隔；不要附加任何其他文字。',
  ].join('\n');
}

function applyImportMode(mode) {
  importMode = mode === 'trays' ? 'trays' : 'codes';
  const isTrays = importMode === 'trays';
  $('#mode-codes').classList.toggle('on', !isTrays);
  $('#mode-codes').setAttribute('aria-pressed', String(!isTrays));
  $('#mode-trays').classList.toggle('on', isTrays);
  $('#mode-trays').setAttribute('aria-pressed', String(isTrays));
  $('#agent-prompt').textContent = agentPrompt(importMode);
  $('#paste-area').placeholder = isTrays
    ? '盘1:\nB3, C3, D9, E2, G1, A4\nB5, C5, D6, E4, G5, A6'
    : 'A1, A5, B12, C2, E7';
  $('#paste-mode-hint').textContent = isTrays
    ? '请按色盘分组粘贴该品牌的色号。'
    : '请粘贴该品牌的色号。';
  $('#import-secondary').classList.toggle('hidden', isTrays);
}

// ── 事件绑定 ──
// ── 调色板辅助筛选侧栏 ──
function swatchInk(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.52 ? '#141414' : '#f7f7f7';
}

async function copyHexForDraw(hex) {
  const color = HEX_MAP.get(hex);
  const code = color ? codeOf(color) : '';
  const suffix = code && code !== '—' ? `（${state.brand} ${code}）` : '';
  try {
    await navigator.clipboard.writeText(hex);
    toast(`已复制 ${hex}${suffix}`);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = hex;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      toast(`已复制 ${hex}${suffix}`);
    } catch {
      toast(`请手动复制：${hex}${suffix}`);
    }
    ta.remove();
  }
}

function renderStudio() {
  const drawer = $('#studio-drawer');
  if (!drawer || !state.studioOpen) return;

  if (state.studioFocusHex && !state.palette.has(state.studioFocusHex)) {
    state.studioFocusHex = null;
  }

  const hexes = [...state.palette];
  const total = hexes.length;
  const trayLookup = buildTrayLookup(state.workingTrays);

  const metaEl = $('#studio-meta');
  if (metaEl) metaEl.textContent = `${total} 色`;

  for (const btn of (document.querySelectorAll?.('.studio-mode-btn') || [])) {
    const active = btn.dataset.studioView === state.studioView;
    btn.classList.toggle('on', active);
    btn.setAttribute('aria-pressed', String(active));
  }

  const body = $('#studio-body');
  const inspector = $('#studio-inspector');

  if (!total) {
    inspector.classList.add('hidden');
    body.innerHTML = '<div class="studio-empty">在左侧挑选或导入颜色后，这里会按色阶呈现配色。</div>';
    return;
  }

  const { pairs, flagged } = findSimilarPairs(hexes, 10);
  const ramps = buildColorRamps(hexes);

  body.innerHTML = '';
  const onSelectSwatch = hex => {
    state.studioFocusHex = hex;
    copyHexForDraw(hex);
    renderStudio();
  };

  if (state.studioView === 'ramps') {
    const rampsWrap = el('div', 'studio-ramps');
    for (const ramp of ramps) {
      const row = el('div', 'studio-ramp-row');
      const head = el('div', 'studio-ramp-head');
      head.append(el('span', '', esc(ramp.name)), el('span', '', `${ramp.hexes.length}`));
      const strip = el('div', 'studio-ramp-strip');
      for (const hex of ramp.hexes) {
        const c = HEX_MAP.get(hex);
        const code = codeOf(c);
        const trayInfo = trayLookup.get(hex);
        const sw = el('button', 'studio-swatch' + (state.studioFocusHex === hex ? ' is-focused' : ''));
        sw.type = 'button';
        sw.style.background = hex;
        sw.style.color = swatchInk(hex);
        sw.title = `${state.brand} ${code}${trayInfo ? ` · ${trayInfo.tray.name}` : ''} · ${hex}`;
        sw.innerHTML = `<span class="studio-swatch-code">${esc(code)}</span>` +
          (trayInfo ? `<span class="studio-swatch-tray">${esc(trayInfo.badge)}</span>` : '') +
          (flagged.has(hex) ? '<span class="studio-dup-dot" title="存在相近色"></span>' : '');
        sw.addEventListener('click', () => onSelectSwatch(hex));
        strip.appendChild(sw);
      }
      row.append(head, strip);
      rampsWrap.appendChild(row);
    }
    body.appendChild(rampsWrap);
  } else if (state.studioView === 'map') {
    const mapBox = el('div', 'studio-map-box');
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 380 230');
    svg.setAttribute('class', 'studio-map-svg');
    const padL = 34, padR = 16, padT = 18, padB = 28;
    const plotW = 380 - padL - padR;
    const plotH = 230 - padT - padB;

    const addLine = (x1, y1, x2, y2, dash) => {
      const ln = document.createElementNS(svgNS, 'line');
      ln.setAttribute('x1', String(x1)); ln.setAttribute('y1', String(y1));
      ln.setAttribute('x2', String(x2)); ln.setAttribute('y2', String(y2));
      ln.setAttribute('stroke', dash ? '#2c2f37' : '#50535e');
      ln.setAttribute('stroke-width', dash ? '1' : '1.2');
      if (dash) ln.setAttribute('stroke-dasharray', '3 4');
      svg.appendChild(ln);
    };
    [25, 50, 75].forEach(lv => {
      const y = padT + plotH * (1 - lv / 100);
      addLine(padL, y, padL + plotW, y, true);
    });
    addLine(padL, padT, padL, padT + plotH, false);
    addLine(padL, padT + plotH, padL + plotW, padT + plotH, false);

    const addTxt = (x, y, txt, anchor = 'middle') => {
      const t = document.createElementNS(svgNS, 'text');
      t.setAttribute('x', String(x)); t.setAttribute('y', String(y));
      t.setAttribute('text-anchor', anchor);
      t.setAttribute('font-size', '10.5');
      t.setAttribute('fill', '#9a97a0');
      t.textContent = txt;
      svg.appendChild(t);
    };
    addTxt(padL - 6, padT + 6, '亮', 'end');
    addTxt(padL - 6, padT + plotH, '暗', 'end');
    addTxt(padL + 8, padT + plotH + 18, '红/橙', 'start');
    addTxt(padL + plotW * 0.34, padT + plotH + 18, '绿', 'middle');
    addTxt(padL + plotW * 0.62, padT + plotH + 18, '蓝/紫', 'middle');
    addTxt(padL + plotW - 4, padT + plotH + 18, '中性', 'end');

    const pointOf = hex => {
      const [h, s] = hexToHsl(hex);
      const [L, a, b] = labOf(hex);
      const neutral = s < 0.12 || Math.hypot(a, b) < 10;
      const xFrac = neutral ? 0.94 : (h / 360) * 0.84 + 0.03;
      return {
        x: padL + xFrac * plotW,
        y: padT + plotH * (1 - Math.min(100, Math.max(0, L)) / 100),
      };
    };

    for (const pair of pairs) {
      const pa = pointOf(pair.a), pb = pointOf(pair.b);
      const ln = document.createElementNS(svgNS, 'line');
      ln.setAttribute('x1', String(pa.x)); ln.setAttribute('y1', String(pa.y));
      ln.setAttribute('x2', String(pb.x)); ln.setAttribute('y2', String(pb.y));
      ln.setAttribute('stroke', '#e8a33d');
      ln.setAttribute('stroke-width', '1.5');
      ln.setAttribute('stroke-dasharray', '3 2');
      svg.appendChild(ln);
    }

    for (const hex of hexes) {
      const c = HEX_MAP.get(hex);
      const pt = pointOf(hex);
      const focused = state.studioFocusHex === hex;
      const g = document.createElementNS(svgNS, 'g');
      g.setAttribute('class', 'studio-map-dot');
      const dot = document.createElementNS(svgNS, 'circle');
      dot.setAttribute('cx', String(pt.x));
      dot.setAttribute('cy', String(pt.y));
      dot.setAttribute('r', focused ? '10' : '8.5');
      dot.setAttribute('fill', hex);
      dot.setAttribute('stroke', focused ? '#ffffff' : (flagged.has(hex) ? '#e8a33d' : '#16171b'));
      dot.setAttribute('stroke-width', focused ? '2' : '1.4');
      const title = document.createElementNS(svgNS, 'title');
      title.textContent = `${state.brand} ${codeOf(c)} · ${hex}`;
      g.append(dot, title);
      g.addEventListener('click', () => onSelectSwatch(hex));
      svg.appendChild(g);
    }
    mapBox.appendChild(svg);
    body.appendChild(mapBox);
  } else {
    renderStudio3D(body, hexes, pairs, flagged, onSelectSwatch);
  }

  // 底部属性栏：当前色 + 相近 / 明暗 / 互补（统一增删）
  const focusHex = state.studioFocusHex || hexes[0];
  if (!focusHex || !HEX_MAP.has(focusHex)) {
    inspector.classList.add('hidden');
    return;
  }
  state.studioFocusHex = focusHex;
  const focusColor = HEX_MAP.get(focusHex);
  const focusCode = codeOf(focusColor);
  const focusTray = trayLookup.get(focusHex);
  const simSiblings = pairs
    .filter(p => p.a === focusHex || p.b === focusHex)
    .map(p => (p.a === focusHex ? p.b : p.a));

  inspector.classList.remove('hidden');
  inspector.innerHTML = '';

  const head = el('div', 'studio-ins-head');
  const sw = el('div', 'studio-ins-swatch');
  sw.style.background = focusHex;
  const [fh, fs, fl] = hexToHsl(focusHex);
  const fv = fl + fs * Math.min(fl, 1 - fl);
  const fsv = fv === 0 ? 0 : 2 * (1 - fl / fv);
  const hueDeg = Math.round(fh) % 360;
  const hslText = `HSL ${hueDeg}° ${Math.round(fs * 100)}% ${Math.round(fl * 100)}%`;
  const hsvText = `HSV ${hueDeg}° ${Math.round(fsv * 100)}% ${Math.round(fv * 100)}%`;

  const info = el('div', 'studio-ins-info');
  const mainLine = el('div', 'studio-ins-main');
  mainLine.append(el('span', 'studio-ins-code', esc(focusCode)));
  if (focusTray) mainLine.append(el('span', 'studio-ins-tray', esc(focusTray.tray.name)));
  mainLine.append(el('span', 'studio-ins-sub', esc(focusHex)));
  info.append(mainLine, el('div', 'studio-ins-models', esc(`${hslText} · ${hsvText}`)));
  const actions = el('div', 'studio-ins-actions');
  const copyBtn = el('button', 'studio-mini-btn', '复制');
  copyBtn.type = 'button';
  copyBtn.title = `复制 ${focusHex}`;
  copyBtn.addEventListener('click', () => copyHexForDraw(focusHex));
  actions.appendChild(copyBtn);

  const rmBtn = el('button', 'studio-mini-btn danger', '移出');
  rmBtn.type = 'button';
  rmBtn.addEventListener('click', () => {
    updatePalette([focusHex], false);
    state.studioFocusHex = null;
    updateCount();
    renderLibrary();
  });
  actions.appendChild(rmBtn);
  head.append(sw, info, actions);
  inspector.appendChild(head);

  const scope = currentScopeHexes();
  const alts = findKitAlternatives(focusHex, scope, state.palette, 5);
  const rowsWrap = el('div', 'studio-alt-rows');

  const simSet = new Set(simSiblings);
  const focusLab = labOf(focusHex);
  const similarMap = new Map();
  for (const item of alts.nearest) {
    similarMap.set(item.hex, item);
  }
  for (const h of simSiblings) {
    if (!similarMap.has(h) && HEX_MAP.has(h)) {
      const de = deltaE76(focusLab, labOf(h));
      similarMap.set(h, { hex: h, deltaE: Math.round(de * 10) / 10 });
    }
  }
  const similarItems = [...similarMap.values()].sort((a, b) => a.deltaE - b.deltaE);

  const addAltLine = (label, items) => {
    if (!items.length) return;
    const line = el('div', 'studio-alt-line');
    line.appendChild(el('span', 'studio-alt-tag', esc(label)));
    const row = el('div', 'studio-alt-row');
    for (const item of items) {
      const c = HEX_MAP.get(item.hex);
      const code = codeOf(c);
      const isSel = state.palette.has(item.hex);
      const isSimFlag = simSet.has(item.hex);
      const chip = el('button', 'studio-alt-chip' + (isSel ? ' is-selected' : ''));
      chip.type = 'button';
      chip.title = `${isSel ? '从色板移出' : '加入色板'} ${code}（${item.hex}${isSimFlag ? ' · 相近色' : ''}）`;
      chip.innerHTML = `<span class="studio-alt-dot" style="background:${item.hex}"></span>${esc(code)}` +
        (isSimFlag ? '<span class="studio-alt-sim-dot" aria-hidden="true"></span>' : '');
      chip.addEventListener('click', () => {
        const adding = !state.palette.has(item.hex);
        updatePalette([item.hex], adding);
        updateCount();
        renderLibrary();
      });
      row.appendChild(chip);
    }
    line.appendChild(row);
    rowsWrap.appendChild(line);
  };

  addAltLine('相近', similarItems);
  const shades = [
    ...alts.darker.slice(0, 2).reverse(),
    ...alts.lighter.slice(0, 2),
  ];
  addAltLine('明暗', shades);
  addAltLine('互补', alts.complementary.slice(0, 4));

  if (rowsWrap.children.length) inspector.appendChild(rowsWrap);
}

function renderStudio3D(container, hexes, pairs, flagged, onSelectSwatch) {
  const box = el('div', 'studio-3d-box');
  const canvas = document.createElement('canvas');
  canvas.className = 'studio-3d-canvas';
  const bar = el('div', 'studio-3d-bar');
  const hint = el('div', 'studio-3d-hint', '拖拽旋转 · 点击选色');
  box.append(canvas, bar, hint);
  container.appendChild(box);

  const presets = [
    { label: '斜视', yaw: -0.62, pitch: 0.42 },
    { label: '俯视', yaw: 0, pitch: 1.54 },
    { label: '平视', yaw: -0.62, pitch: 0.02 },
  ];

  // 标准 HSL 双圆锥坐标：H 为方位角，L 为纵轴（-1 黑 → 0 赤道 → +1 白），半径 r = S * (1 - |2L - 1|)
  const nodes = hexes.map(hex => {
    const [h, s, l] = hexToHsl(hex);
    const ang = (h * Math.PI) / 180;
    const radius = s * (1 - Math.abs(2 * l - 1));
    const c = HEX_MAP.get(hex);
    return {
      hex,
      code: codeOf(c),
      x: radius * Math.cos(ang),
      y: 2 * l - 1,
      z: radius * Math.sin(ang),
      flagged: flagged.has(hex),
      focused: state.studioFocusHex === hex,
    };
  });

  // 标准 HSL 赤道色相环（L=50%, S=100%，72 段）
  const ringSteps = 72;
  const ringPts = [];
  for (let i = 0; i <= ringSteps; i++) {
    const deg = (i / ringSteps) * 360;
    const th = (deg * Math.PI) / 180;
    ringPts.push({
      x: Math.cos(th),
      z: Math.sin(th),
      color: `hsl(${deg}, 100%, 50%)`,
    });
  }

  // 标准 6 原色/间色方位角（0° 红 / 60° 黄 / 120° 绿 / 180° 青 / 240° 蓝 / 300° 紫）
  const refHues = [
    { label: '红', deg: 0, color: 'hsl(0, 90%, 60%)' },
    { label: '黄', deg: 60, color: 'hsl(60, 90%, 55%)' },
    { label: '绿', deg: 120, color: 'hsl(120, 75%, 55%)' },
    { label: '青', deg: 180, color: 'hsl(180, 80%, 55%)' },
    { label: '蓝', deg: 240, color: 'hsl(225, 95%, 68%)' },
    { label: '紫', deg: 300, color: 'hsl(300, 80%, 65%)' },
  ].map(r => ({ ...r, ang: (r.deg * Math.PI) / 180 }));

  let projected = [];
  let hoveredHex = null;

  const projectPoint = (x, y, z, cx, cy, scale) => {
    const cyaw = Math.cos(state.studio3dYaw), syaw = Math.sin(state.studio3dYaw);
    const cpitch = Math.cos(state.studio3dPitch), spitch = Math.sin(state.studio3dPitch);
    const x1 = x * cyaw - z * syaw;
    const z1 = x * syaw + z * cyaw;
    const y2 = y * cpitch - z1 * spitch;
    const z2 = y * spitch + z1 * cpitch;
    return {
      sx: cx + x1 * scale,
      sy: cy - y2 * scale,
      depth: z2,
    };
  };

  const draw = () => {
    const w = box.clientWidth || 340;
    const h = 270;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const cx = w / 2;
    const cy = h / 2 + 4;
    const scale = Math.min(w, h) * 0.36;

    // 1. 轻参考线框：双锥经线 + 轻度高饱和赤道色相环 + 垂直明度（黑→白）渐变轴
    const pTop = projectPoint(0, 1.0, 0, cx, cy, scale);
    const pBot = projectPoint(0, -1.0, 0, cx, cy, scale);

    ctx.strokeStyle = 'rgba(255,255,255,0.055)';
    ctx.lineWidth = 1;
    for (let k = 0; k < 6; k++) {
      const th = (k / 6) * Math.PI * 2;
      const pe = projectPoint(Math.cos(th) * 1.0, 0, Math.sin(th) * 1.0, cx, cy, scale);
      ctx.beginPath();
      ctx.moveTo(pTop.sx, pTop.sy);
      ctx.lineTo(pe.sx, pe.sy);
      ctx.lineTo(pBot.sx, pBot.sy);
      ctx.stroke();
    }

    // 轻度高饱和赤道色相环（按真实 LAB 角度逐段着轻色）
    const projRing = ringPts.map(pt => ({ ...pt, ...projectPoint(pt.x, 0, pt.z, cx, cy, scale) }));
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.42;
    for (let i = 0; i < ringSteps; i++) {
      const p0 = projRing[i], p1 = projRing[i + 1];
      ctx.strokeStyle = p0.color;
      ctx.beginPath();
      ctx.moveTo(p0.sx, p0.sy);
      ctx.lineTo(p1.sx, p1.sy);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 垂直感知明度轴（底部纯黑 → 中间中性灰 → 顶部纯白）
    const axisDist = Math.hypot(pTop.sx - pBot.sx, pTop.sy - pBot.sy);
    if (axisDist > 2) {
      // 极轻底层外衬，确保深色背景下黑端也能看出轴线位置
      ctx.strokeStyle = 'rgba(255,255,255,0.10)';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pBot.sx, pBot.sy);
      ctx.lineTo(pTop.sx, pTop.sy);
      ctx.stroke();

      const grad = ctx.createLinearGradient(pBot.sx, pBot.sy, pTop.sx, pTop.sy);
      grad.addColorStop(0, '#0a0a0c');
      grad.addColorStop(0.5, '#7e8088');
      grad.addColorStop(1, '#f5f5f7');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(pBot.sx, pBot.sy);
      ctx.lineTo(pTop.sx, pTop.sy);
      ctx.stroke();
    }

    // 顶部白点 / 底部黑点极标
    ctx.beginPath();
    ctx.arc(pTop.sx, pTop.sy, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#f5f5f7';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(pBot.sx, pBot.sy, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#09090b';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = '10px -apple-system, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(245,245,247,0.68)';
    ctx.fillText('亮 · 白', pTop.sx, pTop.sy - 11);
    ctx.fillStyle = 'rgba(180,178,186,0.55)';
    ctx.fillText('暗 · 黑', pBot.sx, pBot.sy + 11);

    // 赤道色相参考字标
    for (const ref of refHues) {
      const p = projectPoint(Math.cos(ref.ang) * 1.12, 0, Math.sin(ref.ang) * 1.12, cx, cy, scale);
      ctx.fillStyle = ref.color;
      ctx.globalAlpha = 0.65;
      ctx.fillText(ref.label, p.sx, p.sy);
      ctx.globalAlpha = 1;
    }

    // 2. 投影所有色点
    projected = nodes.map(n => {
      const p = projectPoint(n.x, n.y, n.z, cx, cy, scale);
      const baseR = n.focused ? 8.5 : (hoveredHex === n.hex ? 8 : 6.6);
      return { ...n, sx: p.sx, sy: p.sy, depth: p.depth, r: baseR * (0.9 + 0.12 * p.depth) };
    });
    const projByHex = new Map(projected.map(p => [p.hex, p]));

    // 3. 近色虚线连线
    ctx.strokeStyle = 'rgba(232, 163, 61, 0.75)';
    ctx.lineWidth = 1.3;
    ctx.setLineDash([3, 2]);
    for (const pair of pairs) {
      const pa = projByHex.get(pair.a);
      const pb = projByHex.get(pair.b);
      if (!pa || !pb) continue;
      ctx.beginPath();
      ctx.moveTo(pa.sx, pa.sy);
      ctx.lineTo(pb.sx, pb.sy);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 4. 按深度从远到近绘制色球（近处自然遮挡远处）
    projected.sort((a, b) => a.depth - b.depth);
    for (const p of projected) {
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, p.r, 0, Math.PI * 2);
      ctx.fillStyle = p.hex;
      ctx.fill();

      // 轻微立体高光
      ctx.beginPath();
      ctx.arc(p.sx - p.r * 0.28, p.sy - p.r * 0.28, p.r * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fill();

      // 描边：聚焦白圈 > 近色琥珀圈 > 常规深灰描边
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, p.r, 0, Math.PI * 2);
      if (p.focused) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
      } else if (p.flagged) {
        ctx.strokeStyle = '#e8a33d';
        ctx.lineWidth = 1.5;
      } else {
        ctx.strokeStyle = 'rgba(22,23,27,0.85)';
        ctx.lineWidth = 1.1;
      }
      ctx.stroke();
    }

    // 聚焦色或悬停色轻字标
    const labelTarget = projByHex.get(hoveredHex) || projByHex.get(state.studioFocusHex);
    if (labelTarget) {
      ctx.font = '600 11px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = 'rgba(22,23,27,0.82)';
      const tw = ctx.measureText(labelTarget.code).width + 8;
      ctx.fillRect(labelTarget.sx - tw / 2, labelTarget.sy - labelTarget.r - 17, tw, 14);
      ctx.fillStyle = '#e8e6e1';
      ctx.fillText(labelTarget.code, labelTarget.sx, labelTarget.sy - labelTarget.r - 4);
    }
  };

  const hitTest = (clientX, clientY) => {
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    // 从前到后（depth 大的优先）命中测试
    for (let i = projected.length - 1; i >= 0; i--) {
      const p = projected[i];
      const dx = mx - p.sx, dy = my - p.sy;
      if (dx * dx + dy * dy <= (p.r + 3) * (p.r + 3)) return p;
    }
    return null;
  };

  for (const pr of presets) {
    const btn = el('button', 'studio-3d-preset', pr.label);
    btn.type = 'button';
    btn.addEventListener('click', () => {
      state.studio3dYaw = pr.yaw;
      state.studio3dPitch = pr.pitch;
      draw();
    });
    bar.appendChild(btn);
  }

  let dragging = false;
  let moved = false;
  let lastX = 0, lastY = 0;

  canvas.addEventListener('pointerdown', e => {
    dragging = true;
    moved = false;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('is-dragging');
  });

  canvas.addEventListener('pointermove', e => {
    if (dragging) {
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
      lastX = e.clientX;
      lastY = e.clientY;
      state.studio3dYaw += dx * 0.011;
      state.studio3dPitch = Math.max(-1.54, Math.min(1.54, state.studio3dPitch + dy * 0.011));
      draw();
      return;
    }
    const hit = hitTest(e.clientX, e.clientY);
    const nextHover = hit ? hit.hex : null;
    if (nextHover !== hoveredHex) {
      hoveredHex = nextHover;
      canvas.classList.toggle('is-hovering', !!hit);
      hint.textContent = hit ? `${state.brand} ${hit.code} · ${hit.hex}` : '拖拽旋转 · 点击选色';
      draw();
    }
  });

  const endDrag = e => {
    if (!dragging) return;
    dragging = false;
    canvas.classList.remove('is-dragging');
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (!moved) {
      const hit = hitTest(e.clientX, e.clientY);
      if (hit) onSelectSwatch(hit.hex);
    }
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  requestAnimationFrame(draw);
}

function bind() {
  // 品牌选择（下拉，低频设置）
  const sel = $('#brand-sel');
  for (const b of BRANDS) {
    const opt = el('option', '', esc(b));
    opt.value = b;
    sel.appendChild(opt);
  }
  sel.value = state.brand;
  sel.addEventListener('change', () => {
    state.brand = sel.value;
    lastClickKey = null;
    searchBox.value = '';
    state.search = '';
    searchWrap.classList.remove('open');
    if (!modal.classList.contains('hidden')) closeModal();
    $('#paste-brand').textContent = state.brand;
    saveItem('beadpal.brand', state.brand);
    renderLibrary();
    updateCount();
    toast(state.palette.size ? `已切换到 ${state.brand}，保留 ${state.palette.size} 个已选颜色` : `已切换到 ${state.brand}`);
  });

  // 轻量确认 / 命名弹窗
  const kitDialog = $('#kit-dialog');
  let kitDialogHandler = null;
  let kitDialogReturnFocus = null;
  const closeKitDialog = (restoreFocus = true) => {
    kitDialog.classList.add('hidden');
    kitDialogHandler = null;
    if (restoreFocus && kitDialogReturnFocus) kitDialogReturnFocus.focus();
    kitDialogReturnFocus = null;
  };
  const openKitDialog = ({ title, msg, inputValue, placeholder, confirmText, danger, returnFocus, onConfirm }) => {
    kitDialogReturnFocus = returnFocus || document.activeElement;
    kitDialogHandler = onConfirm;
    $('#kit-dialog-title').textContent = title;
    const msgEl = $('#kit-dialog-msg');
    if (msg) { msgEl.textContent = msg; msgEl.classList.remove('hidden'); }
    else msgEl.classList.add('hidden');
    const inputWrap = $('#kit-dialog-input-wrap');
    const inputEl = $('#kit-dialog-input');
    if (inputValue != null) {
      inputWrap.classList.remove('hidden');
      inputEl.value = inputValue;
      inputEl.placeholder = placeholder || '输入套装名称';
    } else {
      inputWrap.classList.add('hidden');
    }
    const confirmBtn = $('#kit-dialog-confirm');
    confirmBtn.textContent = confirmText || '确定';
    confirmBtn.classList.toggle('danger', Boolean(danger));
    kitDialog.classList.remove('hidden');
    if (inputValue != null) { inputEl.focus(); inputEl.select(); }
    else confirmBtn.focus();
  };
  $('#kit-dialog-close').addEventListener('click', () => closeKitDialog(true));
  $('#kit-dialog-cancel').addEventListener('click', () => closeKitDialog(true));
  kitDialog.addEventListener('click', e => { if (e.target === kitDialog) closeKitDialog(true); });
  kitDialog.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); closeKitDialog(true); return; }
    if (e.key !== 'Tab') return;
    const focusable = [...kitDialog.querySelectorAll('button:not(:disabled), input')].filter(n => n.getClientRects().length);
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  $('#kit-dialog-form').addEventListener('submit', e => {
    e.preventDefault();
    if (!kitDialogHandler) return;
    const inputWrap = $('#kit-dialog-input-wrap');
    const val = inputWrap.classList.contains('hidden') ? null : $('#kit-dialog-input').value.trim();
    if (val === '') { toast('请输入套装名称'); $('#kit-dialog-input').focus(); return; }
    const cb = kitDialogHandler;
    closeKitDialog(true);
    cb(val);
  });

  // 套装应用 & 顶栏纯切换
  const applyKit = (type, id) => {
    const baseline = resolveKitBaseline({ type, id }, state.customKits);
    state.activeKit = baseline.ref;
    state.palette = new Set(baseline.colors);
    state.workingTrays = baseline.trays.map(t => t.preset ? t : { ...t, hexes: [...t.hexes] });
    lastClickKey = null;
    saveActiveKit();
    saveItem('beadpal.palette', JSON.stringify([...state.palette]));
    saveWorkingTrays();
    renderKitSelect();
    syncKitStatus();
    renderLibrary();
    updateCount();
    toast(state.palette.size ? `已切换到 ${baseline.name}（${state.palette.size} 色）` : `已切换到 ${baseline.name}`);
  };
  $('#kit-sel').addEventListener('change', e => {
    const [type, ...rest] = e.target.value.split(':');
    const id = rest.join(':');
    if (type === state.activeKit.type && id === state.activeKit.id) return;
    const curBaseline = resolveKitBaseline(state.activeKit, state.customKits);
    const nextBaseline = resolveKitBaseline({ type, id }, state.customKits);
    // 预设套装的调整是一次性操作，切换直接生效；仅自定义套装有未保存修改时确认
    if (curBaseline.isCustom && isKitDirty(state.activeKit, state.customKits, state.palette, state.workingTrays)) {
      renderKitSelect(); // 暂保持当前选项，确认后再切换
      openKitDialog({
        title: '切换套装',
        msg: `当前对「${curBaseline.name}」的修改尚未保存。确定要放弃修改并切换到「${nextBaseline.name}」吗？`,
        confirmText: '放弃并切换',
        danger: true,
        returnFocus: $('#kit-sel'),
        onConfirm: () => applyKit(type, id),
      });
      return;
    }
    applyKit(type, id);
  });

  // 视图排序（下拉）
  $('#view-sel').value = state.view;
  $('#view-sel').addEventListener('change', e => {
    state.view = e.target.value;
    lastClickKey = null;
    renderLibrary();
  });
  // 色卡样式（下拉）：拼豆 / 纯色
  const styleSel = $('#style-sel');
  styleSel.value = state.tileStyle;
  styleSel.addEventListener('change', e => {
    state.tileStyle = e.target.value;
    saveItem('beadpal.tileStyle', state.tileStyle);
    $('#library').classList.toggle('flat-style', state.tileStyle === 'flat');
  });
  // 只看已选（底部 dock）
  $('#only-sel').addEventListener('click', () => {
    state.onlySel = !state.onlySel;
    $('#only-sel').classList.toggle('on', state.onlySel);
    $('#only-sel').setAttribute('aria-pressed', String(state.onlySel));
    renderLibrary();
  });
  // 调色板辅助侧栏开关
  const toggleStudio = (open) => {
    state.studioOpen = typeof open === 'boolean' ? open : !state.studioOpen;
    $('#studio-drawer').classList.toggle('hidden', !state.studioOpen);
    $('#open-studio').classList.toggle('on', state.studioOpen);
    $('#open-studio').setAttribute('aria-pressed', String(state.studioOpen));
    if (state.studioOpen) renderStudio();
  };
  $('#open-studio').addEventListener('click', () => toggleStudio());
  $('#studio-close').addEventListener('click', () => toggleStudio(false));
  for (const btn of (document.querySelectorAll?.('.studio-mode-btn') || [])) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.studioView;
      if (!next || next === state.studioView) return;
      state.studioView = next;
      renderStudio();
    });
  }
  // 搜索：图标原地展开为输入框，失焦/Esc 收起还原
  const searchBox = $('#search');
  const searchWrap = $('#search-wrap');
  const closeSearch = () => {
    searchBox.value = '';
    state.search = '';
    searchWrap.classList.remove('open');
    renderLibrary();
  };
  $('#search-toggle').addEventListener('click', () => {
    searchWrap.classList.add('open');
    searchBox.focus();
  });
  searchBox.addEventListener('blur', () => {
    if (!searchBox.value.trim()) searchWrap.classList.remove('open');
  });
  searchBox.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); closeSearch(); searchBox.blur(); }
    else if (e.key === 'Enter' && searchTokens().length) {
      e.preventDefault();
      addExactSearch();
    }
  });
  searchBox.addEventListener('input', e => {
    state.search = e.target.value;
    renderLibrary({ scrollToHit: true });
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (!modal.classList.contains('hidden') || !kitDialog.classList.contains('hidden') || !saveMenu.classList.contains('hidden')) return;
    if (state.search || searchWrap.classList.contains('open')) {
      e.preventDefault();
      closeSearch();
      if (document.activeElement === searchBox) searchBox.blur();
    }
  });
  $('#library').addEventListener('scroll', updateRail, { passive: true });
  window.addEventListener('resize', updateRail);

  // 底部 Dock 统一保存 / 导出上拉菜单
  const saveControl = $('#save-control');
  const saveMenu = $('#save-menu');
  const saveButton = $('#open-save');
  const closeSaveMenu = (restoreFocus = false) => {
    saveMenu.classList.add('hidden');
    saveButton.setAttribute('aria-expanded', 'false');
    if (restoreFocus) saveButton.focus();
  };
  const buildSaveMenu = () => {
    saveMenu.innerHTML = '';
    const baseline = resolveKitBaseline(state.activeKit, state.customKits);
    const dirty = isKitDirty(state.activeKit, state.customKits, state.palette, state.workingTrays);
    const canSaveAs = state.palette.size > 0 || state.workingTrays.length > 0;
    const canExport = state.palette.size > 0;

    const addSectionTitle = text => saveMenu.appendChild(el('div', 'dock-menu-title', esc(text)));
    const addMenuItem = (label, onClick, { disabled = false, danger = false, suffix = '' } = {}) => {
      const html = suffix ? `${esc(label)}<span>${esc(suffix)}</span>` : esc(label);
      const btn = el('button', danger ? 'danger' : '', html);
      btn.type = 'button';
      btn.role = 'menuitem';
      btn.disabled = disabled;
      btn.addEventListener('click', () => { closeSaveMenu(true); onClick(); });
      saveMenu.appendChild(btn);
    };

    const doSaveAs = () => {
      const suggestName = baseline.isCustom
        ? `${baseline.name} 副本`
        : (baseline.ref.id === DEFAULT_KIT_REF.id ? '' : `我的 ${baseline.name}`);
      openKitDialog({
        title: '另存为新套装',
        inputValue: suggestName,
        placeholder: '输入套装名称，例如：我的 144 常用',
        confirmText: '保存',
        returnFocus: saveButton,
        onConfirm: name => {
          const id = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          const newKit = {
            id,
            name,
            colors: [...state.palette],
            baseKitId: baseline.isCustom ? null : baseline.ref.id,
            trays: state.workingTrays.map(t => t.preset ? t : { ...t, hexes: [...t.hexes] }),
            updatedAt: Date.now(),
          };
          state.customKits.push(newKit);
          state.activeKit = { type: 'custom', id };
          saveCustomKits();
          saveActiveKit();
          renderKitSelect();
          syncKitStatus();
          updateCount();
          toast(`已保存自定义套装「${name}」`);
        },
      });
    };

    addSectionTitle('存到我的套装');
    if (baseline.isCustom) {
      addMenuItem('保存当前修改', () => {
        const target = state.customKits.find(k => k.id === baseline.ref.id);
        if (!target) return;
        target.colors = [...state.palette];
        target.trays = state.workingTrays.map(t => t.preset ? t : { ...t, hexes: [...t.hexes] });
        target.updatedAt = Date.now();
        saveCustomKits();
        renderKitSelect();
        syncKitStatus();
        updateCount();
        toast(`已保存「${target.name}」`);
      }, { disabled: !dirty });
      addMenuItem('另存为新套装…', doSaveAs, { disabled: !canSaveAs });
      if (dirty) addMenuItem('还原修改', () => applyKit('custom', baseline.ref.id));
      addMenuItem('重命名…', () => {
        openKitDialog({
          title: '重命名套装',
          inputValue: baseline.name,
          placeholder: '输入新名称',
          confirmText: '确定',
          returnFocus: saveButton,
          onConfirm: name => {
            const target = state.customKits.find(k => k.id === baseline.ref.id);
            if (!target) return;
            target.name = name;
            target.updatedAt = Date.now();
            saveCustomKits();
            renderKitSelect();
            syncKitStatus();
            toast(`已重命名为「${name}」`);
          },
        });
      });
      addMenuItem('删除此套装', () => {
        openKitDialog({
          title: '删除套装',
          msg: `确定要删除自定义套装「${baseline.name}」吗？此操作无法撤销。`,
          confirmText: '删除',
          danger: true,
          returnFocus: saveButton,
          onConfirm: () => {
            state.customKits = state.customKits.filter(k => k.id !== baseline.ref.id);
            saveCustomKits();
            applyKit('preset', DEFAULT_KIT_REF.id);
            toast(`已删除「${baseline.name}」`);
          },
        });
      }, { danger: true });
    } else {
      addMenuItem('另存为新套装…', doSaveAs, { disabled: !canSaveAs });
    }

    saveMenu.appendChild(el('div', 'dock-menu-sep'));
    addSectionTitle(`存为文件（${state.palette.size} 色）`);
    addMenuItem('GPL 色板', () => {
      try {
        const snapshot = paletteForExport(state.brand, state.view, state.palette, state.workingTrays);
        const count = snapshot.colors.length;
        downloadPalette(makeGpl(snapshot), 'text/plain', `${snapshot.brand}-${count}.gpl`, count);
      } catch (error) { console.error(error); toast('导出失败，请重试'); }
    }, { disabled: !canExport, suffix: '.gpl' });
    addMenuItem('Excel 表格', async () => {
      try {
        const snapshot = paletteForExport(state.brand, state.view, state.palette, state.workingTrays);
        const count = snapshot.colors.length;
        const bytes = await makeExcel(snapshot, ExcelJS).xlsx.writeBuffer();
        downloadPalette(bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `${snapshot.brand}-${count}.xlsx`, count);
      } catch (error) { console.error(error); toast('Excel 导出失败，请重试'); }
    }, { disabled: !canExport, suffix: '.xlsx' });
  };
  saveButton.addEventListener('click', () => {
    if (!saveMenu.classList.contains('hidden')) { closeSaveMenu(); return; }
    clearTimeout(toastTimer);
    $('#toast').classList.add('hidden');
    buildSaveMenu();
    saveMenu.classList.remove('hidden');
    saveButton.setAttribute('aria-expanded', 'true');
    saveMenu.querySelector('button:not(:disabled)')?.focus();
  });
  document.addEventListener('click', e => { if (!saveControl.contains(e.target)) closeSaveMenu(); });
  document.addEventListener('focusin', e => { if (!saveControl.contains(e.target)) closeSaveMenu(); });
  saveControl.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !saveMenu.classList.contains('hidden')) {
      e.preventDefault(); closeSaveMenu(true);
    }
  });
  // 全选 / 全不选作用于当前套装范围内的颜色。
  $('#select-all').addEventListener('click', () => {
    const scope = currentScopeHexes();
    const targetHexes = scope ? scope : HEX_MAP.keys();
    const added = updatePalette(targetHexes, true);
    updateCount();
    renderLibrary();
    toast(scope ? `已选中当前套装全部颜色，新增 ${added} 色` : `已将全库加入色板，新增 ${added} 色`);
  });
  $('#deselect-all').addEventListener('click', () => {
    const removed = updatePalette(state.palette, false);
    lastClickKey = null;
    updateCount();
    renderLibrary();
    toast(`已移出全部 ${removed} 色`);
  });
  // 弹窗
  const modal = $('#modal');
  let importRequest = 0;
  const showImport = () => {
    importRequest++;
    candidates = [];
    trayReview = null;
    $('#review').classList.add('hidden');
    $('#tab-import').classList.remove('hidden');
    modal.classList.remove('reviewing');
  };
  const closeModal = () => {
    modal.classList.add('hidden');
    showImport();
    $('#open-import').focus();
  };
  $('#open-import').addEventListener('click', () => {
    modal.classList.remove('hidden');
    showImport();
    $('#modal-close').focus();
  });
  $('#mode-codes').addEventListener('click', () => applyImportMode('codes'));
  $('#mode-trays').addEventListener('click', () => applyImportMode('trays'));
  $('#modal-close').addEventListener('click', closeModal);
  modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
  modal.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); closeModal(); return; }
    if (e.key !== 'Tab') return;
    const focusable = [...modal.querySelectorAll('button:not(:disabled), textarea, summary, input, select, [tabindex]:not([tabindex="-1"])')]
      .filter(node => node.getClientRects().length);
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  $('#review-cancel').addEventListener('click', () => { showImport(); (reviewSource === 'gpl' ? $('#choose-gpl') : $('#paste-area')).focus(); });
  // 提示词复制
  $('#copy-prompt').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(agentPrompt(importMode));
      toast('提示词已复制，粘贴给 AI 助手即可');
    } catch (e) {
      // file:// 下可能被拒绝，退化为选中文本
      $('.prompt-details').open = true;
      const r = document.createRange();
      r.selectNodeContents($('#agent-prompt'));
      const sel = getSelection();
      sel.removeAllRanges(); sel.addRange(r);
      toast('已选中提示词，请手动复制');
    }
  });
  const showReview = (items, source) => {
    candidates = items;
    trayReview = null;
    reviewSource = source;
    const label = source === 'gpl' ? '校验 GPL 色板' : '校验识别结果';
    $('#review-heading').textContent = `${label} · ${state.brand}`;
    buildReview();
    $('#review-cancel').focus();
  };
  const showTrayReview = (parsed) => {
    candidates = [];
    trayReview = parsed;
    reviewSource = 'tray';
    $('#review-heading').textContent = `校验识别结果 · ${state.brand}（含色盘）`;
    buildReview();
    $('#review-cancel').focus();
  };
  $('#choose-gpl').addEventListener('click', () => $('#gpl-file').click());
  $('#gpl-file').addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';
    const request = ++importRequest;
    const brand = state.brand;
    try {
      const content = await file.text();
      if (request !== importRequest) return;
      showReview(parseGpl(content, brand), 'gpl');
    } catch (error) {
      if (request === importRequest) toast(error.message || '读取 GPL 文件失败，请重试');
    }
  });
  $('#parse-paste').addEventListener('click', () => {
    importRequest++;
    const text = $('#paste-area').value.trim();
    if (!text) return toast('请先粘贴内容');
    try {
      if (importMode === 'trays') {
        const parsed = parseTrayPaste(text, state.brand);
        if (!parsed.trays.length) return toast('没有解析出色号');
        showTrayReview(parsed);
      } else {
        const items = parsePaste(text, state.brand);
        if (!items.length) return toast('没有解析出色号');
        showReview(items, 'paste');
      }
    } catch (error) {
      toast(error.message || '解析失败，请检查粘贴内容');
    }
  });
  $('#review-add').addEventListener('click', () => {
    if (reviewSource === 'tray' && trayReview) {
      const importedTrays = trayReview.trays
        .map((tray, i) => ({
          name: String(tray.name || '').trim() || `导入盘 ${i + 1}`,
          hexes: [...new Set(tray.items.filter(c => c.hex).map(c => c.hex))],
        }))
        .filter(t => t.hexes.length);
      const allHexes = importedTrays.flatMap(t => t.hexes);
      const n = updatePalette(allHexes, true);
      state.workingTrays = mergeWorkingTrays(state.workingTrays, importedTrays);
      saveWorkingTrays();
      closeModal();
      syncKitStatus();
      renderKitSelect();
      updateCount();
      renderLibrary();
      toast(`已应用 ${importedTrays.length} 个色盘${n ? `，新增 ${n} 色` : ''}`);
      return;
    }
    const n = updatePalette(candidates.map(c => c.hex), true);
    closeModal();
    updateCount();
    renderLibrary();
    toast(n ? `已加入 ${n} 个颜色` : '所选颜色都已在色板中');
  });
}

bind();
applyImportMode('codes');
renderKitSelect();
syncKitStatus();
$('#paste-brand').textContent = state.brand;
$('#library').classList.toggle('flat-style', state.tileStyle === 'flat');
renderLibrary();
updateCount();
