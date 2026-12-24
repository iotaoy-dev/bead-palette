const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ExcelJS = require('../app/vendor/exceljs.min.js');

const browserScripts = ['data.js', 'palette.js', 'palette-export.js']
  .map(name => readFileSync(join(__dirname, '../app', name), 'utf8'))
  .join('\n');
const context = vm.createContext();
vm.runInContext(browserScripts, context);
const run = source => vm.runInContext(source, context);

test('旧存档保留有效 HEX，错误品牌和坏数据回退到默认值', () => {
  const load = (brand, palette) => run('readPaletteState')(key =>
    key === 'beadpal.brand' ? brand : palette);
  const restored = load('COCO', '["#FAF4C8","#FAF4C8","#123456",null]');
  assert.equal(restored.brand, 'COCO');
  assert.deepEqual([...restored.palette], ['#FAF4C8']);
  for (const corrupt of ['[', 'null', '{}']) {
    const state = load('OLD', corrupt);
    assert.equal(state.brand, 'MARD');
    assert.equal(state.palette.size, 0);
  }
  assert.equal(run('readPaletteState(() => { throw new Error("unavailable"); })').palette.size, 0);
  assert.equal(run('readPaletteState')(key => key === 'beadpal.tileStyle' ? 'flat' : null).tileStyle, 'flat');
  assert.equal(run('readPaletteState')(key => key === 'beadpal.tileStyle' ? 'round' : null).tileStyle, 'bead');
});

test('色号按当前品牌解释，支持补零、纯数字与歧义', () => {
  const resolve = run('resolveCode');
  assert.equal(resolve('MARD', ' a01 ').hex, '#FAF4C8');
  assert.equal(resolve('COCO', 'E1').hex, '#FFFFD5');
  assert.equal(resolve('盼盼', '65').hex, '#FAF4C8');
  assert.equal(resolve('漫漫', 'S04').ambiguous, true);
  assert.equal(resolve('漫漫', 'S04').hex, undefined);
});

test('粘贴接受当前品牌标签，拒绝带其他品牌的整个批次', () => {
  const parse = run('parsePaste');
  assert.deepEqual(Array.from(parse('mard A1，A02', 'MARD'), row => row.hex), ['#FAF4C8', '#FFFFD5']);
  assert.equal(parse('[{"品牌":"盼盼","色号":65}]', '盼盼')[0].hex, '#FAF4C8');
  assert.equal(parse('["S04"]', '漫漫')[0].ambiguous, true);
  for (const input of ['MARD A1, COCO E1', 'COCOE1', 'COCO\nE1', '{"brand":"COCO","codes":["E1"]}', '[{"brand":"COCO","code":"E1"}]']) {
    assert.throws(() => parse(input, 'MARD'), /当前为 MARD.*COCO/);
  }
});

test('核对列表按 HEX 去重并记录被合并的重复条目', () => {
  const dedupe = run('dedupeCandidates');
  const items = [
    { code: 'A1', hex: '#FAF4C8' },
    { code: 'A1', hex: '#FAF4C8' },
    { code: 'E1', hex: '#FFFFD5' },
    { code: 'X9', unparsed: true },
    { code: 'X9', unparsed: true },
  ];
  const { unique, merged } = dedupe(items);
  assert.deepEqual(Array.from(unique, c => ({ ...c })), [
    { code: 'A1', hex: '#FAF4C8' },
    { code: 'E1', hex: '#FFFFD5' },
    { code: 'X9', unparsed: true },
  ]);
  assert.deepEqual(Array.from(merged, c => c.code), ['A1', 'X9']);
  const single = dedupe([{ code: 'A1', hex: '#FAF4C8' }]);
  assert.deepEqual(Array.from(single.unique, c => ({ ...c })), [{ code: 'A1', hex: '#FAF4C8' }]);
  assert.deepEqual(Array.from(single.merged, c => c.code), []);
});

