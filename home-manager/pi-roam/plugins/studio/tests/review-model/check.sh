#!/bin/sh
# Full-state DFS. Compile each variant; mutation choices are preprocessor
# switches, so that counterexamples can be replayed against the same source.
set -eu
src=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
cp "$src"/*.pml .
spin -V
run() {
  model=$1 mutation=$2
  defs=; flags=-DSAFETY; mode=
  if [ "$mutation" != normal ]; then defs="-D$mutation"; fi
  if [ "$model" = progress ]; then flags=; mode=-a; fi
  printf '%-10s %-20s ' "$model" "$mutation"
  rm -f *.trail
  spin -a $defs "$model.pml" >gen.log || { cat gen.log; exit 1; }
  ${CC:-cc} -O1 -DNOREDUCE $flags -o pan pan.c
  ./pan $mode -m10000 -w19 -c1 >log 2>&1 || { cat log; exit 1; }
  if grep -Eq 'max search depth too small|out of memory|VECTORSZ is too small' log; then cat log; exit 1; fi
  if [ "$mutation" = normal ]; then
    grep -Eq 'errors: +0$' log && ! grep -q 'Search not completed' log || { cat log; exit 1; }
    awk '/states, stored/{s=$1} /transitions +\(/{print s, "states,",$1,"transitions"}' log
  else
    fault='assertion violated'
    if [ "$mutation" = NEVER_COMPLETE ]; then fault='acceptance cycle'; fi
    grep -q "$fault" log && grep -Eq 'errors: +1$' log || { cat log; exit 1; }
    spin -t -p -g $defs "$model.pml" >trace
    grep -Eq 'assertion violated|START OF CYCLE' trace || { cat trace; exit 1; }
    echo 'counterexample replayed'
    if [ "${TRACE:-}" = "$mutation" ]; then cat trace; fi
  fi
}
for m in range confirm git threads progress targets others commits; do run "$m" normal; done
for bug in REVIVE OVERWRITE KEEP_MARK RESET_ALL ABA ARCHIVE_ERASE; do run range "$bug"; done
for bug in NO_CHECK NO_EPOCH NO_CAS MARK_DISK FORGET_GEN EXACT_AT_WRITE; do run confirm "$bug"; done
for bug in READ_REPLACEMENT OLD_READER NO_FENCE NO_RECHECK ALLOW_REVERT; do run git "$bug"; done
for bug in GLOBAL_BASE MOVE_EARLY RESOLVE_OLD DROP_OUTSIDE; do run threads "$bug"; done
for bug in FILTERED PARTIAL_OK NEVER_COMPLETE; do run progress "$bug"; done
for bug in UNION_LISTS KEY_BY_STATUS SINGLE_MARK CHECK_WORKTREE CROSS_TARGET; do run targets "$bug"; done
for bug in SKIP_ELIGIBILITY SKIP_INDEX ALWAYS_ELIGIBLE; do run others "$bug"; done
for bug in CLEAR_COMMITS SHARE_TICKET IGNORE_HEAD SHARE_COMMIT; do run commits "$bug"; done
