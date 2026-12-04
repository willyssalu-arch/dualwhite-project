"""从 5E不全书（https://5echm.kagangtuya.top/）抓取两张法术速查表及其链接的法术详述，生成 data/spells.json。

数据来源：
  - 速查/法术速查/5E万法大全.html      （官方与UA法术）
  - 速查/法术速查/合作方万法大全.html  （第三方法术）
两张表都是静态 HTML：每行 <TR tags="…" spell="中文名English"> 带筛选标签，名称单元格链接到各书「法术详述」页的锚点。
详述页中每条法术以 <H4 id="锚点">中文名｜English</H4> 开头，至下一个标题为止。

用法：python crawl_spells.py            （只用标准库；原始页面缓存在 tools/.cache/，重跑不再请求原站）
输出：data/spells.json、tools/parse_report.txt
"""
import hashlib
import html
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, 'tools', '.cache')
OUT_JSON = os.path.join(ROOT, 'data', 'spells.json')
OUT_REPORT = os.path.join(ROOT, 'tools', 'parse_report.txt')

SITE = 'https://5echm.kagangtuya.top/'
INDEX_DIR = 'topics/速查/法术速查/'
INDEXES = [('official', '5E万法大全.html'), ('partner', '合作方万法大全.html')]
DELAY = 1.0                      # 两次网络请求的间隔（秒）
UA = 'Mozilla/5.0 (spellcards crawler; personal use)'

CLASSES = ['吟游诗人', '牧师', '德鲁伊', '圣武士', '游侠', '术士', '法师', '魔契师', '奇械师', '魔战士']
LEVELS = {'戏法': 0, '一环': 1, '二环': 2, '三环': 3, '四环': 4, '五环': 5, '六环': 6, '七环': 7, '八环': 8, '九环': 9}
FIELD_LABELS = [('casting_time', '施法时间'), ('range', '施法距离'), ('components', '法术成分'), ('duration', '持续时间')]
HIGHER_PREFIX = ('升环施法', '戏法强化', '于更高环阶', '在更高环阶', '高环施法')

_last_fetch = [0.0]


def fetch(path):
    """按站内路径（topics/… 未转义）取页面；先查缓存，未命中才请求原站并限速。"""
    os.makedirs(CACHE, exist_ok=True)
    fn = os.path.join(CACHE, hashlib.sha1(path.encode('utf-8')).hexdigest() + '.html')
    if os.path.exists(fn):
        return open(fn, 'rb').read().decode('utf-8', 'replace')
    wait = DELAY - (time.time() - _last_fetch[0])
    if wait > 0:
        time.sleep(wait)
    url = SITE + urllib.parse.quote(path)
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    data = urllib.request.urlopen(req, timeout=90).read()
    _last_fetch[0] = time.time()
    open(fn, 'wb').write(data)
    return data.decode('utf-8', 'replace')


# ---------------- HTML → 纯文本 ----------------
_CJK = r'[　-〿㐀-鿿＀-￯]'


def html_to_text(frag):
    """把一段详述 HTML 转为多行纯文本：<br>/<p>/<li>/<tr> 分行，列表项加「•」，表格单元以「｜」分隔；
    源码中的硬换行视为空白，中文字符之间的空白去掉。"""
    s = re.sub(r'(?is)<(script|style)[^>]*>.*?</\1>', '', frag)
    s = re.sub(r'[\r\n\t]+', ' ', s)
    # 表格：单元格内的段落/换行压成空格，使每个表格行输出为一行「单元｜单元｜…」
    s = re.sub(r'(?is)<t([dh])\b([^>]*)>(.*?)</t\1>',
               lambda m: '<t%s%s>%s</t%s>' % (m.group(1), m.group(2),
                                             re.sub(r'(?i)<(br|p|div)\b[^>]*>|</(p|div)>', ' ', m.group(3)), m.group(1)), s)
    s = re.sub(r'(?i)<br\s*/?>', '\n', s)
    s = re.sub(r'(?i)<li[^>]*>', '\n• ', s)
    s = re.sub(r'(?i)</(p|div|li|tr|table|ul|ol|blockquote|h\d)>', '\n', s)
    s = re.sub(r'(?i)<(p|div|tr|table|ul|ol|blockquote|h\d)(\s[^>]*)?>', '\n', s)
    s = re.sub(r'(?i)</t[dh]>\s*<t[dh][^>]*>', '｜', s)
    s = re.sub(r'<[^>]+>', '', s)
    s = html.unescape(s).replace('\xa0', ' ')
    lines = []
    for ln in s.split('\n'):
        ln = re.sub(r'[ 　]+', ' ', ln).strip()
        ln = re.sub(r'(?<=%s) (?=\S)|(?<=\S) (?=%s)' % (_CJK, _CJK), '', ln)
        ln = re.sub(r'(\s*｜\s*)+', '｜', ln).strip('｜ ')        # 表格空单元格
        if not ln:
            continue
        if lines and lines[-1] == '•':              # <LI><DIV>… 的列表项：符号与内容并为一行
            lines[-1] = '•' + ln
        else:
            lines.append(ln)
    return lines


