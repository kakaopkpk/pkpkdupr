import type {
  PushPublicKeyResponse,
  PushSubscriptionDeleteRequest,
  PushSubscriptionRequest,
} from "@pkpkdupr/shared/push";
import { apiFetch } from "@/lib/api";
import { isNetworkError } from "@/lib/errors";
import { isIosLike, isStandaloneDisplay } from "@/lib/pwaDisplay";
import { requestJson, RequestError } from "@/lib/rankings";

/**
 * 정기 세션 알림(Web Push) 이 기기 구독. 알림 설정은 기기별이고, 스위치 상태는 이 기기에 구독이 있는지다.
 * 서비스 워커의 push·notificationclick 핸들러는 public/push-handler.js다.
 */

/**
 * 이 기기에서 알림을 켤 수 있는지.
 * - ios-not-installed: iOS·iPadOS인데 홈 화면 앱이 아님(Safari 탭에는 PushManager가 없다)
 * - denied: 알림 권한이 거부됨
 * - unsupported: 그 밖에 Push를 지원하지 않는 브라우저
 */
export type PushAvailability =
  | "available"
  | "ios-not-installed"
  | "denied"
  | "unsupported";

const isPushSupported = () =>
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

export const getPushAvailability = (): PushAvailability => {
  if (typeof window === "undefined") return "unsupported";
  if (isIosLike() && !isStandaloneDisplay()) return "ios-not-installed";
  if (!isPushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  return "available";
};

/** 켤 수 없는 상태에서 스위치 아래에 적는 이유 */
export const PUSH_UNAVAILABLE_MESSAGE: Record<
  Exclude<PushAvailability, "available">,
  string
> = {
  "ios-not-installed": "홈 화면에 추가한 앱에서 켤 수 있어요",
  denied: "기기 설정에서 알림을 허용해 주세요",
  unsupported: "이 브라우저는 알림을 지원하지 않아요",
};

/** 알림을 누르면 서비스 워커가 열린 앱 창에 보내는 메시지 type(public/push-handler.js와 같은 값) */
const OPEN_HOME_MESSAGE_TYPE = "pkpkdupr:open-home";

export const isOpenHomeMessage = (data: unknown): boolean =>
  typeof data === "object" &&
  data !== null &&
  (data as { type?: unknown }).type === OPEN_HOME_MESSAGE_TYPE;

let cachedPublicKey: string | null | undefined;

/** 구독에 쓸 서버 VAPID 공개키. null이면 서버 알림 기능이 꺼져 있다. 한 번 받으면 앱을 다시 열 때까지 다시 받지 않는다 */
export const fetchPushPublicKey = async (): Promise<string | null> => {
  if (cachedPublicKey !== undefined) return cachedPublicKey;
  const { publicKey } = await requestJson<PushPublicKeyResponse>(
    "/api/push/public-key",
    "알림 설정을 불러오지 못했어요.",
  );
  cachedPublicKey = publicKey;
  return publicKey;
};

/** 이미 받아 둔 공개키(없으면 undefined). 화면을 다시 열 때 깜빡이지 않게 처음 값으로 쓴다 */
export const getCachedPushPublicKey = () => cachedPublicKey;

const SERVICE_WORKER_READY_TIMEOUT_MS = 5000;

const getServiceWorkerRegistration =
  async (): Promise<ServiceWorkerRegistration | null> => {
    if (!isPushSupported()) return null;
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration) return registration;
    // 처음 여는 앱은 등록이 아직 끝나지 않았을 수 있다. 등록이 없으면 ready는 끝나지 않으므로 기다리는 시간을 둔다
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) =>
        window.setTimeout(() => resolve(null), SERVICE_WORKER_READY_TIMEOUT_MS),
      ),
    ]);
  };

/** 이 기기의 지금 구독. 지원하지 않거나 없으면 null */
export const getCurrentPushSubscription =
  async (): Promise<PushSubscription | null> => {
    const registration = await getServiceWorkerRegistration();
    return (await registration?.pushManager.getSubscription()) ?? null;
  };

