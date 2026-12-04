/* 法术小记卡 —— 查询区（第2步）、卡片预览与编辑（第3步）、另存为 PDF／图片（第4步）
   数据：data/spells.json（由 tools/crawl_spells.py 生成）。
   筛选规则沿用原站「万法大全」：学派/时间/职业/环阶/书籍 组内任一命中、组间同时满足；
   「特殊」组勾选项须全部满足；关键词匹配中文名或英文名；某组一项都不勾时该组不匹配任何法术。
   默认勾选同原站（特殊/凡骨不勾），另外 PHB14 默认不勾。 */
'use strict';

const GROUPS = [
  { key: 'table', title: '数据表', items: [['official', '5E万法大全'], ['partner', '合作方万法大全']] },
  { key: 'level', title: '环阶', items: ['戏法', '一环', '二环', '三环', '四环', '五环', '六环', '七环', '八环', '九环'] },
  { key: 'school', title: '学派', items: ['防护', '咒法', '预言', '惑控', '塑能', '幻术', '死灵', '变化'] },
  { key: 'class', title: '职业', items: ['吟游诗人', '牧师', '德鲁伊', '圣武士', '游侠', '术士', '法师', '魔契师', '奇械师', '魔战士', '无职'] },
  { key: 'action', title: '时间', items: ['动作', '附赠', '反应', '其他'] },
  { key: 'book', title: '书籍', items: [], off: ['PHB14'] },   // 选项由数据生成；off 为默认不勾的项
  { key: 'special', title: '特殊', all: true, items: [['专注', '专注'], ['仪式', '仪式'], ['言语', '言语成分'], ['姿势', '姿势成分'],
    ['材料', '材料成分'], ['价耗', '有价值/会消耗的材料']] },
  { key: 'special', title: '凡骨', all: true, items: [['非专', '无专注'], ['非仪', '非仪式'], ['非言', '无言语'], ['非姿', '无姿势'],
    ['非材', '无材料'], ['无特', '无价值/不消耗的材料']] },
];
const CLASS_ABBR = { 吟游诗人: '诗', 牧师: '牧', 德鲁伊: '德', 圣武士: '圣', 游侠: '游', 术士: '术', 法师: '法',
  魔契师: '契', 奇械师: '械', 魔战士: '魔' };
const STORE_KEY = 'spellcards.picked';

let SPELLS = [];
const byId = new Map();
let picked = loadPicked();
let openDetail = null;

function loadPicked() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || []; } catch (e) { return []; }
}
function savePicked() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(picked)); } catch (e) { /* 隐私模式等：仅本次会话有效 */ }
}

function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) e.append(k);
  return e;
}

/* ---------------- 筛选区 ---------------- */
function buildFilters() {
  const books = { official: [], partner: [] };
  for (const s of SPELLS) {
    const list = books[s.table];
    if (!list.includes(s.source)) list.push(s.source);
  }
  GROUPS.find(g => g.key === 'book').items = [...books.official, ...books.partner];

  const box = document.getElementById('filters');
  box.innerHTML = '';
  GROUPS.forEach((g, gi) => {
    const row = el('div', { class: 'group', 'data-key': g.key, 'data-all': g.all ? '1' : '' }, el('b', {}, g.title + '：'));
    if (!g.all) {
      row.append(el('button', { type: 'button', class: 'all', onclick: () => {
        const cbs = row.querySelectorAll('input');
        const anyOff = [...cbs].some(c => !c.checked);
        cbs.forEach(c => { c.checked = anyOff; });
        render();
      } }, '全选/全不选'));
    }
    g.items.forEach((it, i) => {
      const [val, text] = Array.isArray(it) ? it : [it, it];
      const id = `f${gi}_${i}`;
      row.append(el('label', { for: id },
        el('input', { type: 'checkbox', id, value: val, onchange: render }), ' ' + text));
    });
    box.append(row);
  });
  box.append(el('p', { class: 'note' },
    '同一组内任选其一即可；某组一项都不勾时该组不显示任何法术；「特殊」「凡骨」中勾选的条件须全部满足。PHB14 默认不勾。'));
  applyDefaultFilters();
}