# ---------------- 索引表 ----------------

def split_name(spell):
    """「中文名English Name」→ (中文名, 英文名)。英文部分从第一个拉丁字母开始。"""
    m = re.match(r'^(.*?)([A-Za-z].*)$', spell.strip())
    if not m or not m.group(1).strip():
        return spell.strip(), ''
    return m.group(1).strip(), m.group(2).strip()


def parse_index(table, fname):
    raw = fetch(INDEX_DIR + fname)
    rows = []
    for attrs, body in re.findall(r'(?is)<tr([^>]*)>(.*?)</tr>', raw):
        href = re.search(r'(?i)href="([^"]+)"', body)
        if not href:
            continue
        tags = re.search(r'tags="([^"]*)"', attrs)
        spell = re.search(r'spell="([^"]*)"', attrs)
        cells = [' '.join(html_to_text(c)) for c in re.findall(r'(?is)<td[^>]*>(.*?)</td>', body)]
        if len(cells) < 11:
            continue
        link = urllib.parse.unquote(html.unescape(href.group(1)))
        page, _, anchor = link.partition('#')
        page = os.path.normpath(os.path.join(INDEX_DIR, page)).replace('\\', '/')
        name_full = html.unescape(spell.group(1)) if spell else cells[0]
        zh, en = split_name(name_full)
        lv_text = cells[1]
        tag_list = html.unescape(tags.group(1)).split() if tags else []
        rows.append({
            'table': table, 'name_zh': zh, 'name_en': en, 'level': LEVELS.get(lv_text), 'level_text': lv_text,
            'school': cells[2], 'classes': [c for c in CLASSES if c in tag_list], 'time': cells[4],   # 职业全称取自 tags
            'v': cells[5] != '×', 's': cells[6] != '×', 'm': cells[7] if cells[7] != '×' else '',
            'ritual': cells[8] == '√', 'concentration': cells[9] == '√', 'source': cells[10],
            'tags': tag_list,
            'page': page, 'anchor': anchor,
        })
    return rows


# ---------------- 详述页 ----------------

def extract_block(raw, anchor):
    """返回锚点所在标题起、至下一个同级或更高级标题止的 HTML 片段；找不到锚点返回 None。
    法术后附的召唤物数据卡等用更低级的标题（如 h5/h6），需一并收入。"""
    m = None
    for a in (anchor, html.escape(anchor, quote=True)):
        m = re.search(r'(?is)<(h[1-6]|a|p|div|span)\b[^>]*\b(?:id|name)\s*=\s*["\']%s["\'][^>]*>' % re.escape(a), raw)
        if m:
            break
    if not m:
        return None
    start, level = m.start(), 4
    if m.group(1).lower().startswith('h'):
        level = int(m.group(1)[1])
    else:                                                    # 锚点在标题内部的 <a> 上
        hm = re.search(r'(?is)<h([1-6])[^>]*>(?:(?!</h[1-6]>).)*$', raw[:m.end()])
        if hm:
            start, level = hm.start(), int(hm.group(1))
    return raw[start:block_end(raw, m.end(), level)]


def block_end(raw, pos, level):
    """pos 之后第一个级别 ≤ level 的标题位置（或 </body>、文末）。"""
    nxt = re.search(r'(?is)<h([1-%d])\b' % level, raw[pos:])
    end = pos + nxt.start() if nxt else len(raw)
    body_end = raw.lower().find('</body>', pos)
    return min(end, body_end) if body_end != -1 else end


def parse_detail(lines):
    """把详述纯文本行拆成 标题 / 类型行 / 四项要素 / 正文 / 升环。"""
    d = {'heading': '', 'type_line': '', 'casting_time': '', 'range': '', 'components': '', 'duration': '',
         'body': '', 'higher': ''}
    if not lines:
        return d, False
    d['heading'] = lines[0]
    rest = lines[1:]
    if rest and not rest[0].startswith(tuple(lb for _, lb in FIELD_LABELS)):
        # 「一环防护（…）」「塑能戏法（…）」：环阶与学派之间的空格在合并源码断行时被去掉，这里补回
        tl = re.sub(r'^(戏法|[一二三四五六七八九]环)(?=[^\s（(])', r'\1 ', rest[0])
        d['type_line'] = re.sub(r'^([^\s（(]{2})(戏法)', r'\1 \2', tl)
        rest = rest[1:]
    body = []
    for ln in rest:
        hit = False
        for key, lb in FIELD_LABELS:
            if not d[key] and re.match(r'^%s\s*[：:]' % lb, ln):
                d[key] = re.sub(r'^%s\s*[：:]\s*' % lb, '', ln)
                hit = True
                break
        if hit:
            continue
        if not d['higher'] and ln.startswith(HIGHER_PREFIX):
            d['higher'] = ln
            continue
        body.append(ln)
    d['body'] = '\n'.join(body)
    ok = all(d[k] for k, _ in FIELD_LABELS) and bool(d['body'])
    return d, ok