test('切换品牌保留已选 HEX，两种导出采用新品牌色号', async () => {
  const snapshot = run('paletteForExport');
  const gpl = run('makeGpl');
  const parse = run('parseGpl');
  const makeExcel = run('makeExcel');
  const selection = new Set(['#FAF4C8', '#FFFFD5']);
  for (const [brand, expected] of [
    ['MARD', ['A1', 'A2']],
    ['COCO', ['E1', 'E2']],
    ['盼盼', ['2', '65']],
  ]) {
    const data = snapshot(brand, 'lib', selection);
    const text = gpl(data);
    assert.match(text, new RegExp(`Name: ${brand} 2色`));
    assert.deepEqual(Array.from(parse(text, brand), row => row.code), expected);
    assert.deepEqual(new Set(Array.from(parse(text, brand), row => row.hex)), selection);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await makeExcel(data, ExcelJS).xlsx.writeBuffer());
    assert.deepEqual(workbook.worksheets.map(sheet => sheet.name), ['预览表', '详细数据表']);
    const [preview, detail] = workbook.worksheets;
    assert.deepEqual(detail.getRow(1).values.slice(1), ['色样', '色系', '色号', 'HEX', '备注']);
    assert.deepEqual([detail.getCell('C2').value, detail.getCell('C3').value], expected);
    assert.equal(preview.getCell('A2').value, expected[0]);
    assert.equal(preview.getCell('A2').fill.fgColor.argb, 'FF' + detail.getCell('D2').value.slice(1));
    assert.equal(preview.columnCount, 1);
    assert.equal(preview.getColumn('A').hidden, false);
    assert.equal(preview.getColumn('B').hidden, true);
    assert.equal(preview.getColumn('XFD').hidden, true);
    assert.equal(detail.getColumn('E').hidden, false);
  }
});

test('晚返回的 GPL 文件不覆盖新粘贴结果或已关闭的核对', async () => {
  const nodes = new Map();
  const node = selector => {
    if (!nodes.has(selector)) {
      nodes.set(selector, {
        handlers: new Map(),
        classList: new Set(['hidden']),
        addEventListener(event, callback) { this.handlers.set(event, callback); },
        appendChild() {},
        focus() {},
      });
      const classes = nodes.get(selector).classList;
      classes.remove = classes.delete.bind(classes);
      classes.contains = classes.has.bind(classes);
    }
    return nodes.get(selector);
  };
  const ui = vm.createContext({
    localStorage: { getItem: () => null },
    window: { addEventListener() {} },
    document: { querySelector: node, createElement: () => ({}), addEventListener() {} },
  });
  vm.runInContext(browserScripts, ui);
  const app = readFileSync(join(__dirname, '../app/app.js'), 'utf8');
  vm.runInContext(app.slice(0, app.lastIndexOf('\nbind();')) + '\nbuildReview = () => {}; bind();', ui);
  const trigger = (selector, event, data) => node(selector).handlers.get(event)(data);
  const pendingFile = () => {
    let finish;
    const read = new Promise(resolve => { finish = resolve; });
    const loading = trigger('#gpl-file', 'change', { target: { files: [{ text: () => read }] } });
    return async () => {
      finish('GIMP Palette\n255 255 213\tA2\n');
      await loading;
    };
  };

  trigger('#open-import', 'click');
  const finishFirst = pendingFile();
  node('#paste-area').value = 'A1';
  trigger('#parse-paste', 'click');
  await finishFirst();
  assert.equal(vm.runInContext('candidates[0].hex', ui), '#FAF4C8');

  const finishSecond = pendingFile();
  trigger('#modal-close', 'click');
  await finishSecond();
  assert.equal(vm.runInContext('candidates.length', ui), 0);
});

