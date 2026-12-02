import type { ManagedMatchSession } from "@pkpkdupr/shared/match";
import type { Player } from "@pkpkdupr/shared/player";
import { kstDateKeyToDate } from "@pkpkdupr/shared/session";
import type { StoredPushSubscription } from "@pkpkdupr/db";
import request from "supertest";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { db } from "../db";
import { app } from "../index";
import { MatchRepository } from "../repositories/MatchRepository";
import {
  AuthService,
  type AuthenticatedSession,
} from "../services/AuthService";
import { getSessionReminderTtlSeconds } from "../services/SessionReminderCron";
import {
  createWebPushSender,
  encryptWebPushPayload,
  fromBase64Url,
  readVapidConfig,
  type VapidConfig,
} from "../services/WebPushClient";

const CRON_SECRET = "cron-secret-value";
const VAPID_SUBJECT = "https://club.example.com/pkpkdupr/";

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();

type Bytes = Uint8Array<ArrayBuffer>;

const toBase64Url = (bytes: Uint8Array) =>
  Buffer.from(bytes).toString("base64url");

const concatBytes = (...parts: Uint8Array[]): Bytes => {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
};

const createVapidConfig = async (): Promise<VapidConfig> => {
  const keyPair = (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const publicKey = new Uint8Array(
    await crypto.subtle.exportKey("raw", keyPair.publicKey),
  );
  const jwk = await crypto.subtle.exportKey("jwk", keyPair.privateKey);
  return {
    publicKey: toBase64Url(publicKey),
    privateKey: jwk.d!,
    subject: VAPID_SUBJECT,
  };
};

/** 브라우저(user agent) 쪽 구독 키. 받은 본문을 복호화해 확인하는 데 쓴다 */
interface UserAgentKeys {
  privateKey: CryptoKey;
  publicKey: Bytes;
  authSecret: Bytes;
  p256dh: string;
  auth: string;
}

const createUserAgentKeys = async (): Promise<UserAgentKeys> => {
  const keyPair = (await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  )) as CryptoKeyPair;
  const publicKey = new Uint8Array(
    await crypto.subtle.exportKey("raw", keyPair.publicKey),
  );
  const authSecret = crypto.getRandomValues(new Uint8Array(16));
  return {
    privateKey: keyPair.privateKey,
    publicKey,
    authSecret,
    p256dh: toBase64Url(publicKey),
    auth: toBase64Url(authSecret),
  };
};

const hkdf = async (
  salt: Bytes,
  ikm: Bytes,
  info: Bytes,
  length: number,
) => {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt, info },
      key,
      length * 8,
    ),
  );
};

/** RFC 8291 수신 쪽 복호화(브라우저가 하는 일) */
const decryptWebPushBody = async (
  body: Bytes,
  userAgent: UserAgentKeys,
): Promise<string> => {
  const salt = body.slice(0, 16);
  const recordSize = new DataView(body.buffer, body.byteOffset).getUint32(16);
  expect(recordSize).toBe(4096);
  const keyIdLength = body[20];
  const senderPublicKey = body.slice(21, 21 + keyIdLength);
  const ciphertext = body.slice(21 + keyIdLength);

  const senderKey = await crypto.subtle.importKey(
    "raw",
    senderPublicKey,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: senderKey },
      userAgent.privateKey,
      256,
    ),
  );
  const ikm = await hkdf(
    userAgent.authSecret,
    sharedSecret,
    concatBytes(
      textEncoder.encode("WebPush: info\0"),
      userAgent.publicKey,
      senderPublicKey,
    ),
    32,
  );
  const cek = await hkdf(salt, ikm, textEncoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, textEncoder.encode("Content-Encoding: nonce\0"), 12);
  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const plaintext = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, aesKey, ciphertext),
  );
  // 마지막 레코드 구분 바이트 0x02
  expect(plaintext[plaintext.length - 1]).toBe(0x02);
  return textDecoder.decode(plaintext.slice(0, -1));
};