const base64UrlToBytes = (value: string): Uint8Array<ArrayBuffer> => {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "="));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
};

const isSameKey = (key: ArrayBuffer | null | undefined, expected: Uint8Array) => {
  if (!key || key.byteLength !== expected.length) return false;
  const bytes = new Uint8Array(key);
  return bytes.every((byte, index) => byte === expected[index]);
};

/**
 * 이 기기 구독을 만든다(이미 같은 서버 키로 만든 구독이 있으면 그대로 쓴다).
 * 알림 권한이 허용된 뒤에 부른다
 */
const subscribeThisDevice = async (
  registration: ServiceWorkerRegistration,
  publicKey: string,
): Promise<PushSubscription> => {
  const applicationServerKey = base64UrlToBytes(publicKey);
  const existing = await registration.pushManager.getSubscription();
  if (existing) {
    if (isSameKey(existing.options.applicationServerKey, applicationServerKey)) {
      return existing;
    }
    // 서버 키가 바뀌었으면 옛 구독으로는 받을 수 없으므로 새로 만든다
    await existing.unsubscribe();
  }
  return await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey,
  });
};

const toSubscriptionRequest = (
  subscription: PushSubscription,
): PushSubscriptionRequest => {
  const json = subscription.toJSON();
  return {
    endpoint: subscription.endpoint,
    keys: {
      p256dh: json.keys?.p256dh ?? "",
      auth: json.keys?.auth ?? "",
    },
  };
};

const sendSubscriptionRequest = async (
  method: "PUT" | "DELETE",
  body: PushSubscriptionRequest | PushSubscriptionDeleteRequest,
  fallbackMessage: string,
) => {
  const res = await apiFetch("/api/me/push-subscriptions", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errorData = (await res.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new RequestError(errorData.error || fallbackMessage, res.status);
  }
};

const registerSubscription = (subscription: PushSubscription) =>
  sendSubscriptionRequest(
    "PUT",
    toSubscriptionRequest(subscription),
    "알림을 켜지 못했어요.",
  );

const deleteSubscription = (endpoint: string) =>
  sendSubscriptionRequest("DELETE", { endpoint }, "알림을 끄지 못했어요.");

export type PushPermissionResult = NotificationPermission | "no-prompt";

// 사용자가 권한 창을 읽는 시간을 넉넉히 두고, 창이 아예 뜨지 않은 경우만 걸러낸다
const PERMISSION_PROMPT_TIMEOUT_MS = 30000;

/**
 * 알림 권한을 묻는다. iOS는 사용자 동작(탭) 처리 안에서만 물을 수 있으므로
 * 클릭 핸들러에서 다른 await보다 먼저 부른다.
 * 권한 창이 뜨지 않아 결과가 오지 않으면 "no-prompt"로 끝내 화면이 처리 중으로 굳지 않게 한다
 */
export const requestNotificationPermission =
  (): Promise<PushPermissionResult> =>
    new Promise((resolve) => {
      const timer = window.setTimeout(
        () => resolve("no-prompt"),
        PERMISSION_PROMPT_TIMEOUT_MS,
      );
      const settle = (permission: NotificationPermission) => {
        window.clearTimeout(timer);
        resolve(permission);
      };
      try {
        // 오래된 Safari는 Promise 대신 콜백으로만 결과를 준다
        const result = Notification.requestPermission(settle);
        if (result) void result.then(settle, () => settle("default"));
      } catch {
        settle("default");
      }
    });

/** 권한이 허용되지 않았을 때 사용자에게 보이는 이유. 허용이면 null */
export const describePermissionFailure = (
  permission: PushPermissionResult,
): string | null => {
  if (permission === "granted") return null;
  if (permission === "denied") return PUSH_UNAVAILABLE_MESSAGE.denied;
  if (permission === "no-prompt") {
    return "알림 권한 창이 뜨지 않았어요. 앱을 완전히 종료한 뒤 다시 열어 보세요";
  }
  return "알림 권한을 허용해야 켤 수 있어요";
};

/** 켜기 실패 단계. 폰에서 어느 단계가 막혔는지 문구로 알 수 있게 한다 */
export class PushEnableError extends Error {
  constructor(
    readonly step: "service-worker" | "subscribe",
    cause: unknown,
  ) {
    const label = {
      "service-worker": "서비스 워커",
      subscribe: "구독 생성",
    }[step];
    const detail =
      cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause);
    super(`알림을 켜지 못했어요 (${label} · ${detail})`);
    this.name = "PushEnableError";
  }
}