test('预设套装与色盘数据完整无重复且符合 216/264 排除约束', () => {
  const presets = run('PRESET_KITS_LIST');
  const expectedCounts = new Map([
    ['full-291', 0],
    ['mard-24', 24],
    ['mard-48', 48],
    ['mard-72', 72],
    ['mard-96', 96],
    ['mard-120', 120],
    ['mard-144', 144],
    ['mard-216', 216],
    ['mard-264', 264],
    ['mard-264-1-11', 264],
  ]);
  assert.equal(presets.length, expectedCounts.size);
  for (const kit of presets) {
    assert.equal(kit.colors.length, expectedCounts.get(kit.id), `${kit.id} 色数不符`);
  }
  const resolve = run('resolveCode');
  const kit216 = new Set(presets.find(k => k.id === 'mard-216').colors);
  const kit264 = new Set(presets.find(k => k.id === 'mard-264').colors);
  for (const code of ['C29', 'D10', 'B9', 'C12', 'D4']) {
    assert.equal(kit216.has(resolve('MARD', code).hex), false, `216 不应包含 ${code}`);
  }
  assert.equal(kit264.has(resolve('MARD', 'C29').hex), false, '264 不应包含 C29');
  for (const code of ['D10', 'B9', 'C12', 'D4']) {
    assert.equal(kit264.has(resolve('MARD', code).hex), true, `264 应包含 ${code}`);
  }
  const kit264Num = new Set(presets.find(k => k.id === 'mard-264-1-11').colors);
  assert.equal(kit264Num.has(resolve('MARD', 'C29').hex), false, '264(1~11) 不应包含 C29');
  for (const code of ['D10', 'B9', 'C12', 'D4']) {
    assert.equal(kit264Num.has(resolve('MARD', code).hex), true, `264(1~11) 应包含 ${code}`);
  }
  assert.deepEqual([...kit264Num].sort(), [...kit264].sort(), '264(A-11) 与 264(1~11) 颜色集合应一致');
});

test('自定义套装与工作色盘支持本地持久化、容错及脏状态判定', () => {
  const resolve = run('resolveCode');
  const b3 = resolve('MARD', 'B3').hex;
  const customKitsJson = JSON.stringify([
    { id: 'c1', name: '我的套装', colors: [b3, '#BADHEX'], trays: [{ presetTrayId: 'A' }, { name: '补1', hexes: [b3] }], updatedAt: 100 },
    { id: 'c1', name: '重复ID应跳过', colors: [b3] },
    { id: '', name: '空ID应跳过', colors: [b3] },
  ]);
  const map = {
    'beadpal.brand': 'MARD',
    'beadpal.palette': JSON.stringify([b3]),
    'beadpal.customKits': customKitsJson,
    'beadpal.activeKit': JSON.stringify({ type: 'custom', id: 'c1' }),
  };
  const restored = run('readPaletteState')(k => map[k] ?? null);
  assert.equal(restored.customKits.length, 1);
  assert.deepEqual([...restored.customKits[0].colors], [b3]);
  assert.equal(restored.activeKit.type, 'custom');
  assert.equal(restored.activeKit.id, 'c1');
  assert.equal(restored.workingTrays.length, 2);
  assert.equal(run('isKitDirty')(restored.activeKit, restored.customKits, restored.palette, restored.workingTrays), false);

  // 修改工作色板后 dirty 为 true
  const modifiedPalette = new Set([b3, resolve('MARD', 'A1').hex]);
  assert.equal(run('isKitDirty')(restored.activeKit, restored.customKits, modifiedPalette, restored.workingTrays), true);

  // 坏数据与不存在的自定义套装回退到默认全库
  const broken = run('readPaletteState')(k => ({
    'beadpal.customKits': '{broken',
    'beadpal.activeKit': JSON.stringify({ type: 'custom', id: 'missing' }),
    'beadpal.workingTrays': 'null',
  }[k] ?? null));
  assert.equal(broken.activeKit.type, 'preset');
  assert.equal(broken.activeKit.id, 'full-291');
  assert.equal(broken.workingTrays.length, 0);
});