/** 默认勾选：特殊/凡骨不勾，其余各组全勾（各组 off 中列出的项除外）。 */
function applyDefaultFilters() {
  document.querySelectorAll('#filters .group').forEach((row, gi) => {
    const g = GROUPS[gi];
    row.querySelectorAll('input').forEach(c => { c.checked = !g.all && !(g.off || []).includes(c.value); });
  });
}

function readFilters() {
  const f = { table: [], level: [], school: [], class: [], action: [], book: [], special: [] };
  document.querySelectorAll('#filters .group').forEach(row => {
    row.querySelectorAll('input:checked').forEach(c => f[row.dataset.key].push(c.value));
  });
  return f;
}

function matches(s, kw, f) {
  if (kw && !(s.name_zh + s.name_en).toLowerCase().includes(kw)) return false;
  if (!f.table.includes(s.table)) return false;
  const tags = s.tags;
  for (const k of ['level', 'school', 'class', 'action', 'book']) {
    if (!f[k].some(v => tags.includes(v))) return false;
  }
  return f.special.every(v => tags.includes(v));
}

/* ---------------- 结果表 ---------------- */
function compLabel(s) {
  return [s.v ? 'V' : '', s.s ? 'S' : '', s.m ? s.m : ''].filter(Boolean).join(' ');
}

function render() {
  const kw = document.getElementById('kw').value.trim().toLowerCase();
  const f = readFilters();
  const tbody = document.getElementById('rows');
  tbody.innerHTML = '';
  openDetail = null;
  let n = 0;
  const frag = document.createDocumentFragment();
  for (const s of SPELLS) {
    if (!matches(s, kw, f)) continue;
    n++;
    const flags = el('span', {});
    if (s.ritual) flags.append(el('span', { class: 'flag' }, '仪式'));
    if (s.concentration) flags.append(el('span', { class: 'flag' }, '专注'));
    const tr = el('tr', { 'data-id': s.id, class: picked.includes(s.id) ? 'on' : '' },
      el('td', {}, el('input', { type: 'checkbox', tabindex: '-1' })),
      el('td', {}, el('span', { class: 'name' }, s.name_zh), el('span', { class: 'en' }, s.name_en)),
      el('td', {}, s.level_text),
      el('td', {}, s.school),
      el('td', { class: 'c-cls', title: s.classes.join('、') }, s.classes.map(c => CLASS_ABBR[c] || c).join(' ') || '—'),
      el('td', {}, s.time),
      el('td', {}, compLabel(s)),
      el('td', {}, flags),
      el('td', {}, s.source));
    tr.querySelector('input').checked = picked.includes(s.id);
    frag.append(tr);
  }
  tbody.append(frag);
  document.getElementById('count').textContent = `共 ${n} 条（全部 ${SPELLS.length} 条）`;
}

function detailRow(s) {
  const meta = [s.type_line, s.casting_time && '施法时间：' + s.casting_time, s.range && '施法距离：' + s.range,
    s.components && '法术成分：' + s.components, s.duration && '持续时间：' + s.duration].filter(Boolean).join('\n');
  const body = s.parse_ok ? [s.body, s.higher].filter(Boolean).join('\n') : s.text;
  return el('tr', { class: 'detail' }, el('td', { colspan: '9' },
    el('div', { class: 'meta' }, meta), el('div', {}, body),
    el('div', {}, el('a', { href: s.url, target: '_blank', rel: 'noopener' }, '在 5E不全书 中查看原文 ↗'))));
}