const verifyVapidJwt = async (
  authorization: string,
  config: VapidConfig,
): Promise<Record<string, unknown>> => {
  const match = /^vapid t=([^,]+), k=(.+)$/.exec(authorization);
  expect(match).not.toBeNull();
  const [, jwt, key] = match!;
  expect(key).toBe(config.publicKey);
  const [header, payload, signature] = jwt.split(".");
  expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({
    typ: "JWT",
    alg: "ES256",
  });
  const publicKey = await crypto.subtle.importKey(
    "raw",
    fromBase64Url(config.publicKey)!,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const verified = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    publicKey,
    fromBase64Url(signature)!,
    textEncoder.encode(`${header}.${payload}`),
  );
  expect(verified).toBe(true);
  return JSON.parse(Buffer.from(payload, "base64url").toString());
};

interface RecordedPush {
  url: string;
  headers: Record<string, string>;
  body: Bytes;
}

/** push 서비스 대신 쓰는 fetch. endpoint별 응답 코드를 정하고 요청을 기록한다 */
const createFakePushFetch = (statusFor: (url: string) => number = () => 201) => {
  const calls: RecordedPush[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    calls.push({
      url,
      headers,
      body: new Uint8Array(init?.body as Uint8Array),
    });
    const status = statusFor(url);
    return new Response(status === 201 ? null : "gone", { status });
  });
  return { calls, fetchMock };
};

let vapid: VapidConfig;
let userAgent: UserAgentKeys;

beforeAll(async () => {
  vapid = await createVapidConfig();
  userAgent = await createUserAgentKeys();
});

describe("readVapidConfig", () => {
  it("셋 다 있고 형식이 맞을 때만 설정을 돌려준다", () => {
    expect(
      readVapidConfig({
        VAPID_PUBLIC_KEY: vapid.publicKey,
        VAPID_PRIVATE_KEY: vapid.privateKey,
        VAPID_SUBJECT: "mailto:club@example.com",
      }),
    ).toEqual({ ...vapid, subject: "mailto:club@example.com" });
    expect(
      readVapidConfig({ VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey }),
    ).toBeNull();
    expect(
      readVapidConfig({
        VAPID_PUBLIC_KEY: vapid.publicKey,
        VAPID_PRIVATE_KEY: vapid.privateKey,
        VAPID_SUBJECT: "club@example.com",
      }),
    ).toBeNull();
    expect(
      readVapidConfig({
        VAPID_PUBLIC_KEY: "not-a-key",
        VAPID_PRIVATE_KEY: vapid.privateKey,
        VAPID_SUBJECT: VAPID_SUBJECT,
      }),
    ).toBeNull();
  });

  it("표준 base64·패딩으로 넣은 키도 패딩 없는 base64url로 맞춘다", () => {
    const toStandardBase64 = (value: string) =>
      Buffer.from(fromBase64Url(value)!).toString("base64");

    expect(
      readVapidConfig({
        VAPID_PUBLIC_KEY: toStandardBase64(vapid.publicKey),
        VAPID_PRIVATE_KEY: toStandardBase64(vapid.privateKey),
        VAPID_SUBJECT: VAPID_SUBJECT,
      }),
    ).toEqual({ ...vapid, subject: VAPID_SUBJECT });
  });
});

describe("WebPushClient", () => {
  it("본문을 aes128gcm으로 암호화해 구독 키로만 풀린다", async () => {
    const body = await encryptWebPushPayload(
      userAgent,
      textEncoder.encode('{"title":"내일 정기운동이 있어요","tag":"t"}'),
    );

    expect(await decryptWebPushBody(body, userAgent)).toBe(
      '{"title":"내일 정기운동이 있어요","tag":"t"}',
    );
  });

  it("VAPID JWT(aud=endpoint origin)·TTL·암호화 헤더로 보낸다", async () => {
    const fake = createFakePushFetch();
    const sender = createWebPushSender(vapid, { fetchImpl: fake.fetchMock });

    const result = await sender.send(
      { endpoint: "https://push.example.com/send/abc", ...userAgent },
      "hello",
      { ttlSeconds: 3600.7 },
    );

    expect(result).toEqual({ ok: true });
    const [call] = fake.calls;
    expect(call.url).toBe("https://push.example.com/send/abc");
    expect(call.headers["content-encoding"]).toBe("aes128gcm");
    expect(call.headers.ttl).toBe("3600");
    const claims = await verifyVapidJwt(call.headers.authorization, vapid);
    expect(claims.aud).toBe("https://push.example.com");
    expect(claims.sub).toBe(VAPID_SUBJECT);
    expect(typeof claims.exp).toBe("number");
    expect(await decryptWebPushBody(call.body, userAgent)).toBe("hello");
  });

  it("404·410은 만료, 그 밖의 실패는 만료가 아니다", async () => {
    const statuses: Record<string, number> = {
      "https://push.example.com/gone": 410,
      "https://push.example.com/missing": 404,
      "https://push.example.com/busy": 429,
    };
    const fake = createFakePushFetch((url) => statuses[url]);
    const sender = createWebPushSender(vapid, { fetchImpl: fake.fetchMock });
    const send = (endpoint: string) =>
      sender.send({ endpoint, ...userAgent }, "x", { ttlSeconds: 60 });

    expect(await send("https://push.example.com/gone")).toMatchObject({
      ok: false,
      status: 410,
      expired: true,
    });
    expect(await send("https://push.example.com/missing")).toMatchObject({
      ok: false,
      status: 404,
      expired: true,
    });
    expect(await send("https://push.example.com/busy")).toMatchObject({
      ok: false,
      status: 429,
      expired: false,
    });
  });
});

