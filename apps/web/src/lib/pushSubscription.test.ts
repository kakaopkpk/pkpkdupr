import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "@/lib/api";

vi.mock("@/lib/api", () => ({ apiFetch: vi.fn() }));

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36";

interface FakeSubscription {
  endpoint: string;
  options: { applicationServerKey: ArrayBuffer | null };
  toJSON: () => { endpoint: string; keys: { p256dh: string; auth: string } };
  unsubscribe: ReturnType<typeof vi.fn>;
}

const createFakeSubscription = (
  endpoint: string,
  applicationServerKey: Uint8Array | null,
): FakeSubscription => ({
  endpoint,
  options: {
    applicationServerKey: applicationServerKey
      ? applicationServerKey.slice().buffer
      : null,
  },
  toJSON: () => ({ endpoint, keys: { p256dh: "p256dh-key", auth: "auth-key" } }),
  unsubscribe: vi.fn().mockResolvedValue(true),
});

/** 브라우저 전역(window·navigator·Notification)을 흉내 낸다 */
const stubBrowser = ({
  userAgent = ANDROID_UA,
  standalone = false,
  permission = "default" as NotificationPermission,
  supportsPush = true,
} = {}) => {
  const state: { subscription: FakeSubscription | null } = { subscription: null };
  const pushManager = {
    getSubscription: vi.fn(async () => state.subscription),
    subscribe: vi.fn(
      async ({ applicationServerKey }: { applicationServerKey: Uint8Array }) => {
        state.subscription = createFakeSubscription(
          "https://push.example.com/new",
          applicationServerKey,
        );
        return state.subscription;
      },
    ),
  };
  const registration = { pushManager };
  const windowStub: Record<string, unknown> = {
    matchMedia: () => ({ matches: standalone }),
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  };
  if (supportsPush) windowStub.PushManager = function PushManager() {};
  if (supportsPush) windowStub.Notification = {};
  const navigatorStub: Record<string, unknown> = {
    userAgent,
    platform: "Linux",
    maxTouchPoints: 5,
  };
  if (supportsPush) {
    navigatorStub.serviceWorker = {
      getRegistration: vi.fn(async () => registration),
      ready: Promise.resolve(registration),
    };
  }
  const notification = {
    permission,
    requestPermission: vi.fn(async () => notification.permission),
  };
  windowStub.navigator = navigatorStub;
  vi.stubGlobal("window", windowStub);
  vi.stubGlobal("navigator", navigatorStub);
  vi.stubGlobal("Notification", notification);
  return { state, pushManager, notification };
};

const okResponse = () => new Response(null, { status: 204 });

const loadModule = async () => {
  vi.resetModules();
  return await import("./pushSubscription");
};

beforeEach(() => {
  vi.mocked(apiFetch).mockReset();
  vi.mocked(apiFetch).mockResolvedValue(okResponse());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getPushAvailability", () => {
  it("iOS인데 홈 화면 앱이 아니면 ios-not-installed(Push 지원 여부보다 먼저)", async () => {
    stubBrowser({ userAgent: IPHONE_UA, supportsPush: false });
    const { getPushAvailability } = await loadModule();
    expect(getPushAvailability()).toBe("ios-not-installed");
  });

  it("홈 화면 iOS 앱은 지원하면 available", async () => {
    stubBrowser({ userAgent: IPHONE_UA, standalone: true });
    const { getPushAvailability } = await loadModule();
    expect(getPushAvailability()).toBe("available");
  });

  it("권한이 거부돼 있으면 denied, Push가 없으면 unsupported", async () => {
    stubBrowser({ permission: "denied" });
    expect((await loadModule()).getPushAvailability()).toBe("denied");

    stubBrowser({ supportsPush: false });
    expect((await loadModule()).getPushAvailability()).toBe("unsupported");
  });
});

