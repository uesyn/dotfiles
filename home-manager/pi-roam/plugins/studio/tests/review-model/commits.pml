/* Same path and bytes, different old sides. 0 is Latest; 1 and 2 are
   immutable commit scopes. A HEAD change may precede its first scan. */
byte head=1, bound=1, epoch=1;
bool reviewed[3];
init {
  byte display, request, ticket;
  reviewed[1]=true;
  if :: display=0 :: display=1 :: display=2 fi;
  ticket=epoch;
  if :: head=2 :: skip fi;
  if
  :: head!=bound -> bound=head; epoch++; reviewed[0]=false;
#ifdef CLEAR_COMMITS
    reviewed[1]=false;
#endif
  :: skip
  fi;
  assert(reviewed[1]);
  if :: request=0 :: request=1 :: request=2 fi;
#ifndef SHARE_TICKET
  if :: request!=display -> goto done :: else -> skip fi;
#endif
  if
  :: request==0 ->
#ifndef IGNORE_HEAD
    if :: head!=bound -> goto done :: else -> skip fi;
#endif
    if :: ticket!=epoch -> goto done :: else -> skip fi;
    assert(head==1)
  :: else -> skip
  fi;
  assert(request==display);
  reviewed[request]=true;
#ifdef SHARE_COMMIT
  if :: request==1 -> reviewed[2]=true :: else -> skip fi;
#endif
  assert(reviewed[2]==(request==2));
done: skip
}