describe("getSessionReminderTtlSeconds", () => {
  it("하루 전 알림은 보낸 날 자정(KST), 당일 알림은 세션 시작(18:00 KST)까지다", () => {
    const now = new Date("2026-11-15T10:00:00+09:00");
    expect(getSessionReminderTtlSeconds("day_before", now)).toBe(14 * 3600);
    expect(getSessionReminderTtlSeconds("same_day", now)).toBe(8 * 3600);
    expect(
      getSessionReminderTtlSeconds("same_day", new Date("2026-11-15T19:00:00+09:00")),
    ).toBe(0);
  });
});

const makePlayer = (id: string, overrides: Partial<Player> = {}): Player => ({
  isGuest: false,
  id,
  username: id.toLowerCase(),
  gender: "M",
  status: "active",
  duprRating: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  ...overrides,
});

const alice = makePlayer("Palice01");
const bob = makePlayer("Pbob0001");
const carol = makePlayer("Pcarol01");
const dave = makePlayer("Pdave001");
const guest = makePlayer("Pguest01", { isGuest: true, gender: null });

const memberSession = (player: Player): AuthenticatedSession => ({
  payload: { playerId: player.id, isAdmin: false },
  player,
  isFirstLogin: false,
});

const makeSession = (
  dateKey: string,
  kind: ManagedMatchSession["kind"],
  participantIds: string[] = [],
): ManagedMatchSession => ({
  id: `S${dateKey.slice(2).replace(/-/g, "")}${kind[0]}`,
  name: kind === "regular" ? "월요 정기운동" : "번개",
  date: kstDateKeyToDate(dateKey, kind === "regular" ? 18 : 0),
  location: "야탑초등학교",
  participantIds,
  matchCount: 0,
  kind,
  autoCreated: kind === "regular",
  startTime: kind === "regular" ? "18:00" : null,
  endTime: kind === "regular" ? "21:00" : null,
  completedAt: null,
  createdAt: new Date("2026-11-01T00:00:00Z"),
  updatedAt: new Date("2026-11-01T00:00:00Z"),
});

const endpointOf = (player: Player, device = 1) =>
  `https://push.example.com/${player.id}/${device}`;