test('同一颜色随所属套装归属不同色盘，色盘视图分组与排序正确', () => {
  const resolve = run('resolveCode');
  const b3 = resolve('MARD', 'B3').hex;
  const t1 = resolve('MARD', 'T1').hex;
  const presets = run('PRESET_KITS_LIST');
  const kit96 = presets.find(k => k.id === 'mard-96');
  const kit144 = presets.find(k => k.id === 'mard-144');

  assert.equal(run('buildTrayLookup')(kit96.trays).get(b3).tray.name, '盘 1');
  assert.equal(run('buildTrayLookup')(kit144.trays).get(b3).tray.name, '盘 C');

  const ordered = run('orderedColors')('MARD', 'tray', kit96.trays);
  const groups = run('groupByTray')(ordered.filter(c => c.hex === b3 || c.hex === t1), kit96.trays);
  assert.deepEqual([...groups.keys()], ['盘 1', '未分盘']);
});

test('含色盘导入支持盘名识别、无盘名回退及品牌校验', () => {
  const parseTray = run('parseTrayPaste');
  const res = parseTray('盘1:\nB3, C3\n# 盘A\nB10, A0l', 'MARD');
  assert.equal(res.hasExplicitTrays, true);
  assert.equal(res.trays.length, 2);
  assert.equal(res.trays[0].name, '盘1');
  assert.equal(res.trays[0].items.length, 2);
  assert.equal(res.trays[1].name, '盘A');
  assert.equal(res.trays[1].items[1].hex, undefined);

  const fallback = parseTray('B3, C3', 'MARD');
  assert.equal(fallback.hasExplicitTrays, false);
  assert.equal(fallback.trays[0].name, '导入盘 1');

  const jsonRes = parseTray('[{"tray":"自购盒","codes":["A1","A2"]}]', 'MARD');
  assert.equal(jsonRes.hasExplicitTrays, true);
  assert.equal(jsonRes.trays[0].name, '自购盒');
  assert.equal(jsonRes.trays[0].items.length, 2);

  assert.throws(() => parseTray('盘1:\nCOCO E1', 'MARD'), /当前为 MARD.*COCO/);
});

test('带色盘信息的 Excel 导出包含色盘列，色盘视图下预览表按盘分列', async () => {
  const presets = run('PRESET_KITS_LIST');
  const kit24 = presets.find(k => k.id === 'mard-24');
  const snapshot = run('paletteForExport')('MARD', 'tray', new Set(kit24.colors), kit24.trays);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await run('makeExcel')(snapshot, ExcelJS).xlsx.writeBuffer());
  const [preview, detail] = workbook.worksheets;
  assert.equal(preview.getCell('A1').value, '盘 1');
  assert.deepEqual(detail.getRow(1).values.slice(1), ['色样', '色系', '色盘', '色号', 'HEX', '备注']);
  assert.equal(detail.getCell('C2').value, '盘 1');
});