describe("enablePushOnThisDevice", () => {
  const publicKey = "BAAB"; // 바이트 [4, 0, 1]

  it("구독을 만들어 PUT으로 등록한다", async () => {
    const { pushManager } = stubBrowser({ permission: "granted" });
    const { enablePushOnThisDevice } = await loadModule();

    await enablePushOnThisDevice(publicKey);

    expect(pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: new Uint8Array([4, 0, 1]),
    });
    const [path, init] = vi.mocked(apiFetch).mock.calls[0];
    expect(path).toBe("/api/me/push-subscriptions");
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({
      endpoint: "https://push.example.com/new",
      keys: { p256dh: "p256dh-key", auth: "auth-key" },
    });
  });

  it("서버 등록이 실패하면 구독을 되돌리고 오류를 던진다", async () => {
    const { state } = stubBrowser({ permission: "granted" });
    vi.mocked(apiFetch).mockResolvedValue(
      new Response(JSON.stringify({ error: "게스트는 할 수 없어요" }), {
        status: 403,
      }),
    );
    const { enablePushOnThisDevice } = await loadModule();

    await expect(enablePushOnThisDevice(publicKey)).rejects.toMatchObject({
      status: 403,
      message: "게스트는 할 수 없어요",
    });
    expect(state.subscription?.unsubscribe).toHaveBeenCalled();
  });

  it("다른 서버 키로 만든 구독이 있으면 해제하고 새로 만든다", async () => {
    const { state, pushManager } = stubBrowser({ permission: "granted" });
    const old = createFakeSubscription("https://push.example.com/old", new Uint8Array([9]));
    state.subscription = old;
    const { enablePushOnThisDevice } = await loadModule();

    await enablePushOnThisDevice(publicKey);

    expect(old.unsubscribe).toHaveBeenCalled();
    expect(pushManager.subscribe).toHaveBeenCalled();
  });
});

describe("disablePushOnThisDevice", () => {
  it("서버 삭제가 실패해도 기기 구독은 해제한다", async () => {
    const { state } = stubBrowser({ permission: "granted" });
    const subscription = createFakeSubscription("https://push.example.com/a", null);
    state.subscription = subscription;
    vi.mocked(apiFetch).mockRejectedValue(new TypeError("Failed to fetch"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { disablePushOnThisDevice } = await loadModule();

    await disablePushOnThisDevice();

    expect(subscription.unsubscribe).toHaveBeenCalled();
    const [path, init] = vi.mocked(apiFetch).mock.calls[0];
    expect(path).toBe("/api/me/push-subscriptions");
    expect(init?.method).toBe("DELETE");
    expect(JSON.parse(String(init?.body))).toEqual({
      endpoint: "https://push.example.com/a",
    });
  });
});

describe("resyncPushSubscription", () => {
  it("권한이 허용돼 있고 구독이 있을 때만 다시 등록한다", async () => {
    const { state } = stubBrowser({ permission: "granted" });
    state.subscription = createFakeSubscription("https://push.example.com/a", null);
    await (await loadModule()).resyncPushSubscription();
    expect(vi.mocked(apiFetch)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(apiFetch).mock.calls[0][1]?.method).toBe("PUT");

    vi.mocked(apiFetch).mockClear();
    stubBrowser({ permission: "granted" });
    await (await loadModule()).resyncPushSubscription();
    expect(vi.mocked(apiFetch)).not.toHaveBeenCalled();

    const denied = stubBrowser({ permission: "denied" });
    denied.state.subscription = createFakeSubscription("https://push.example.com/a", null);
    await (await loadModule()).resyncPushSubscription();
    expect(vi.mocked(apiFetch)).not.toHaveBeenCalled();
  });
});

describe("isOpenHomeMessage", () => {
  it("서비스 워커의 홈 열기 메시지만 맞다", async () => {
    stubBrowser();
    const { isOpenHomeMessage } = await loadModule();
    expect(isOpenHomeMessage({ type: "pkpkdupr:open-home" })).toBe(true);
    expect(isOpenHomeMessage({ type: "other" })).toBe(false);
    expect(isOpenHomeMessage(null)).toBe(false);
  });
});