/** DB 대신 쓰는 메모리 저장소(구독·발송 기록·세션) */
const createFakeStore = () => {
  const sessionsByDateKey = new Map<string, ManagedMatchSession[]>();
  const subscriptions = new Map<string, StoredPushSubscription>();
  const logs = new Set<string>();

  const subscribe = (player: Player, device = 1) => {
    const endpoint = endpointOf(player, device);
    subscriptions.set(endpoint, {
      endpoint,
      playerId: player.id,
      p256dh: userAgent.p256dh,
      auth: userAgent.auth,
    });
  };

  vi.spyOn(MatchRepository.prototype, "findSessionsByDateKey").mockImplementation(
    async (dateKey) => sessionsByDateKey.get(dateKey) ?? [],
  );
  const findOrCreate = vi.spyOn(
    MatchRepository.prototype,
    "findOrCreateRegularSession",
  );
  const findByPlayerIds = vi
    .spyOn(db.pushSubscriptions, "findByPlayerIds")
    .mockImplementation(async (playerIds) =>
      [...subscriptions.values()].filter((subscription) =>
        playerIds.includes(subscription.playerId),
      ),
    );
  const deleteByEndpoint = vi
    .spyOn(db.pushSubscriptions, "deleteByEndpoint")
    .mockImplementation(async (endpoint) => {
      subscriptions.delete(endpoint);
    });
  const claim = vi
    .spyOn(db.sessionReminderLogs, "claim")
    .mockImplementation(async (sessionId, kind, playerIds) => {
      const claimed: string[] = [];
      for (const playerId of new Set(playerIds)) {
        const key = `${sessionId}:${playerId}:${kind}`;
        if (!logs.has(key)) {
          logs.add(key);
          claimed.push(playerId);
        }
      }
      return claimed;
    });

  return {
    sessionsByDateKey,
    subscriptions,
    logs,
    subscribe,
    findOrCreate,
    findByPlayerIds,
    deleteByEndpoint,
    claim,
  };
};

