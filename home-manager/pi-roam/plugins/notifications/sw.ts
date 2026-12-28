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
// navigation target from a push. A confirmation is delivered only to a tab
// waiting for this random enrollment ID, not via a public HTTP callback.
export const worker = `
self.addEventListener('push', event => event.waitUntil((async () => {
 const data=event.data?.json();
 const pairing=data?.type==='pair';
 const texts=${JSON.stringify(pushTexts)};
 const t=/^ja(?:-|$)/i.test(self.navigator?.language) ? texts.ja : texts.en;
 await self.registration.showNotification(t.pushTitle, {
   body: pairing ? t.pushPair : data?.type==='test' ? t.pushTest : t.pushUpdate,
 });
 if(pairing){
   const tabs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
   for(const tab of tabs) if(new URL(tab.url).origin===self.location.origin) tab.postMessage(data);
 }
})()));
self.addEventListener('notificationclick',event=>{
 event.notification.close();event.waitUntil(self.clients.openWindow('/'));
});`;