def main():
    spells, report = [], []
    for table, fname in INDEXES:
        rows = parse_index(table, fname)
        report.append('%s：索引 %d 条' % (fname, len(rows)))
        spells.extend(rows)
    pages = sorted({s['page'] for s in spells})
    report.append('详述页 %d 个' % len(pages))
    raws = {}
    for i, pg in enumerate(pages, 1):
        try:
            raws[pg] = fetch(pg)
        except Exception as e:      # 单页失败不影响其余
            report.append('抓取失败 %s：%s' % (pg, e))
        print('\r抓取详述页 %d/%d' % (i, len(pages)), end='', file=sys.stderr)
    print(file=sys.stderr)

    seen, missing, partial, relocated = {}, [], [], []
    for s in spells:
        base = '%s-%s' % (s['table'][0], re.sub(r'[^A-Za-z0-9]+', '_', s['name_en'] or s['anchor']).strip('_').lower())
        n = seen.get(base, 0)
        seen[base] = n + 1
        s['id'] = base if n == 0 else '%s_%d' % (base, n + 1)
        rel = s['page'][len('topics/'):] if s['page'].startswith('topics/') else s['page']
        s['url'] = SITE + '?page=' + urllib.parse.quote(rel, safe='') + ('#' + urllib.parse.quote(s['anchor']) if s['anchor'] else '')
        raw = raws.get(s['page'])
        frag = extract_block(raw, s['anchor']) if raw else None
        if frag is not None and s['name_zh'] not in (html_to_text(frag) or [''])[0]:
            # 原站索引的锚点指向了别的法术（如「幸运符」链到 #Sanctum_of_the_Flock）：按名称在同页重新定位
            hm = re.search(r'(?is)<h([1-6])\b[^>]*>\s*(?:<[^>]+>\s*)*%s\s*(?:<[^>]+>\s*)*[｜|]' % re.escape(s['name_zh']), raw)
            if hm:
                frag = raw[hm.start():block_end(raw, hm.end(), int(hm.group(1)))]
                relocated.append(s)
        if frag is None:
            s.update({'heading': '', 'type_line': '', 'casting_time': '', 'range': '', 'components': '', 'duration': '',
                      'body': '', 'higher': '', 'text': '', 'parse_ok': False})
            missing.append(s)
            continue
        lines = html_to_text(frag)
        d, ok = parse_detail(lines)
        s.update(d)
        s['parse_ok'] = ok
        if ok:
            s['text'] = ''                       # 已拆分的不再重复保存原文全文，减小数据文件
        else:
            s['text'] = '\n'.join(lines)
            partial.append(s)
        del s['page'], s['anchor']

    for s in missing:
        s.pop('page', None)
        s.pop('anchor', None)
    spells.sort(key=lambda x: (x['table'] != 'official', x['level'] if x['level'] is not None else 99, x['name_en'].lower()))
    os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
    with open(OUT_JSON, 'w', encoding='utf-8') as f:
        json.dump({'source': SITE, 'generated': time.strftime('%Y-%m-%d'), 'count': len(spells), 'spells': spells},
                  f, ensure_ascii=False, separators=(',', ':'))

    ok = len(spells) - len(missing) - len(partial)
    summary = '合计 %d 条：完整拆分 %d，部分拆分 %d，未找到锚点 %d' % (len(spells), ok, len(partial), len(missing))
    report.append(summary)
    report.append('\n== 原站锚点有误，已按名称在同页重新定位 ==')
    report += ['%s｜%s｜%s' % (s['name_zh'], s['source'], s['url']) for s in relocated]
    report.append('\n== 未找到锚点 ==')
    report += ['%s｜%s｜%s' % (s['name_zh'], s['source'], s.get('url', '')) for s in missing]
    report.append('\n== 部分拆分（缺少要素或正文，网页将显示原文全文） ==')
    for s in partial:
        lack = [lb for k, lb in FIELD_LABELS if not s[k]] + ([] if s['body'] else ['正文'])
        report.append('%s｜%s｜缺：%s' % (s['name_zh'], s['source'], '、'.join(lack)))
    with open(OUT_REPORT, 'w', encoding='utf-8') as f:
        f.write('\n'.join(report))
    print('完成：' + summary, file=sys.stderr)


if __name__ == '__main__':
    main()