describe("POST /api/cron/session-reminders", () => {
  let store: ReturnType<typeof createFakeStore>;
  let fake: ReturnType<typeof createFakePushFetch>;
  let pushStatusFor: (url: string) => number;

  const runCron = (secret: string | null = CRON_SECRET) => {
    const call = request(app).post("/api/cron/session-reminders");
    return secret === null ? call : call.set("x-cron-secret", secret);
  };

  const pushedEndpoints = () => fake.calls.map((call) => call.url).sort();

  const setNow = (iso: string) => vi.setSystemTime(new Date(iso));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 일요일 10:00 KST. 내일(월)이 정기 세션 날이다
    setNow("2026-11-15T10:00:00+09:00");
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
    vi.stubEnv("VAPID_PUBLIC_KEY", vapid.publicKey);
    vi.stubEnv("VAPID_PRIVATE_KEY", vapid.privateKey);
    vi.stubEnv("VAPID_SUBJECT", vapid.subject);
    vi.spyOn(AuthService.prototype, "getPublicPlayers").mockResolvedValue([
      alice,
      bob,
      carol,
      dave,
      guest,
    ]);
    vi.spyOn(MatchRepository.prototype, "cleanupExpired").mockResolvedValue();
    pushStatusFor = () => 201;
    fake = createFakePushFetch((url) => pushStatusFor(url));
    vi.stubGlobal("fetch", fake.fetchMock);
    store = createFakeStore();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("설정·인증", () => {
    it("헤더가 없거나 틀리면 401, CRON_SECRET이 없으면 503이고 보내지 않는다", async () => {
      store.subscribe(alice);
      store.sessionsByDateKey.set("2026-11-16", [makeSession("2026-11-16", "regular")]);

      for (const secret of [null, "wrong-secret"]) {
        expect((await runCron(secret)).status).toBe(401);
      }
      vi.stubEnv("CRON_SECRET", "");
      expect((await runCron()).status).toBe(503);

      expect(fake.fetchMock).not.toHaveBeenCalled();
      expect(store.claim).not.toHaveBeenCalled();
    });

    it("VAPID 설정이 하나라도 없으면 503이고 보내지 않는다", async () => {
      store.subscribe(alice);
      store.sessionsByDateKey.set("2026-11-16", [makeSession("2026-11-16", "regular")]);
      vi.stubEnv("VAPID_SUBJECT", "");

      const response = await runCron();

      expect(response.status).toBe(503);
      expect(fake.fetchMock).not.toHaveBeenCalled();
      expect(store.claim).not.toHaveBeenCalled();
    });
  });

  it("내일 정기 세션에 참여하지 않은 구독 정회원 기기 전부에 하루 전 알림을 보낸다", async () => {
    // alice는 기기 두 대, bob은 이미 참여, carol은 구독 없음, 게스트도 구독이 있지만 빠진다
    store.subscribe(alice, 1);
    store.subscribe(alice, 2);
    store.subscribe(bob);
    store.subscribe(dave);
    store.subscribe(guest);
    const session = makeSession("2026-11-16", "regular", [bob.id]);
    store.sessionsByDateKey.set("2026-11-16", [session]);

    const response = await runCron();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      dayBefore: {
        kind: "day_before",
        dateKey: "2026-11-16",
        sessionId: session.id,
        skipped: null,
        notifiedPlayers: 2,
        sent: 3,
        failed: 0,
        removedSubscriptions: 0,
      },
      sameDay: {
        kind: "same_day",
        dateKey: "2026-11-15",
        sessionId: null,
        skipped: "no_session",
        notifiedPlayers: 0,
        sent: 0,
        failed: 0,
        removedSubscriptions: 0,
      },
    });
    expect(pushedEndpoints()).toEqual(
      [endpointOf(alice, 1), endpointOf(alice, 2), endpointOf(dave)].sort(),
    );
    expect(store.claim).toHaveBeenCalledWith(
      session.id,
      "day_before",
      expect.arrayContaining([alice.id, dave.id]),
      expect.any(Date),
    );
    const [call] = fake.calls;
    // 보낸 날 자정(KST)까지 14시간
    expect(call.headers.ttl).toBe(String(14 * 3600));
    expect(JSON.parse(await decryptWebPushBody(call.body, userAgent))).toEqual({
      title: "내일 정기운동이 있어요",
      tag: `session-reminder:${session.id}:day_before`,
    });
    // 정기 세션을 만들지 않는다
    expect(store.findOrCreate).not.toHaveBeenCalled();
  });

  it("같은 날 다시 돌아도 이미 받은 회원에게는 다시 보내지 않는다", async () => {
    store.subscribe(alice);
    store.sessionsByDateKey.set("2026-11-16", [makeSession("2026-11-16", "regular")]);

    await runCron();
    // 두 번째 실행 전 새로 구독한 회원만 받는다
    store.subscribe(dave);
    const second = await runCron();

    expect(second.body.dayBefore).toMatchObject({ notifiedPlayers: 1, sent: 1 });
    expect(pushedEndpoints()).toEqual([endpointOf(alice), endpointOf(dave)].sort());
  });

  it("동시에 두 번 돌아도 회원마다 한 번만 보낸다", async () => {
    store.subscribe(alice);
    store.subscribe(dave);
    store.sessionsByDateKey.set("2026-11-16", [makeSession("2026-11-16", "regular")]);

    const [first, second] = await Promise.all([runCron(), runCron()]);

    expect(first.body.dayBefore.notifiedPlayers + second.body.dayBefore.notifiedPlayers).toBe(2);
    expect(pushedEndpoints()).toEqual([endpointOf(alice), endpointOf(dave)].sort());
  });

  it("당일 알림은 지금 참여자로 판정해 하루 전 알림 뒤 참여한 회원은 받지 않는다", async () => {
    // 월요일 10:00 KST. 오늘 정기 세션에 alice가 참여했다
    setNow("2026-11-16T10:00:00+09:00");
    store.subscribe(alice);
    store.subscribe(dave);
    const session = makeSession("2026-11-16", "regular", [alice.id]);
    store.sessionsByDateKey.set("2026-11-16", [session]);

    const response = await runCron();

    expect(response.body.dayBefore).toMatchObject({
      dateKey: "2026-11-17",
      skipped: "no_session",
      notifiedPlayers: 0,
    });
    expect(response.body.sameDay).toMatchObject({
      dateKey: "2026-11-16",
      sessionId: session.id,
      skipped: null,
      notifiedPlayers: 1,
      sent: 1,
    });
    expect(pushedEndpoints()).toEqual([endpointOf(dave)]);
    const [call] = fake.calls;
    // 세션 시작(18:00 KST)까지 8시간
    expect(call.headers.ttl).toBe(String(8 * 3600));
    expect(JSON.parse(await decryptWebPushBody(call.body, userAgent))).toEqual({
      title: "오늘 정기운동이 있어요",
      tag: `session-reminder:${session.id}:same_day`,
    });
  });

  it("하루 전 알림이 실패해도 당일 알림은 보내고 500으로 답한다", async () => {
    setNow("2026-11-16T10:00:00+09:00");
    store.subscribe(dave);
    const today = makeSession("2026-11-16", "regular");
    store.sessionsByDateKey.set("2026-11-16", [today]);
    store.sessionsByDateKey.set("2026-11-17", [makeSession("2026-11-17", "regular")]);
    const claimOnce = store.claim.getMockImplementation()!;
    store.claim.mockImplementation(async (sessionId, kind, playerIds, now) => {
      if (kind === "day_before") throw new Error("claim failed");
      return await claimOnce(sessionId, kind, playerIds, now);
    });
    vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await runCron();

    expect(response.status).toBe(500);
    expect(store.claim).toHaveBeenCalledWith(
      today.id,
      "same_day",
      [dave.id],
      expect.any(Date),
    );
    expect(pushedEndpoints()).toEqual([endpointOf(dave)]);
  });

  it("당일 알림은 세션 시작(18:00 KST) 뒤에는 보내지 않는다", async () => {
    setNow("2026-11-16T18:00:00+09:00");
    store.subscribe(dave);
    const session = makeSession("2026-11-16", "regular");
    store.sessionsByDateKey.set("2026-11-16", [session]);

    const response = await runCron();

    expect(response.body.sameDay).toMatchObject({
      sessionId: session.id,
      skipped: "session_started",
      notifiedPlayers: 0,
    });
    expect(fake.fetchMock).not.toHaveBeenCalled();
    expect(store.claim).not.toHaveBeenCalled();
  });

  it("회원·대회 세션만 있는 날은 보내지 않는다", async () => {
    store.subscribe(dave);
    store.sessionsByDateKey.set("2026-11-16", [
      makeSession("2026-11-16", "custom"),
      makeSession("2026-11-16", "tournament"),
    ]);

    const response = await runCron();

    expect(response.body.dayBefore).toMatchObject({
      sessionId: null,
      skipped: "no_session",
    });
    expect(fake.fetchMock).not.toHaveBeenCalled();
    expect(store.findOrCreate).not.toHaveBeenCalled();
  });

  it("비활성 회원은 받지 않는다", async () => {
    const inactive = makePlayer("Pinact01", { status: "inactive" });
    vi.mocked(AuthService.prototype.getPublicPlayers).mockResolvedValue([
      dave,
      inactive,
    ]);
    store.subscribe(dave);
    store.subscribe(inactive);
    store.sessionsByDateKey.set("2026-11-16", [makeSession("2026-11-16", "regular")]);

    await runCron();

    expect(pushedEndpoints()).toEqual([endpointOf(dave)]);
  });

  it("410·404로 답한 구독은 지우고, 그 밖의 실패는 세기만 하고 다른 전송은 계속한다", async () => {
    store.subscribe(alice, 1);
    store.subscribe(alice, 2);
    store.subscribe(carol);
    store.subscribe(dave);
    store.sessionsByDateKey.set("2026-11-16", [makeSession("2026-11-16", "regular")]);
    pushStatusFor = (url) =>
      url === endpointOf(alice, 1)
        ? 410
        : url === endpointOf(carol)
          ? 404
          : url === endpointOf(dave)
            ? 500
            : 201;
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await runCron();

    expect(response.body.dayBefore).toMatchObject({
      notifiedPlayers: 3,
      sent: 1,
      failed: 3,
      removedSubscriptions: 2,
    });
    expect([...store.subscriptions.keys()].sort()).toEqual(
      [endpointOf(alice, 2), endpointOf(dave)].sort(),
    );
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining("status=500"),
      expect.anything(),
    );
  });
});

