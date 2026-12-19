#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
깃허브에 올리기(push) 전에, 올라갈 내용에 학생 개인정보가 섞여 있는지 검사합니다.

- 이 스크립트는 이 PC 안에서만 동작하고 인터넷에 아무것도 보내지 않습니다.
- 찾은 내용(이름·문장)은 화면에 그대로 찍지 않고 '김○○'처럼 가려서 보여 줍니다.

검사하는 것
  1) 올리면 안 되는 파일 종류: 엑셀(xlsx·xls·csv), PDF, 한글(hwp·hwpx), JSON, 워드, 압축파일,
     내보낸 점검 결과(생기부점검_*.html), 그리고 확장자를 바꿔도 내용이 엑셀·PDF·한글인 파일
  2) 원본 엑셀(기본: 저장소 옆 '생기부 자료' 폴더)에서 뽑은
     학생 이름, 교사 이름, 학교 이름, 특기사항 문장이 코드·문서·커밋 메시지에 들어 있는지
  3) 원본이 없어도 잡히는 것: 휴대전화 번호, 주민등록번호, 개인 이메일, '성명: ○○○' 꼴
  4) privacy-local.txt 에 적어 둔 금지 단어(학교 이름 등)

사용법
  python3 tools/privacy_check.py             # 아직 원격에 없는 커밋 + 현재 HEAD 전체 검사
  python3 tools/privacy_check.py --pre-push  # git pre-push 훅에서 사용 (표준입력으로 ref 목록)
  python3 tools/privacy_check.py --claude-hook  # Claude Code PreToolUse 훅에서 사용

설정 파일 privacy-local.txt (깃허브에 올라가지 않음, .gitignore 처리)
  dir=../생기부 자료        # 원본 엑셀 폴더 (여러 줄 가능)
  word=○○중학교            # 무조건 막을 단어
  allow=하늘                # 이름으로 잘못 잡히는 일반 낱말 허용
