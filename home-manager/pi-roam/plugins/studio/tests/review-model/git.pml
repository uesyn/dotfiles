/* 0 absent, 1 Base, 2 changed. Status 3 denotes deletion. A stamp is
   assumed distinct after each normal Git index replacement, not a lock. */
byte idx=1, work=2, stamp;
#define NET ((idx==0 && work!=0) || work!=1)
inline statusOf(s) {
  if
  :: !idx || !work -> s=3
  :: idx && work==2 -> s=2
  :: else -> s=0
  fi;
  assert((s!=0)==NET)
}
inline external() {
  atomic {
    if
    :: idx=0; stamp++; work=2 /* git rm --cached */
    :: idx=2; stamp++; work=1 /* staged change cancelled in worktree */
    :: idx=2; stamp++; work=2 /* commit / add */
    :: work=0
    :: work=1
    :: work=2
    fi
  }
}
active proctype Writer() { external(); external() }
active proctype Reader() {
  byte status, body, last, firstStamp;
  bool detached, accepted;
  firstStamp=stamp;
  atomic { statusOf(status) }
#ifndef OLD_READER
  if :: firstStamp==stamp -> skip :: else -> goto done fi;
#endif
  atomic {
    if
    :: status==2 && work -> body=work; detached=(!idx)
    :: status==3 ->
#ifdef READ_REPLACEMENT
       body=work;
#endif
       assert(!body)
    :: else -> goto done
    fi
  }
  atomic { statusOf(last) }
#ifdef OLD_READER
  accepted=true;
#else
  accepted=true;
#ifndef NO_FENCE
  if :: firstStamp!=stamp -> accepted=false :: else -> skip fi;
#endif
#ifndef NO_RECHECK
  if :: last!=status -> accepted=false :: else -> skip fi;
#endif
#ifndef ALLOW_REVERT
  if :: body==1 -> accepted=false :: else -> skip fi;
#endif
#endif
  assert(!accepted || !detached);
  assert(!accepted || body!=1);
  assert(!accepted || last==status);
done: skip
}