describe("푸시 구독 API", () => {
  const subscriptionBody = {
    endpoint: "https://push.example.com/device-1",
    keys: { p256dh: "p256dh-key", auth: "auth-key" },
  };

  beforeEach(() => {
    vi.spyOn(
      AuthService.prototype,
      "authenticateAccessToken",
    ).mockResolvedValue(memberSession(alice));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe("GET /api/push/public-key", () => {
    it("VAPID 설정이 있으면 공개키, 없으면 null", async () => {
      vi.stubEnv("VAPID_PUBLIC_KEY", vapid.publicKey);
      vi.stubEnv("VAPID_PRIVATE_KEY", vapid.privateKey);
      vi.stubEnv("VAPID_SUBJECT", vapid.subject);

      const configured = await request(app)
        .get("/api/push/public-key")
        .set("Authorization", "Bearer token");
      expect(configured.status).toBe(200);
      expect(configured.body).toEqual({ publicKey: vapid.publicKey });

      vi.stubEnv("VAPID_PRIVATE_KEY", "");
      const missing = await request(app)
        .get("/api/push/public-key")
        .set("Authorization", "Bearer token");
      expect(missing.body).toEqual({ publicKey: null });
    });

    it("게스트도 받는다", async () => {
      vi.mocked(AuthService.prototype.authenticateAccessToken).mockResolvedValue(
        memberSession(guest),
      );

      const response = await request(app)
        .get("/api/push/public-key")
        .set("Authorization", "Bearer token");

      expect(response.status).toBe(200);
    });
  });

  describe("PUT /api/me/push-subscriptions", () => {
    it("요청자에게 endpoint 기준으로 저장하고 204", async () => {
      const upsert = vi
        .spyOn(db.pushSubscriptions, "upsert")
        .mockResolvedValue();

      const response = await request(app)
        .put("/api/me/push-subscriptions")
        .set("Authorization", "Bearer token")
        .send(subscriptionBody);

      expect(response.status).toBe(204);
      expect(upsert).toHaveBeenCalledWith(
        {
          endpoint: subscriptionBody.endpoint,
          playerId: alice.id,
          p256dh: "p256dh-key",
          auth: "auth-key",
        },
        expect.any(Date),
      );
    });

    it.each([
      ["https가 아닌 endpoint", { ...subscriptionBody, endpoint: "http://push.example.com/x" }],
      ["URL이 아닌 endpoint", { ...subscriptionBody, endpoint: "device-1" }],
      ["빈 p256dh", { ...subscriptionBody, keys: { p256dh: "", auth: "auth-key" } }],
      ["빈 auth", { ...subscriptionBody, keys: { p256dh: "p256dh-key", auth: "" } }],
      ["키 없음", { endpoint: subscriptionBody.endpoint }],
    ])("%s이면 400", async (_label, body) => {
      const upsert = vi.spyOn(db.pushSubscriptions, "upsert").mockResolvedValue();

      const response = await request(app)
        .put("/api/me/push-subscriptions")
        .set("Authorization", "Bearer token")
        .send(body);

      expect(response.status).toBe(400);
      expect(upsert).not.toHaveBeenCalled();
    });

    it("게스트는 403", async () => {
      vi.mocked(AuthService.prototype.authenticateAccessToken).mockResolvedValue(
        memberSession(guest),
      );
      const upsert = vi.spyOn(db.pushSubscriptions, "upsert").mockResolvedValue();

      const response = await request(app)
        .put("/api/me/push-subscriptions")
        .set("Authorization", "Bearer token")
        .send(subscriptionBody);

      expect(response.status).toBe(403);
      expect(response.body.code).toBe("FORBIDDEN");
      expect(upsert).not.toHaveBeenCalled();
    });
  });

  describe("DELETE /api/me/push-subscriptions", () => {
    it("요청자의 그 endpoint만 지우고 204(없어도 204)", async () => {
      const deleteForPlayer = vi
        .spyOn(db.pushSubscriptions, "deleteForPlayer")
        .mockResolvedValue();

      const response = await request(app)
        .delete("/api/me/push-subscriptions")
        .set("Authorization", "Bearer token")
        .send({ endpoint: subscriptionBody.endpoint });

      expect(response.status).toBe(204);
      expect(deleteForPlayer).toHaveBeenCalledWith(alice.id, subscriptionBody.endpoint);
    });

    it("게스트도 지운다", async () => {
      vi.mocked(AuthService.prototype.authenticateAccessToken).mockResolvedValue(
        memberSession(guest),
      );
      vi.spyOn(db.pushSubscriptions, "deleteForPlayer").mockResolvedValue();

      const response = await request(app)
        .delete("/api/me/push-subscriptions")
        .set("Authorization", "Bearer token")
        .send({ endpoint: subscriptionBody.endpoint });

      expect(response.status).toBe(204);
    });

    it("endpoint가 없으면 400", async () => {
      const response = await request(app)
        .delete("/api/me/push-subscriptions")
        .set("Authorization", "Bearer token")
        .send({});

      expect(response.status).toBe(400);
    });
  });
});
