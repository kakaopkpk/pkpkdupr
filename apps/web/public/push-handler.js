// 정기 세션 알림(Web Push) 서비스 워커 핸들러.
// vite.config.ts의 workbox.importScripts로 generateSW가 만든 서비스 워커에 들어간다.
//
// push payload는 JSON { title, tag }다(packages/shared/src/push.ts의 PushNotificationPayload). 본문은 없다.
// 같은 tag 알림은 기기에서 겹치지 않고 바뀐다. Safari는 받은 push마다 알림을 보여야 하므로 payload가 깨져도 알림을 띄운다.
//
// 알림을 누르면 앱 홈이 열린다. 열린 앱 창이 있으면 그 창을 앞으로 가져와 홈 탭을 보이고(메시지 pkpkdupr:open-home),
// 없으면 앱 시작 주소(서비스 워커 scope)를 새로 연다.

const PUSH_FALLBACK_TITLE = "pkpkdupr";
const OPEN_HOME_MESSAGE_TYPE = "pkpkdupr:open-home";

const readPushPayload = (event) => {
  try {
    const payload = event.data ? event.data.json() : null;
    return payload && typeof payload === "object" ? payload : {};
  } catch {
    return {};
  }
};

self.addEventListener("push", (event) => {
  const payload = readPushPayload(event);
  const title =
    typeof payload.title === "string" && payload.title
      ? payload.title
      : PUSH_FALLBACK_TITLE;
  const options = {
    icon: new URL("pwa-192x192-v3.png", self.registration.scope).href,
  };
  if (typeof payload.tag === "string" && payload.tag) {
    options.tag = payload.tag;
  }
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const homeUrl = self.registration.scope;
  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const appClient = windowClients.find((client) =>
        client.url.startsWith(homeUrl),
      );
      if (appClient) {
        await appClient.focus();
        appClient.postMessage({ type: OPEN_HOME_MESSAGE_TYPE });
        return;
      }
      await self.clients.openWindow(homeUrl);
    })(),
  );
});