function onRowsClick(ev) {
  const tr = ev.target.closest('tr[data-id]');
  if (!tr) return;
  const s = byId.get(tr.dataset.id);
  if (ev.target.classList.contains('name')) {           // 点法术名：展开/收起全文
    const next = tr.nextElementSibling;
    if (openDetail) openDetail.remove();
    if (next && next === openDetail) { openDetail = null; return; }
    openDetail = detailRow(s);
    tr.after(openDetail);
    return;
  }
  togglePick(s.id);
  tr.classList.toggle('on', picked.includes(s.id));
  tr.querySelector('input').checked = picked.includes(s.id);
}

/* ---------------- 已选列表 ---------------- */
function togglePick(id) {
  const i = picked.indexOf(id);
  if (i >= 0) picked.splice(i, 1); else picked.push(id);
  savePicked();
  renderPicked();
}

function movePick(id, d) {
  const i = picked.indexOf(id);
  const j = i + d;
  if (i < 0 || j < 0 || j >= picked.length) return;
  [picked[i], picked[j]] = [picked[j], picked[i]];
  savePicked();
  renderPicked();
}

function renderPicked() {
  const ol = document.getElementById('picked');
  ol.innerHTML = '';
  picked = picked.filter(id => byId.has(id));
  for (const id of picked) {
    const s = byId.get(id);
    ol.append(el('li', {}, `${s.name_zh}（${s.level_text}·${s.source}）`,
      el('button', { type: 'button', class: 'mv', title: '上移', onclick: () => movePick(id, -1) }, '↑'),
      el('button', { type: 'button', class: 'mv', title: '下移', onclick: () => movePick(id, 1) }, '↓'),
      el('button', { type: 'button', class: 'rm', onclick: () => {
        togglePick(id);
        const tr = document.querySelector(`tr[data-id="${CSS.escape(id)}"]`);
        if (tr) { tr.classList.remove('on'); tr.querySelector('input').checked = false; }
      } }, '移除')));
  }
  document.getElementById('pickedCount').textContent = picked.length;
  layoutCards();
}

/* ---------------- 卡片（第3步） ----------------
   每张纸 3 列（列宽 374pt，2 倍尺寸），卡片按「已选」顺序自上而下填满一列再换下一列、满 3 列换页；
   卡片高度随内容自适应，不跨列、不跨页。编辑内容按法术 id 存在 localStorage。
   文本分「详细」（原站全文）与「简写」（data/spells_brief.json，戏法至四环、不含 PHB14）两种模式，
   两种模式共用已选列表，编辑内容分开保存；简写模式下没有简写的法术仍显示详细原文。 */
const MODE_KEY = 'spellcards.mode';
const EDIT_KEYS = { full: 'spellcards.edits', brief: 'spellcards.edits.brief' };
let BRIEF = null;                       // 法术 id → { body, higher, meta? }；加载失败时为 null，只用详细模式
let mode = 'full';
let edits = {};

function readEdits(m) {
  try { return JSON.parse(localStorage.getItem(EDIT_KEYS[m])) || {}; } catch (e) { return {}; }
}
function writeEdits(m, v) {
  try { localStorage.setItem(EDIT_KEYS[m], JSON.stringify(v)); } catch (e) { /* 仅本次会话有效 */ }
}
function saveEdits() {
  writeEdits(mode, edits);
}

function setMode(m) {
  mode = m === 'brief' && BRIEF ? 'brief' : 'full';
  edits = readEdits(mode);
  try { localStorage.setItem(MODE_KEY, mode); } catch (e) { /* 忽略 */ }
  document.querySelectorAll('#modeSeg button').forEach(b => {
    b.classList.toggle('on', b.dataset.mode === mode);
  });
  layoutCards();
}

