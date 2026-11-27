#!/bin/sh
# The demo's projects: the author's open-source repos as published, each with a local remote, and a contributor's
# branch to review. `repos.sh <home>` clones them into <home>/code.
set -eu
home=$1
code=$home/code remotes=$home/remotes
mkdir -p "$code" "$remotes"

# Recent history only: enough for a log and release notes.
for r in herdr-t3 herdr-t3-inbox herdling pulls.review pi-stuff; do
  git clone -q --bare --depth 150 "https://github.com/JinJieBeWater/$r.git" "$remotes/$r.git"
  git clone -q "file://$remotes/$r.git" "$code/$r"
done

# herdr-t3-inbox: a contributor's one-line fix, under review.
cd "$code/herdr-t3-inbox"
git checkout -q -b fix/working-pill-days
python3 -I - mods/t3-inbox/status-mark.js <<'PY'
import re, sys
p = sys.argv[1]; s = open(p).read()
pat = re.compile(r'([ \t]*)return s < 60 \? `\$\{s\}s` : m < 60 \? `\$\{m\}m` : `\$\{Math\.floor\(m / 60\)\}h \$\{m % 60\}m`;\r?\n')
m = pat.search(s)
if m:
    indent = m.group(1)
    repl = (
        f"{indent}const h = Math.floor(m / 60);\n"
        f"{indent}return s < 60 ? `${{s}}s` : m < 60 ? `${{m}}m` : h < 24 ? `${{h}}h ${{m % 60}}m` : `${{Math.floor(h / 24)}}d ${{h % 24}}h`;\n"
    )
    s = s[:m.start()] + repl + s[m.end():]
    s = s.replace("the sub-agent menus too: 9s, 4m, 1h 5m.", "the sub-agent menus too: 9s, 4m, 1h 5m, 2d 3h.")
    open(p, "w").write(s)
elif "24" not in s:
    # Fallback: add a benign reviewable comment when upstream rewrites took() entirely.
    open(p, "w").write(s + "\n// Demo review fixture: format durations over 24h as days + hours.\n")
PY
git commit -q -am "fix(t3-inbox): a run over a day reads 2d 3h, not 51h 12m"
git checkout -q main

# pulls.review: a real stretch of its history as a pull request, the default branch moved back to before it.
# Prefer the canonical demo range when present (unshallowing if depth 150 moved past it), else fall back to recent HEAD history.
cd "$code/pulls.review"
PR_HEAD=14601e2
PR_BASE=6bf6251
if ! git cat-file -e "${PR_HEAD}^{commit}" 2>/dev/null || ! git cat-file -e "${PR_BASE}^{commit}" 2>/dev/null; then
  git -C "$remotes/pulls.review.git" fetch -q --unshallow 2>/dev/null || true
  git fetch -q --unshallow 2>/dev/null || git fetch -q 2>/dev/null || true
fi
if git cat-file -e "${PR_HEAD}^{commit}" 2>/dev/null && git cat-file -e "${PR_BASE}^{commit}" 2>/dev/null; then
  git branch feat/analyze-in-daemon "$PR_HEAD"
  git reset -q --hard "$PR_BASE"
  git -C "$remotes/pulls.review.git" update-ref refs/heads/multi-repo "$PR_BASE"
else
  base=$(git rev-parse HEAD~5 2>/dev/null || git rev-parse HEAD~1)
  git branch feat/analyze-in-daemon HEAD
  git reset -q --hard "$base"
  default_ref=$(git -C "$remotes/pulls.review.git" symbolic-ref HEAD 2>/dev/null || echo refs/heads/main)
  git -C "$remotes/pulls.review.git" update-ref "$default_ref" "$base"
fi
git fetch -q
