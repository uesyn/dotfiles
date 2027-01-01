/* An untracked candidate may disappear, enter the index, become ignored
   or collide with a deletion between listing, reading and confirmation.
   Model eligibility at each check, not an atomic snapshot of the filesystem. */
byte state=1, indexStamp;
#define OK (state==1 || state==2)
inline edit() {
  atomic {
    if
    :: state=1
    :: state=2
    :: state=3 /* ignored or absent */
    :: state=4; indexStamp++ /* added or removed */
    fi
  }
}
active proctype Writer(){ edit(); edit() }
active proctype Reader(){
  byte stamp, body, last;
  bool raced;
  stamp=indexStamp;
  if :: OK -> skip :: else -> goto done fi;
  atomic { body=state; raced=stamp!=indexStamp }
  atomic {
    last=state;
#ifndef SKIP_ELIGIBILITY
    if :: !OK -> goto done :: else -> skip fi;
#endif
#ifndef SKIP_INDEX
    if :: stamp!=indexStamp -> goto done :: else -> skip fi;
#endif
    assert(last==1 || last==2);
    assert(!raced);
    /* Ignore rules can change and change back between observations.
       Stronger guarantees require a filesystem transaction. */
#ifdef ALWAYS_ELIGIBLE
    assert(body==1 || body==2)
#endif
  }
done: skip
}