/** 卡片四个可编辑字段的原文（随文本模式变化）；fallback 表示简写模式下该法术没有简写。 */
function cardFields(s) {
  const sub = `${s.level === 0 ? '戏法' : s.level + '环'}·${s.school}${s.ritual ? '·仪式' : ''}｜${s.source}`;
  // 未能完整拆分的法术：不显示要素行，正文显示原文全文（去掉与卡片标题重复的首行）
  let meta = s.parse_ok ? [s.casting_time, s.range, s.components, s.duration].join('｜') : '';
  let body = s.parse_ok ? [s.body, s.higher].filter(Boolean).join('\n')
    : (s.text ? s.text.split('\n').slice(1).join('\n') : '（未取得正文，请查看原站）');
  const b = mode === 'brief' && BRIEF ? BRIEF[s.id] : null;
  if (b) {
    if (b.meta) meta = b.meta;           // 原站要素行解析不全时，简写数据给出修正后的要素行
    body = [b.body, b.higher].filter(Boolean).join('\n');
  }
  return { title: `${s.name_zh} ${s.name_en}`.trim(), sub, meta, body, fallback: mode === 'brief' && !b };
}

function setEditable(node) {
  try { node.contentEditable = 'plaintext-only'; } catch (e) { node.contentEditable = 'true'; }
  if (node.contentEditable !== 'plaintext-only') node.contentEditable = 'true';
  node.spellcheck = false;
}

function buildCard(s) {
  const orig = cardFields(s);
  const cur = { ...orig, ...(edits[s.id] || {}) };
  const f = {};
  const card = el('div', { class: 'card' + (edits[s.id] ? ' edited' : ''), 'data-id': s.id });
  for (const k of ['title', 'sub', 'meta', 'body']) {
    f[k] = el('div', { class: 'c-' + k });
    f[k].textContent = cur[k];
    setEditable(f[k]);
    f[k].addEventListener('input', () => {
      const e = { ...(edits[s.id] || {}) };
      const v = f[k].innerText.replace(/\n$/, '');
      if (v === orig[k]) delete e[k]; else e[k] = v;
      if (Object.keys(e).length) edits[s.id] = e; else delete edits[s.id];
      card.classList.toggle('edited', !!edits[s.id]);
      saveEdits();
    });
    f[k].addEventListener('blur', () => layoutCards());   // 编辑完再重排，避免输入中光标跳动
  }
  if (!cur.meta) f.meta.style.display = 'none';
  if (orig.fallback) card.append(el('span', { class: 'c-badge', title: '该法术暂无简写，显示详细原文' }, '原文'));
  card.append(el('div', { class: 'c-top' }, f.title, f.sub), f.meta, f.body,
    el('button', { type: 'button', class: 'c-reset', title: '撤销该卡的全部修改', onclick: () => {
      delete edits[s.id];
      saveEdits();
      layoutCards();
    } }, '恢复原文'));
  return card;
}

function newSheet(no) {
  const cols = [0, 1, 2].map(() => el('div', { class: 'col' }));
  const sheet = el('div', { class: 'sheet' },
    el('div', { class: 'sheet-title' }, '法术小记'),
    el('div', { class: 'cols' }, ...cols),
    el('div', { class: 'sheet-foot' }, '法术数据来自 5E不全书 5echm.kagangtuya.top'),
    el('div', { class: 'sheet-no' }, String(no)));
  return { frame: el('div', { class: 'sheet-frame' }, sheet), cols };
}

