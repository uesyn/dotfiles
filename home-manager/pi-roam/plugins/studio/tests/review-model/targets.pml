/* One path, fixed Base. Values 1,2 are different versions. The two
   readers have independent snapshots but share the same personal epoch. */
byte marks[2], expectedMarks[2];
byte disk=1, idx=2;
bool added, ignored, removed, inBase;
#define ELIGIBLE (!added && !removed && !inBase && !ignored)
inline scan() {
  atomic {
    bool visible;
    visible = !added && !ignored;
#ifndef UNION_LISTS
    visible = visible && !removed && !inBase;
#endif
    assert(visible == ELIGIBLE);
    /* Staged deletion wins, including when Base does not contain the path. */
    assert(!visible || (!removed && !inBase))
  }
}
inline writeMark(which,v) {
  expectedMarks[which]=v;
#ifdef SINGLE_MARK
  marks[0]=v; marks[1]=v;
#else
  marks[which]=v;
#endif
  assert(marks[0]==expectedMarks[0] && marks[1]==expectedMarks[1])
}
init {
  byte target, request, displayed, current;
  if :: inBase=true :: skip fi;
  if :: removed=true :: skip fi;
  if :: ignored=true :: skip fi;
  scan();
  if
  :: ELIGIBLE ->
    writeMark(0,disk);
    added=true; idx=disk;
#ifdef KEY_BY_STATUS
    marks[0]=0;
#endif
    assert(marks[0]==disk);
    disk=2
  :: else -> added=true
  fi;
  scan();
  if :: idx=disk :: skip fi;
  if :: target=0; displayed=disk :: target=1; displayed=idx fi;
  if :: disk=1 :: disk=2 :: idx=1 :: idx=2 :: skip fi;
  /* Even identical bytes cannot authorize the other target's mark. */
  if :: request=0 :: request=1 fi;
#ifndef CROSS_TARGET
  if :: request!=target -> goto done :: else -> skip fi;
#endif
  if :: request==0 -> current=disk :: else -> current=idx fi;
#ifdef CHECK_WORKTREE
  current=disk;
#endif
  if
  :: displayed==current ->
    assert((target==0 && displayed==disk) || (target==1 && displayed==idx));
    assert(request==target);
    writeMark(request,displayed)
  :: else -> skip
  fi;
done: skip
}
