/* Specification only. One shared open thread, independent personal ranges.
   The original line can be inline (1), changed (2), ambiguous (3), missing
   from this person's comparison (4) or unavailable (5). Evidence is input. */
byte latest=1, visible=1, placement=1;
bool resolved, rangeA=true, rangeB=true, exists=true;
active proctype User() {
  do
  :: atomic { rangeA=!rangeA;
#ifdef GLOBAL_BASE
       rangeB=rangeA;
#endif
       assert(rangeB) }
  :: resolved=!resolved
  od
}
active proctype Agent() {
  do
  :: atomic {
       if :: latest=1 :: latest=2 :: latest=3 :: latest=5 fi;
#ifdef MOVE_EARLY
       placement=latest;
#endif
       assert(placement==visible)
     }
  od
}
active proctype Viewer() {
  bool was;
  do
  :: atomic {
       was=resolved;
       if :: latest==5 -> visible=5
          :: latest!=5 && !rangeA -> visible=4
          :: else -> visible=latest fi;
       placement=visible;
#ifdef RESOLVE_OLD
       if :: visible==2 -> resolved=true :: else -> skip fi;
#endif
#ifdef DROP_OUTSIDE
       if :: visible==4 -> exists=false :: else -> skip fi;
#endif
       assert(exists && was==resolved);
       assert(placement==visible && (latest!=5 || placement==5))
     }
  od
}