function layoutCards() {
  const host = document.getElementById('sheets');
  const measure = document.getElementById('measure');
  if (!host) return;
  if (host.contains(document.activeElement)) return;     // 正在编辑：等失焦后再重排
  host.innerHTML = '';
  if (!picked.length) {
    host.append(el('p', { class: 'empty' }, '在上方结果中勾选法术，卡片会显示在这里。'));
    return;
  }
  let page = newSheet(1);
  host.append(page.frame);
  // 列高与卡片间距直接取自渲染结果（px，与 offsetHeight 同单位），不在脚本里写死 pt 值
  const colH = page.cols[0].offsetHeight;
  const gap = parseFloat(getComputedStyle(page.cols[0]).rowGap) || 0;

  // 先在测量区（同列宽、未缩放）中排出全部卡片取得高度；超过一列高的卡先缩小正文字号，仍超出则标红提示
  const mcol = el('div', { class: 'sheet' }, el('div', { class: 'col' }));
  measure.innerHTML = '';
  measure.append(mcol);
  const cards = picked.map(id => buildCard(byId.get(id)));
  cards.forEach(c => mcol.firstChild.append(c));
  const hs = cards.map(c => {
    if (c.offsetHeight > colH) c.classList.add('dense');
    if (c.offsetHeight > colH) c.classList.add('too-tall');
    return Math.min(c.offsetHeight, colH);
  });
  let col = 0;
  let used = 0;
  cards.forEach((c, i) => {
    const h = hs[i];
    if (used > 0 && used + gap + h > colH) {             // 本列放不下：换列，满 3 列换页
      col++;
      used = 0;
      if (col === 3) {
        page = newSheet(host.children.length + 1);
        host.append(page.frame);
        col = 0;
      }
    }
    page.cols[col].append(c);
    used += (used ? gap : 0) + h;
  });
  measure.innerHTML = '';
}

/* ---------------- 另存为 PDF / 图片（第4步） ----------------
   用 html2canvas 把每张纸渲染成图片（约 288 DPI），PDF 由 jsPDF 按 Letter 尺寸逐页放入图片。
   纸张在页面上缩放 0.5 显示；导出时把纸张复制一份（不缩放）放进页面左上角的临时容器再渲染，
   避免 html2canvas 对缩放元素与滚动位置的坐标换算出错。 */
const EXPORT_SCALE = 1.5;               // 纸张原宽 1224pt = 1632px，×1.5 ≈ 2448px

async function renderSheetCanvases() {
  if (typeof html2canvas !== 'function') throw new Error('html2canvas 未加载');
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  layoutCards();
  await new Promise(r => requestAnimationFrame(() => r()));
  const sx = window.scrollX;
  const sy = window.scrollY;
  window.scrollTo(0, 0);
  const box = el('div', { class: 'export-root exporting' });
  document.body.append(box);
  const out = [];
  try {
    for (const sheet of document.querySelectorAll('#sheets .sheet')) {
      const copy = sheet.cloneNode(true);
      copy.style.transform = 'none';
      box.replaceChildren(copy);
      out.push(await html2canvas(copy, { scale: EXPORT_SCALE, backgroundColor: '#ece0c4', logging: false,
        scrollX: 0, scrollY: 0 }));
    }
  } finally {
    box.remove();
    window.scrollTo(sx, sy);
  }
  return out;
}

async function withBusy(btn, label, fn) {
  if (!picked.length) { alert('请先勾选法术。'); return; }
  const old = btn.textContent;
  document.querySelectorAll('#savePdf, #savePng').forEach(b => { b.disabled = true; });
  btn.textContent = label;
  try {
    await fn();
  } catch (e) {
    alert('生成失败：' + (e && e.message ? e.message : e) + '\n（若提示未加载，请检查网络能否访问 cdnjs.cloudflare.com）');
  } finally {
    btn.textContent = old;
    document.querySelectorAll('#savePdf, #savePng').forEach(b => { b.disabled = false; });
  }
}

function savePdf(ev) {
  return withBusy(ev.target, '生成中…', async () => {
    if (!window.jspdf) throw new Error('jsPDF 未加载');
    const canvases = await renderSheetCanvases();
    const pdf = new window.jspdf.jsPDF({ unit: 'pt', format: 'letter', compress: true });
    canvases.forEach((c, i) => {
      if (i) pdf.addPage('letter');
      pdf.addImage(c.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 612, 792);
    });
    pdf.save('spellcards.pdf');
  });
}

