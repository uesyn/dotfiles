// The standalone worker can run without a Pi page. Embed only these fixed
// strings and follow the browser language, never text from a push payload.
export const pushTexts = {
	en: {
		pushTitle: "Pi Roam",
		pushPair: "Confirming notifications on this device.",
		pushTest: "Test notification",
		pushUpdate: "An update is available.",
	},
	ja: {
		pushTitle: "Pi Roam",
		pushPair: "このデバイスで通知を受け取れるか確認しています。",
		pushTest: "テスト通知",
		pushUpdate: "新しいお知らせがあります。",
	},
};

// This worker has its own scope. Never intercept page requests or accept a
// URL from a push. A confirmation is delivered only to a tab
// waiting for this random enrollment ID, not via a public HTTP callback.
export const worker = `
self.addEventListener('push', event => event.waitUntil((async () => {
 const data=event.data?.json();
 const pairing=data?.type==='pair';
 const texts=${JSON.stringify(pushTexts)};
 const t=/^ja(?:-|$)/i.test(self.navigator?.language) ? texts.ja : texts.en;
 await self.registration.showNotification(t.pushTitle, {
   data: data?.type==='update' ? data.path : null,
   body: pairing ? t.pushPair : data?.type==='test' ? t.pushTest : t.pushUpdate,
 });
 if(pairing){
   const tabs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
   for(const tab of tabs) if(new URL(tab.url).origin===self.location.origin) tab.postMessage(data);
 }
})()));
async function openSession(path){
 const valid=Array.isArray(path) && path.length>=3 &&
   path.every(id=>typeof id==='string' && /^[a-zA-Z0-9_-]+$/.test(id));
 const home=new URL(self.registration.scope).pathname.startsWith('/pwa/') ? '/pwa/' : '/';
 const pathname=valid ? home+'w/'+path.join('/') : home;
 const target=valid ? pathname+'?app=pi.coding.app' : home;
 // The worker has a separate scope. Window clients are most recently focused first.
 const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
 const tabs=windows.filter(tab=>{
   const url=new URL(tab.url);
   return tab.frameType!=='nested' && url.origin===self.location.origin &&
     (url.pathname===home || url.pathname.startsWith(home+'w/'));
 });
 const current=tabs.find(tab=>new URL(tab.url).pathname===pathname);
 const tab=current ?? tabs[0];
 if(!tab) return self.clients.openWindow(target);
 await tab.focus();
 if(!current) await tab.navigate(target);
}
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 event.waitUntil(openSession(event.notification.data));
});`;
