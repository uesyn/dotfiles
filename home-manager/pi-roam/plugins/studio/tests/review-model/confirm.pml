/* confirmLatest + Personal.mark. Versions 1/2 are distinct file bytes,
   3 is a tracked deletion. Zero is NOT a deletion: no diff or read failure.
   Ticket from the original scope and path generation zero. */
byte disk=1, mark, gen, epoch=1;
byte successes;
bool live=true;

proctype Confirm() {
  byte sampled;
  atomic { sampled=disk }
  if
#ifdef NO_CHECK
  :: true ->
#else
  :: sampled==1 ->
#endif
    atomic {
      if
#ifdef NO_EPOCH
      :: live && gen==0 ->
#else
#ifdef NO_CAS
      :: live && epoch==1 ->
#else
      :: live && epoch==1 && gen==0 ->
#endif
#endif
         assert(epoch==1);
#ifdef MARK_DISK
         mark=disk;
#else
         mark=1;
#endif
         gen++; successes++;
         assert(sampled==1 && mark==1);
         assert(successes==1);
#ifdef EXACT_AT_WRITE
         assert(disk==mark);
#endif
      :: else -> skip
      fi
    }
  :: else -> skip
  fi
}
proctype Undo() {
  atomic {
    if
    :: mark -> mark=0;
#ifdef FORGET_GEN
      gen=0
#else
      gen++
#endif
    :: else -> skip
    fi
  }
}
proctype Edit() {
  if :: disk=2 :: disk=3 :: disk=0 fi;
  if :: disk=1 :: skip fi
}
proctype Reset() {
  atomic { epoch=2; mark=0; gen=0 }
  atomic { live=false; mark=0; gen=0 }
}
init { atomic { run Confirm(); run Confirm(); run Edit(); run Undo(); run Reset() } }