"""
import json
import os
import re
import subprocess
import sys
import zipfile

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOCAL_CONF = os.path.join(REPO, 'privacy-local.txt')
DEFAULT_DIRS = [os.path.join(os.path.dirname(REPO), '생기부 자료')]
ZERO = '0' * 40

BLOCK_EXT = re.compile(r'\.(xlsx|xlsm|xlsb|xls|csv|tsv|pdf|hwp|hwpx|json|docx|doc|pptx|ppt|zip|7z|rar|numbers|pages)$', re.I)
ALLOW_PATHS = {'.claude/settings.json'}
EXPORT_NAME = re.compile(r'(^|/)생기부점검_[^/]*\.html?$')
MAGIC = [
    (b'PK\x03\x04', '압축/엑셀(xlsx)/한글(hwpx) 형식'),
    (b'%PDF', 'PDF 형식'),
    (b'\xd0\xcf\x11\xe0', '옛 엑셀(xls)/한글(hwp) 형식'),
]
PHONE = re.compile(r'(?<!\d)01[016789][-. ]?\d{3,4}[-. ]?\d{4}(?!\d)')
RRN = re.compile(r'(?<!\d)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])-?[1-4]\d{6}(?!\d)')
EMAIL = re.compile(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}')
EMAIL_OK = re.compile(r'(noreply|no-reply)@|@(example\.(com|org)|anthropic\.com|users\.noreply\.github\.com)$', re.I)
NAME_LABEL = re.compile(r'(성\s*명|이\s*름|학생명|교사명|담임)\s*[:：]\s*([가-힣]{2,5})(?![가-힣])')
LABEL_SRC = re.compile(r'([가-힣]{0,4}명|이\s*름|담\s*임)\s*[:：]\s*([가-힣]{2,5})(?![가-힣])')
HANGUL = re.compile(r'[가-힣]')
NOT_NAMES = {'성명', '번호', '학년', '학기', '과목', '영역', '이름', '없음', '비고', '합계'}


def git(*args, binary=False):
    out = subprocess.run(['git', '-C', REPO] + list(args), stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if out.returncode != 0:
        raise RuntimeError('git ' + ' '.join(args) + ' 실패: ' + out.stderr.decode('utf-8', 'replace').strip())
    return out.stdout if binary else out.stdout.decode('utf-8', 'replace')


def mask(s):
    s = s.strip()
    if not s:
        return ''
    if len(s) <= 5:
        return s[0] + '○' * (len(s) - 1)
    return s[:2] + '○○○…(' + str(len(s)) + '자)'


def norm(s):
    return re.sub(r'\s+', '', s)


# ---------- 설정과 원본 엑셀 읽기 ----------
def read_conf():
    dirs, words, allow = [], [], set()
    if os.path.exists(LOCAL_CONF):
        with open(LOCAL_CONF, encoding='utf-8') as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith('#') or '=' not in line:
                    continue
                k, v = line.split('=', 1)
                k, v = k.strip(), v.strip()
                if k == 'dir' and v:
                    dirs.append(v if os.path.isabs(v) else os.path.normpath(os.path.join(REPO, v)))
                elif k == 'word' and v:
                    words.append(v)
                elif k == 'allow' and v:
                    allow.add(v)
    return (dirs or DEFAULT_DIRS), words, allow


def xlsx_rows(path):
    """xlsx 파일의 각 시트를 {행번호: [(열번호, 값)]} 로 돌려준다."""
    z = zipfile.ZipFile(path)
    ss = []
    if 'xl/sharedStrings.xml' in z.namelist():
        x = z.read('xl/sharedStrings.xml').decode('utf-8', 'replace')
        for si in re.findall(r'<si>(.*?)</si>', x, re.S):
            ss.append(unescape(''.join(re.findall(r'<t[^>]*>(.*?)</t>', si, re.S))))
    for name in z.namelist():
        if not re.match(r'xl/worksheets/sheet\d+\.xml$', name):
            continue
        x = z.read(name).decode('utf-8', 'replace')
        rows = {}
        for m in re.finditer(r'<c r="([A-Z]+)(\d+)"([^>]*?)(?:/>|>(.*?)</c>)', x, re.S):
            col, r, attrs, body = m.groups()
            body = body or ''
            t = re.search(r'\bt="(\w+)"', attrs)
            t = t.group(1) if t else ''
            v = re.search(r'<v>(.*?)</v>', body, re.S)
            if t == 's' and v:
                val = ss[int(v.group(1))]
            elif t == 'inlineStr':
                val = unescape(''.join(re.findall(r'<t[^>]*>(.*?)</t>', body, re.S)))
            else:
                val = unescape(v.group(1)) if v else ''
            if val.strip():
                c = 0
                for ch in col:
                    c = c * 26 + ord(ch) - 64
                rows.setdefault(int(r), []).append((c, val))
        yield rows


def unescape(s):
    return (s.replace('&lt;', '<').replace('&gt;', '>').replace('&quot;', '"')
            .replace('&apos;', "'").replace('&#10;', '\n').replace('&amp;', '&'))


def collect_sensitive(dirs, allow):
    names, schools, texts, files = set(), set(), [], 0
    for d in dirs:
        if not os.path.isdir(d):
            continue
        for root, _, fs in os.walk(d):
            for fn in fs:
                if not fn.lower().endswith(('.xlsx', '.xlsm')) or fn.startswith('~$'):
                    continue
                try:
                    sheets = list(xlsx_rows(os.path.join(root, fn)))
                except Exception:
                    continue
                files += 1
                for rows in sheets:
                    name_col = None
                    for r in sorted(rows):
                        cells = sorted(rows[r])
                        for c, v in cells:
                            n = norm(v)
                            if n == '성명':
                                name_col = c
                            m = LABEL_SRC.search(v)
                            if m and norm(m.group(2)) not in NOT_NAMES:
                                names.add(m.group(2))
                            if re.fullmatch(r'[가-힣]{2,10}(중|고등|초등)?학교', n):
                                schools.add(n)
                            if len(n) >= 30 and len(HANGUL.findall(n)) >= 15:
                                texts.append(n)
                        # 성명 열의 값, 또는 번호 바로 오른쪽 칸의 이름
                        for i, (c, v) in enumerate(cells):
                            n = norm(v)
                            if name_col is not None and c == name_col and re.fullmatch(r'[가-힣]{2,5}', n) and n not in NOT_NAMES:
                                names.add(n)
                            if re.fullmatch(r'\d{1,2}(\.0)?', v.strip()) and i + 1 < len(cells):
                                nn = norm(cells[i + 1][1])
                                if re.fullmatch(r'[가-힣]{2,5}', nn) and nn not in NOT_NAMES:
                                    names.add(nn)
                                break
    words = set()
    for s in schools:
        words.add(s)
        short = re.sub(r'학교$', '', s)
        if len(short) >= 3:
            words.add(short)  # 예: ○○중학교 → ○○중
    names -= allow
    return names, words, texts, files


# ---------- 검사할 내용 모으기 ----------
def blobs_for(tip, base_exclude):
    """tip 트리 전체 + 원격에 없는 커밋들이 추가·수정한 파일. (blob_id, path, 출처) 목록과 커밋 목록."""
    seen, items = set(), []
    for line in git('ls-tree', '-r', '-z', tip).split('\0'):
        if not line:
            continue
        meta, path = line.split('\t', 1)
        _, typ, oid = meta.split()
        if typ == 'blob' and oid not in seen:
            seen.add(oid)
            items.append((oid, path, 'HEAD'))
    commits = [c for c in git('rev-list', tip, *base_exclude).split() if c]
    for c in commits:
        out = git('diff-tree', '-r', '--root', '--no-commit-id', '-z', c)
        parts = out.split('\0')
        i = 0
        while i < len(parts) - 1:
            meta = parts[i]
            if not meta.startswith(':'):
                i += 1
                continue
            fields = meta[1:].split()
            status = fields[4]
            path = parts[i + 1]
            step = 2
            if status[0] in 'RC':
                path = parts[i + 2]
                step = 3
            oid = fields[3]
            if status[0] != 'D' and oid != ZERO and oid not in seen:
                seen.add(oid)
                items.append((oid, path, c[:7]))
            i += step
    return items, commits


def scan(targets, label):
    dirs, words_conf, allow = read_conf()
    names, school_words, texts, nfiles = collect_sensitive(dirs, allow)
    words = set(words_conf) | school_words
    found = []

    def hit(where, rule, sample=''):
        found.append((where, rule, mask(sample) if sample else ''))

    name_res = []
    for n in sorted(names):
        if len(n) >= 3:
            name_res.append((n, re.compile(re.escape(n))))
        else:  # 두 글자 이름은 앞에 한글이 붙지 않을 때만 (낱말 일부로 잘못 잡히는 것 줄이기)
            name_res.append((n, re.compile(r'(?<![가-힣])' + re.escape(n))))
    W = 18  # 원본 문장을 18자씩 겹쳐 잘라 두고, 올릴 내용에 같은 조각이 있는지 본다
    chunks = set()
    for t in texts:
        for i in range(0, len(t) - W + 1):
            ch = t[i:i + W]
            if len(HANGUL.findall(ch)) >= 12:
                chunks.add(ch)

    def check_text(where, text):
        for i, line in enumerate(text.splitlines(), 1):
            loc = where + ':' + str(i)
            for w in words:
                if w and w in line:
                    hit(loc, '금지 단어(학교 이름 등)', w)
            for n, rx in name_res:
                if rx.search(line):
                    hit(loc, '원본 엑셀에 있는 사람 이름', n)
            for m in PHONE.finditer(line):
                hit(loc, '휴대전화 번호', m.group(0))
            for m in RRN.finditer(line):
                hit(loc, '주민등록번호 꼴', m.group(0))
            for m in EMAIL.finditer(line):
                if not EMAIL_OK.search(m.group(0)):
                    hit(loc, '이메일 주소', m.group(0))
            m = NAME_LABEL.search(line)
            if m:
                hit(loc, "'성명: ○○○' 꼴", m.group(2))
        if chunks:
            flat = norm(text)
            for i in range(0, len(flat) - W + 1):
                if flat[i:i + W] in chunks:
                    hit(where, '원본 엑셀의 특기사항 문장', flat[i:i + W])
                    break

    items, commits = targets
    for oid, path, src in items:
        where = path + ('' if src == 'HEAD' else ' (커밋 ' + src + ')')
        if path in ALLOW_PATHS:
            pass
        elif BLOCK_EXT.search(path):
            hit(where, '올리면 안 되는 파일 종류')
            continue
        if EXPORT_NAME.search(path):
            hit(where, '내보낸 점검 결과 파일')
            continue
        data = git('cat-file', 'blob', oid, binary=True)
        bad = [desc for sig, desc in MAGIC if data.startswith(sig)]
        if bad:
            hit(where, '내용이 ' + bad[0] + '인 파일')
            continue
        if b'\0' in data[:8000]:
            continue  # 그 밖의 바이너리(이미지 등)는 글자 검사 생략
        check_text(where, data.decode('utf-8', 'replace'))
        check_text('파일 이름 ' + where, path)
    for c in commits:
        check_text('커밋 메시지 ' + c[:7], git('log', '-1', '--format=%B', c))

    print('[개인정보 검사] ' + label, file=sys.stderr)
    print('  검사한 파일 ' + str(len(items)) + '개, 커밋 ' + str(len(commits)) + '개 / 대조 자료: 원본 엑셀 '
          + str(nfiles) + '개(이름 ' + str(len(names)) + ', 금지 단어 ' + str(len(words))
          + ', 문장 ' + str(len(texts)) + ')', file=sys.stderr)
    if nfiles == 0:
        print('  ! 원본 엑셀 폴더를 찾지 못해 이름·문장 대조는 건너뜀 (privacy-local.txt 의 dir= 확인)', file=sys.stderr)
    if found:
        uniq = []
        for f in found:
            if f not in uniq:
                uniq.append(f)
        print('  ✗ 학생 개인정보로 의심되는 내용 ' + str(len(uniq)) + '건 — 업로드를 막았습니다.', file=sys.stderr)
        for where, rule, sample in uniq[:40]:
            print('    - ' + where + ' : ' + rule + (' [' + sample + ']' if sample else ''), file=sys.stderr)
        if len(uniq) > 40:
            print('    … 외 ' + str(len(uniq) - 40) + '건', file=sys.stderr)
        print('  고친 뒤 다시 커밋하고 올리세요. 일반 낱말이 이름으로 잡혔다면 privacy-local.txt 에 allow=낱말 을 적으세요.', file=sys.stderr)
        return False
    print('  ✓ 개인정보로 의심되는 내용이 없습니다.', file=sys.stderr)
    return True


def main():
    args = sys.argv[1:]
    if '--claude-hook' in args:
        try:
            payload = json.load(sys.stdin)
        except Exception:
            payload = {}
        cmd = (payload.get('tool_input') or {}).get('command', '') or ''
        if not re.search(r'\bgit\b[^\n|;&]*\bpush\b', cmd):
            return 0
        try:
            ok = scan(blobs_for('HEAD', ['--not', '--remotes']), 'Claude가 git push 하기 전 검사')
        except Exception as e:
            print('[개인정보 검사] 검사를 끝내지 못해 업로드를 막았습니다: ' + str(e), file=sys.stderr)
            return 2
        return 0 if ok else 2

    if '--pre-push' in args:
        ok = True
        for line in sys.stdin.read().splitlines():
            parts = line.split()
            if len(parts) != 4:
                continue
            local_ref, local_sha, remote_ref, remote_sha = parts
            if local_sha == ZERO:
                continue  # 원격 브랜치 삭제
            exclude = ['--not', '--remotes'] if remote_sha == ZERO else ['^' + remote_sha, '--not', '--remotes']
            try:
                git('cat-file', '-e', remote_sha) if remote_sha != ZERO else None
            except RuntimeError:
                exclude = ['--not', '--remotes']
            ok = scan(blobs_for(local_sha, exclude), 'git push 전 검사 (' + local_ref + ' → ' + remote_ref + ')') and ok
        return 0 if ok else 1

    try:
        ok = scan(blobs_for('HEAD', ['--not', '--remotes']), '수동 검사')
    except RuntimeError as e:
        print(str(e), file=sys.stderr)
        return 1
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