function savePng(ev) {
  return withBusy(ev.target, '生成中…', async () => {
    const canvases = await renderSheetCanvases();
    for (let i = 0; i < canvases.length; i++) {
      const blob = await new Promise(r => canvases[i].toBlob(r, 'image/png'));
      const a = el('a', { href: URL.createObjectURL(blob), download: `spellcards-${i + 1}.png` });
      document.body.append(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
      await new Promise(r => setTimeout(r, 400));   // 多页依次下载，间隔一下以免浏览器丢弃
    }
  });
}

function exportData() {
  saveEdits();
  const data = { app: 'spellcards', version: 2, mode, picked, edits: readEdits('full'), editsBrief: readEdits('brief') };
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: 'spellcards-data.json' });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

function importData(file) {
  const rd = new FileReader();
  rd.onload = () => {
    try {
      const d = JSON.parse(rd.result);
      if (d.app !== 'spellcards') throw new Error('格式不符');
      picked = (d.picked || []).filter(id => byId.has(id));
      // version 1 只有详细模式的 edits；version 2 另有简写模式的 editsBrief
      saveEdits();
      writeEdits('full', { ...readEdits('full'), ...(d.edits || {}) });
      writeEdits('brief', { ...readEdits('brief'), ...(d.editsBrief || {}) });
      edits = readEdits(mode);
      savePicked();
      renderPicked();
      render();
    } catch (e) {
      alert('导入失败：文件不是本工具导出的卡片数据。');
    }
  };
  rd.readAsText(file);
}

/* ---------------- 启动 ---------------- */
async function init() {
  let data;
  try {
    const res = await fetch('data/spells.json');
    if (!res.ok) throw new Error(res.status);
    data = await res.json();
  } catch (e) {
    document.getElementById('meta').textContent =
      '数据加载失败（直接双击打开本地文件时浏览器会拦截读取，请通过网页服务器访问）。';
    return;
  }
  SPELLS = data.spells;
  SPELLS.forEach(s => byId.set(s.id, s));
  document.getElementById('meta').textContent = `共 ${data.count} 条，抓取于 ${data.generated}。`;
  try {
    const res = await fetch('data/spells_brief.json');
    if (!res.ok) throw new Error(res.status);
    BRIEF = (await res.json()).brief;
  } catch (e) {
    BRIEF = null;                       // 简写数据不可用：隐藏切换，只用详细模式
  }
  document.getElementById('modeSeg').hidden = !BRIEF;
  let savedMode = 'full';
  try { savedMode = localStorage.getItem(MODE_KEY) || 'full'; } catch (e) { /* 忽略 */ }
  mode = savedMode === 'brief' && BRIEF ? 'brief' : 'full';
  edits = readEdits(mode);
  document.querySelectorAll('#modeSeg button').forEach(b => {
    b.classList.toggle('on', b.dataset.mode === mode);
    b.addEventListener('click', () => { if (b.dataset.mode !== mode) setMode(b.dataset.mode); });
  });
  buildFilters();
  render();
  renderPicked();

  let t = null;
  document.getElementById('kw').addEventListener('input', () => { clearTimeout(t); t = setTimeout(render, 150); });
  document.getElementById('rows').addEventListener('click', onRowsClick);
  document.getElementById('toggleFilters').addEventListener('click', ev => {
    const box = document.getElementById('filters');
    const hide = box.style.display !== 'none';
    box.style.display = hide ? 'none' : '';
    ev.target.textContent = hide ? '显示筛选' : '隐藏筛选';
  });
  document.getElementById('resetFilters').addEventListener('click', () => {
    applyDefaultFilters();
    document.getElementById('kw').value = '';
    render();
  });
  document.getElementById('savePdf').addEventListener('click', savePdf);
  document.getElementById('savePng').addEventListener('click', savePng);
  document.getElementById('exportData').addEventListener('click', exportData);
  document.getElementById('importData').addEventListener('change', ev => {
    if (ev.target.files[0]) importData(ev.target.files[0]);
    ev.target.value = '';
  });
  document.getElementById('clearPicked').addEventListener('click', () => {
    picked = [];
    savePicked();
    renderPicked();
    render();
  });
}

init();