/**
 * 권한을 받은 뒤 이 기기 구독을 만들어 서버에 등록한다. 등록이 실패하면 구독도 되돌려 스위치가 꺼진 채로 남게 한다
 */
export const enablePushOnThisDevice = async (publicKey: string) => {
  // 네트워크 오류는 감싸지 않고 그대로 던져 호출부가 다시 시도 안내를 띄우게 한다
  const wrap = (step: PushEnableError["step"], error: unknown) =>
    isNetworkError(error) ? error : new PushEnableError(step, error);

  let registration: ServiceWorkerRegistration | null;
  try {
    registration = await getServiceWorkerRegistration();
  } catch (error) {
    throw wrap("service-worker", error);
  }
  if (!registration) {
    throw new PushEnableError(
      "service-worker",
      new Error("서비스 워커가 준비되지 않았습니다"),
    );
  }
  let subscription: PushSubscription;
  try {
    subscription = await subscribeThisDevice(registration, publicKey);
  } catch (error) {
    throw wrap("subscribe", error);
  }
  try {
    await registerSubscription(subscription);
  } catch (error) {
    await subscription.unsubscribe().catch(() => false);
    // 서버 등록 실패는 서버가 준 문구(RequestError)를 그대로 보여 준다
    throw error;
  }
};

/** 이 기기 구독을 해제하고 서버에서도 지운다. 서버 삭제가 실패해도 기기 구독은 해제한다(다음 발송 때 410으로 정리된다) */
export const disablePushOnThisDevice = async () => {
  const subscription = await getCurrentPushSubscription();
  if (!subscription) return;
  const { endpoint } = subscription;
  await Promise.all([
    deleteSubscription(endpoint).catch((error: unknown) => {
      console.warn("[PUSH] 서버 구독 삭제 실패", error);
    }),
    subscription.unsubscribe().catch(() => false),
  ]);
};

/**
 * 앱을 열 때 이 기기 구독을 서버에 다시 등록한다(서버 쪽 행이 빠졌거나 다른 회원에게 묶인 경우를 맞춤).
 * 권한이 허용돼 있고 구독이 있을 때만 하고, 실패해도 알리지 않는다
 */
export const resyncPushSubscription = async () => {
  try {
    if (getPushAvailability() !== "available") return;
    if (Notification.permission !== "granted") return;
    const subscription = await getCurrentPushSubscription();
    if (!subscription) return;
    await registerSubscription(subscription);
  } catch (error) {
    console.warn("[PUSH] 구독 다시 등록 실패", error);
  }
};

const LOGOUT_UNSUBSCRIBE_TIMEOUT_MS = 3000;

/**
 * 로그아웃 직전(signOut 전) 이 기기 구독을 서버에서 지우고 해제한다.
 * 다음에 이 기기에서 로그인한 다른 회원에게 알림이 가지 않게 한다. 실패하거나 오래 걸려도 로그아웃은 막지 않는다
 */
export const releasePushSubscriptionOnLogout = async () => {
  try {
    await Promise.race([
      disablePushOnThisDevice(),
      new Promise<void>((resolve) =>
        window.setTimeout(resolve, LOGOUT_UNSUBSCRIBE_TIMEOUT_MS),
      ),
    ]);
  } catch (error) {
    console.warn("[PUSH] 로그아웃 때 구독 해제 실패", error);
  }
};