test('套装作用域隔离与初始状态：预设套装初始为空选且限定范围，自定义套装保留已选', () => {
  const resolve = run('resolveCode');
  const getScope = run('getKitScopeHexes');
  const resolveBaseline = run('resolveKitBaseline');
  const presets = run('PRESET_KITS_LIST');
  const kit72 = presets.find(k => k.id === 'mard-72');
  const b3 = resolve('MARD', 'B3').hex;
  const a1 = resolve('MARD', 'A1').hex;

  // 默认全库套装返回 null（表示展示全库 291 色）
  assert.equal(getScope({ type: 'preset', id: 'full-291' }, [], new Set(), []), null);

  // 预设套装初始不选中任何颜色，但作用域严格限定为该套装包含的 72 色
  const base72 = resolveBaseline({ type: 'preset', id: 'mard-72' }, []);
  assert.equal(base72.colors.size, 0);
  assert.equal(base72.scopeColors.size, 72);
  const scope72 = getScope({ type: 'preset', id: 'mard-72' }, [], new Set(), kit72.trays);
  assert.equal(scope72.size, 72);
  assert.equal(scope72.has(b3), true);
  assert.equal(scope72.has(a1), false);

  // 自定义套装保留用户保存的已选颜色，且无色盘时限定在自身颜色范围
  const customNoTray = [{ id: 'c-mini', name: '精简2色', colors: [a1, b3], trays: [] }];
  const baseMini = resolveBaseline({ type: 'custom', id: 'c-mini' }, customNoTray);
  assert.equal(baseMini.colors.size, 2);
  const scopeMini = getScope({ type: 'custom', id: 'c-mini' }, customNoTray, new Set([a1, b3]), []);
  assert.equal(scopeMini.size, 2);
});
test('调色板色阶聚类按色相分组且行内按感知明度暗到亮排序', () => {
  const resolve = run('resolveCode');
  const buildRamps = run('buildColorRamps');
  const labOf = run('labOf');
  const h1 = resolve('MARD', 'H1').hex;
  const h7 = resolve('MARD', 'H7').hex;
  const c3 = resolve('MARD', 'C3').hex;
  const c8 = resolve('MARD', 'C8').hex;
  const ramps = buildRamps([h1, c3, h7, c8, '#INVALID']);
  const byName = new Map(ramps.map(r => [r.name, r.hexes]));
  assert.ok(byName.has('中性'), '应包含中性色组');
  assert.ok(byName.has('蓝'), '应包含蓝色组');
  for (const ramp of ramps) {
    for (let i = 1; i < ramp.hexes.length; i++) {
      assert.ok(labOf(ramp.hexes[i - 1])[0] <= labOf(ramp.hexes[i])[0], `${ramp.name} 应按明度暗→亮排列`);
    }
  }
});

test('相近冗余色检测能找出低色差色对并标记受影响色号', () => {
  const resolve = run('resolveCode');
  const findSimilar = run('findSimilarPairs');
  const a1 = resolve('MARD', 'A1').hex;
  const a2 = resolve('MARD', 'A2').hex;
  const h7 = resolve('MARD', 'H7').hex;
  const res = findSimilar([a1, a2, h7], 15);
  assert.ok(res.pairs.length >= 1, 'A1 与 A2 应被识别为相近色对');
  assert.equal(res.flagged.has(a1), true);
  assert.equal(res.flagged.has(a2), true);
  assert.equal(res.flagged.has(h7), false);
});

test('套装内换豆与补色阶严格限定在当前套装作用域内', () => {
  const resolve = run('resolveCode');
  const findAlts = run('findKitAlternatives');
  const presets = run('PRESET_KITS_LIST');
  const kit24 = presets.find(k => k.id === 'mard-24');
  const scope24 = new Set(kit24.colors);
  const target = kit24.colors[0];
  const alts = findAlts(target, scope24, new Set([target]), 6);
  assert.equal(alts.nearest.length, 6);
  for (const item of [...alts.nearest, ...alts.darker, ...alts.lighter, ...alts.complementary]) {
    assert.equal(scope24.has(item.hex), true, `候选 ${item.hex} 不得超出当前套装作用域`);
    assert.notEqual(item.hex, target, '候选不得包含自身');
  }
});
test('相近色按连通分量聚成互斥色组且组内按明度暗到亮排序', () => {
  const resolve = run('resolveCode');
  const findGroups = run('findSimilarGroups');
  const g18 = resolve('MARD', 'G18').hex;
  const h13 = resolve('MARD', 'H13').hex;
  const a23 = resolve('MARD', 'A23').hex;
  const h7 = resolve('MARD', 'H7').hex;
  const res = findGroups([g18, h13, a23, h7], 12);
  assert.equal(res.groups.length, 1, '相连的近色应合并为同一色组而非重复出现');
  assert.equal(res.groups[0].length, 3);
  assert.equal(res.groupOf.has(h7), false);
});
