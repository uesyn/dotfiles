// This worker has its own scope. Never intercept page requests or accept a
// navigation target from a push. A confirmation is delivered only to a tab
// waiting for this random enrollment ID, not via a public HTTP callback.
export const worker = `
self.addEventListener('push', event => event.waitUntil((async () => {
 const data=event.data?.json();
 const pairing=data?.type==='pair';
 await self.registration.showNotification('Pi Roam', {
   body: pairing ? 'Confirming notifications on this device.' : data?.type==='test' ? 'Test notification' : 'An update is available.',
 });
 if(pairing){
   const tabs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
   for(const tab of tabs) if(new URL(tab.url).origin===self.location.origin) tab.postMessage(data);
 }
})()));
self.addEventListener('notificationclick',event=>{
 event.notification.close();event.waitUntil(self.clients.openWindow('/'));
});`;
