/* Two paths. The scanner may miss intermediate edits. Completion speaks
   only about one successful observation, never the wall-clock disk. */
byte version[2], approved[2];
bool complete, partial;
#define OK(i) (!version[i] || (approved[i]==version[i]))
bool settled, tick;
active proctype Environment() {
  do
  :: atomic { !settled ->
       if :: version[0]=0 :: version[0]=1 :: version[0]=2 :: version[1]=1
          :: approved[0]=version[0] :: approved[1]=version[1]
          :: version[0]=2; version[1]=1; approved[0]=2; approved[1]=1; settled=true
       fi }
  :: settled -> break
  od
}
active proctype Scanner() {
  do
  :: atomic {
       if :: partial=true :: partial=false fi;
#ifdef FILTERED
       complete=(!partial && version[0] && OK(0));
#else
       complete=(!partial && (version[0] || version[1]) && OK(0) && OK(1));
#endif
#ifdef PARTIAL_OK
       if :: partial -> complete=true :: else -> skip fi;
#endif
#ifdef NEVER_COMPLETE
       complete=false;
#endif
       assert(!complete || (!partial && OK(0) && OK(1)));
       if :: !partial -> tick=!tick :: else -> skip fi
     }
  od
}
/* Successful scans keep occurring and both versions finally stabilize
   at their approved contents. Incomplete attempts may still interrupt. */
ltl convergence { ((<> [] settled) && ([] <> tick) && ([] <> !tick)) -> ([] <> complete) }
