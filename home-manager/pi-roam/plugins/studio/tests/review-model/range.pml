/* Personal.select/read/remove, one Session, two people. Atomic blocks are
   transactions. Tab 1 and 2 may observe different HEADs before initialization.
   A third tab advances the base twice, including a return to the first ID. */
byte base[2], epoch[2];
bool marked[2], removed[2];
bool archived;
byte winner;

inline invariant() {
  assert(!removed[0] || (!epoch[0] && !marked[0]));
  assert(!removed[1] || (!epoch[1] && !marked[1]));
  assert(removed[1] || (base[1]==3 && marked[1] && epoch[1]==4));
  assert(!epoch[0] || (epoch[0]==1 && base[0]==winner) ||
         (epoch[0]==2 && base[0]!=winner) || (epoch[0]==3 && base[0]==winner));
  assert(epoch[0]<=1 || !marked[0]);
}

proctype Open(byte head) {
  byte seen;
  atomic { seen=epoch[0] }
  /* No expected epoch on first read. The old request must not reset a
     newer range. A normal refresh uses the previous base, not HEAD. */
  atomic {
    if
#ifdef REVIVE
    :: true ->
#else
    :: removed[0] -> skip
    :: !removed[0] ->
#endif
      if
      :: !epoch[0] -> winner=head; base[0]=head; epoch[0]=1
      :: epoch[0] ->
#ifdef OVERWRITE
        if :: !seen -> base[0]=head :: else -> skip fi
#else
        skip
#endif
      fi
    fi;
    invariant()
  }
}

inline reset(nextBase) {
  epoch[0]++; base[0]=nextBase;
#ifndef KEEP_MARK
  marked[0]=false;
#endif
#ifdef RESET_ALL
  marked[1]=false;
#endif
  invariant()
}
proctype Change() {
  byte expected;
  atomic { expected=epoch[0] }
  atomic {
    if
    :: expected==1 && epoch[0]==expected -> reset(3-winner)
    :: else -> skip
    fi
  }
  atomic {
    if
    :: epoch[0]==2 -> reset(winner)
    :: else -> skip
    fi
  }
}
proctype OldTab() {
  byte ticket;
  atomic { ticket=epoch[0] }
  atomic {
    if
#ifdef ABA
    :: ticket==1 && base[0]==winner -> marked[0]=true
#else
    :: ticket==1 && epoch[0]==ticket -> marked[0]=true
#endif
    :: else -> skip
    fi;
    invariant()
  }
}
inline erase(i) {
  removed[i]=true; epoch[i]=0; marked[i]=false; base[i]=0
}
proctype Life() {
  atomic { archived=true;
#ifdef ARCHIVE_ERASE
    marked[1]=false;
#endif
    invariant() }
  atomic { archived=false; invariant() }
  atomic { erase(0); invariant() }
  atomic { erase(0); erase(1); invariant() }
}
init {
  atomic {
    base[1]=3; epoch[1]=4; marked[1]=true;
    run Open(1); run Open(2); run Change(); run OldTab(); run Life()
  }
}
