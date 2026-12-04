"""核对 data/spells_brief.json（法术简写）。

检查：
  - 每条简写的 id 在 data/spells.json 中存在，字段格式正确（body 非空，higher/meta 为字符串）；
  - 原文中的骰子式与数字在简写里是否都还出现（只作提示：环阶写法、属性调整值等差异属正常）。

用法：python check_brief.py            （结果写入 tools/brief_report.txt，并在终端打印汇总）
"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data', 'spells.json')
BRIEF = os.path.join(ROOT, 'data', 'spells_brief.json')
OUT_REPORT = os.path.join(ROOT, 'tools', 'brief_report.txt')
NUM = re.compile(r'\d+d\d+(?:\+\d+)?|\d+')


def main():
    spells = {s['id']: s for s in json.load(open(DATA, encoding='utf-8'))['spells']}
    brief = json.load(open(BRIEF, encoding='utf-8'))['brief']
    errors = []
    hints = []
    total_orig = total_brief = 0
    for sid, b in brief.items():
        s = spells.get(sid)
        if s is None:
            errors.append('未知 id：%s' % sid)
            continue
        if not isinstance(b.get('body'), str) or not b['body'].strip():
            errors.append('%s：body 为空或格式错误' % sid)
            continue
        if not all(isinstance(b.get(k, ''), str) for k in ('higher', 'meta')):
            errors.append('%s：higher/meta 须为字符串' % sid)
            continue
        orig = (s['body'] + s['higher']) if s['parse_ok'] else s['text']
        text = b['body'] + b.get('higher', '') + b.get('meta', '')
        total_orig += len(orig)
        total_brief += len(text)
        lost = sorted(set(NUM.findall(orig)) - set(NUM.findall(text)))
        if lost:
            hints.append('%s %s（%s）缺失数字：%s' % (sid, s['name_zh'], s['source'], ' '.join(lost)))
    summary = '简写 %d 条，错误 %d 条，数字提示 %d 条；原文 %d 字 → 简写 %d 字（%d%%）' % (
        len(brief), len(errors), len(hints), total_orig, total_brief, 100 * total_brief // max(total_orig, 1))
    with open(OUT_REPORT, 'w', encoding='utf-8') as fp:
        fp.write('\n'.join([summary, '', '== 错误 =='] + errors + ['', '== 数字提示 =='] + hints) + '\n')
    print(summary)
    print('详情见 ' + OUT_REPORT)


if __name__ == '__main__':
    main()
