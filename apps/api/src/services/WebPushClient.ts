/**
 * Web Push 발송 최소 클라이언트.
 * Node(로컬 dev·테스트)와 Deno(Edge Function) 모두에서 돌도록 fetch와 Web Crypto(`crypto.subtle`)만 쓴다.
 * - 본문 암호화: RFC 8291(Message Encryption for Web Push, aes128gcm, RFC 8188)
 * - 발신자 인증: RFC 8292(VAPID, ES256 JWT)
 */

const REQUEST_TIMEOUT_MS = 10_000;
/** VAPID JWT 유효 시간. 표준 상한은 24시간이고 push 서비스 시계 차이를 감안해 12시간으로 둔다 */
const VAPID_JWT_LIFETIME_SECONDS = 12 * 60 * 60;
/** 같은 audience의 JWT를 다시 쓰다 만료 직전이면 새로 만든다 */
const VAPID_JWT_REFRESH_MARGIN_SECONDS = 60;
/** aes128gcm 레코드 크기. 알림 payload는 한 레코드에 들어간다 */
const RECORD_SIZE = 4096;
/** 로그가 길어지지 않도록 오류 응답 본문은 이만큼만 남긴다 */
const MAX_ERROR_BODY_LENGTH = 300;
/** endpoint·키 문자열 길이 상한(요청 검증용) */
export const PUSH_ENDPOINT_MAX_LENGTH = 2048;
export const PUSH_KEY_MAX_LENGTH = 512;

const UNCOMPRESSED_P256_POINT_LENGTH = 65;
const P256_PRIVATE_KEY_LENGTH = 32;
const AUTH_SECRET_LENGTH = 16;
/** aes128gcm 헤더 필드 길이(RFC 8188 2.1) */
const SALT_LENGTH = 16;
const RECORD_SIZE_FIELD_LENGTH = 4;
const KEY_ID_LENGTH_FIELD_LENGTH = 1;
const AES_GCM_TAG_LENGTH = 16;

export interface VapidConfig {
  /** base64url, 비압축 P-256 공개키(65바이트) */
  publicKey: string;
  /** base64url, P-256 비밀키 d(32바이트) */
  privateKey: string;
  /** JWT sub. mailto: 또는 https: URL */
  subject: string;
}

export interface WebPushSubscription {
  endpoint: string;
  /** base64url, 브라우저 구독 공개키(65바이트) */
  p256dh: string;
  /** base64url, 브라우저 인증 비밀(16바이트) */
  auth: string;
}

export interface WebPushSendOptions {
  /** push 서비스가 기기에 전달을 시도하는 최대 시간(초) */
  ttlSeconds: number;
}

export type WebPushSendResult =
  | { ok: true }
  | {
      ok: false;
      /** push 서비스 응답 코드. 요청이 닿지 못했으면 null */
      status: number | null;
      /** 404·410: 구독이 만료·해제돼 지워야 한다 */
      expired: boolean;
      message: string;
    };

export interface WebPushSender {
  send(
    subscription: WebPushSubscription,
    payload: string,
    options: WebPushSendOptions,
  ): Promise<WebPushSendResult>;
}

type FetchLike = typeof fetch;

const textEncoder = new TextEncoder();

/** Web Crypto·fetch가 받는 ArrayBuffer 기반 바이트 */
type Bytes = Uint8Array<ArrayBuffer>;

const toBase64Url = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** base64url(또는 표준 base64) 문자열을 바이트로 바꾼다. 형식이 아니면 null */
export const fromBase64Url = (value: string): Bytes | null => {
  const normalized = value.trim().replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) {
    return null;
  }
  try {
    const binary = atob(
      normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), "="),
    );
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
};

const concatBytes = (...parts: Uint8Array[]): Bytes => {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
};

const isUncompressedP256Point = (bytes: Bytes | null): bytes is Bytes =>
  bytes !== null &&
  bytes.length === UNCOMPRESSED_P256_POINT_LENGTH &&
  bytes[0] === 0x04;

const isValidVapidSubject = (subject: string) =>
  /^mailto:.+/i.test(subject) || /^https:\/\/.+/i.test(subject);

/**
 * env에서 VAPID 설정을 읽는다. 셋 중 하나라도 없으면 알림 기능을 끈다(null).
 * 키·subject 형식이 틀렸으면 원인을 알리고 끈다.
 */
export const readVapidConfig = (
  env: Record<string, string | undefined> = process.env,
): VapidConfig | null => {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) {
    return null;
  }
  const publicKeyBytes = fromBase64Url(publicKey);
  const privateKeyBytes = fromBase64Url(privateKey);
  if (!isUncompressedP256Point(publicKeyBytes)) {
    console.error(
      "[PUSH] VAPID_PUBLIC_KEY가 base64url 비압축 P-256 공개키가 아니라 알림을 끕니다.",
    );
    return null;
  }
  if (privateKeyBytes?.length !== P256_PRIVATE_KEY_LENGTH) {
    console.error(
      "[PUSH] VAPID_PRIVATE_KEY가 base64url P-256 비밀키가 아니라 알림을 끕니다.",
    );
    return null;
  }
  if (!isValidVapidSubject(subject)) {
    console.error(
      "[PUSH] VAPID_SUBJECT가 mailto: 또는 https: URL이 아니라 알림을 끕니다.",
    );
    return null;
  }
  // 표준 base64·패딩으로 넣은 키도 JWK d·Authorization k=가 쓰는 패딩 없는 base64url로 맞춘다
  return {
    publicKey: toBase64Url(publicKeyBytes),
    privateKey: toBase64Url(privateKeyBytes),
    subject,
  };
};

const importVapidSigningKey = async (config: VapidConfig): Promise<CryptoKey> => {
  const publicKey = fromBase64Url(config.publicKey);
  if (!isUncompressedP256Point(publicKey)) {
    throw new Error("VAPID 공개키 형식이 아닙니다.");
  }
  return await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: toBase64Url(publicKey.slice(1, 33)),
      y: toBase64Url(publicKey.slice(33, 65)),
      d: config.privateKey,
      ext: false,
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
};

const encodeJsonBase64Url = (value: unknown) =>
  toBase64Url(textEncoder.encode(JSON.stringify(value)));

/** RFC 8292 VAPID JWT. aud는 endpoint origin이다. Web Crypto ECDSA 서명은 JWS가 쓰는 r||s 64바이트다 */
const createVapidJwt = async (
  signingKey: CryptoKey,
  audience: string,
  subject: string,
  expiresAt: number,
): Promise<string> => {
  const unsigned = `${encodeJsonBase64Url({ typ: "JWT", alg: "ES256" })}.${encodeJsonBase64Url({
    aud: audience,
    exp: expiresAt,
    sub: subject,
  })}`;
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signingKey,
    textEncoder.encode(unsigned),
  );
  return `${unsigned}.${toBase64Url(new Uint8Array(signature))}`;
};

const hkdf = async (
  salt: Bytes,
  inputKeyMaterial: Bytes,
  info: Bytes,
  length: number,
): Promise<Bytes> => {
  const key = await crypto.subtle.importKey("raw", inputKeyMaterial, "HKDF", false, [
    "deriveBits",
  ]);
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt, info },
      key,
      length * 8,
    ),
  );
};

/**
 * RFC 8291 aes128gcm으로 payload를 암호화한 요청 본문을 만든다.
 * 본문은 헤더(salt 16 · 레코드 크기 4 · keyid 길이 1 · 보낸 쪽 임시 공개키 65) 뒤에 암호문 한 레코드다.
 */
export const encryptWebPushPayload = async (
  subscription: Pick<WebPushSubscription, "p256dh" | "auth">,
  payload: Uint8Array,
): Promise<Bytes> => {
  const userAgentPublicKey = fromBase64Url(subscription.p256dh);
  const authSecret = fromBase64Url(subscription.auth);
  if (!isUncompressedP256Point(userAgentPublicKey)) {
    throw new Error("구독 p256dh 키 형식이 아닙니다.");
  }
  if (authSecret?.length !== AUTH_SECRET_LENGTH) {
    throw new Error("구독 auth 키 형식이 아닙니다.");
  }

  const localKeyPair = (await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  )) as CryptoKeyPair;
  const localPublicKey = new Uint8Array(
    await crypto.subtle.exportKey("raw", localKeyPair.publicKey),
  );
  const userAgentKey = await crypto.subtle.importKey(
    "raw",
    userAgentPublicKey,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: userAgentKey },
      localKeyPair.privateKey,
      256,
    ),
  );

  const keyInfo = concatBytes(
    textEncoder.encode("WebPush: info\0"),
    userAgentPublicKey,
    localPublicKey,
  );
  const inputKeyMaterial = await hkdf(authSecret, sharedSecret, keyInfo, 32);
  const salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH));
  const contentEncryptionKey = await hkdf(
    salt,
    inputKeyMaterial,
    textEncoder.encode("Content-Encoding: aes128gcm\0"),
    16,
  );
  const nonce = await hkdf(
    salt,
    inputKeyMaterial,
    textEncoder.encode("Content-Encoding: nonce\0"),
    12,
  );

  // 마지막(유일한) 레코드라 구분 바이트 0x02를 붙인다
  const plaintext = concatBytes(payload, new Uint8Array([0x02]));
  if (plaintext.length + AES_GCM_TAG_LENGTH > RECORD_SIZE) {
    throw new Error("push payload가 너무 깁니다.");
  }
  const aesKey = await crypto.subtle.importKey(
    "raw",
    contentEncryptionKey,
    "AES-GCM",
    false,
    ["encrypt"],
  );
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, plaintext),
  );

  const recordSizeOffset = SALT_LENGTH;
  const keyIdLengthOffset = recordSizeOffset + RECORD_SIZE_FIELD_LENGTH;
  const keyIdOffset = keyIdLengthOffset + KEY_ID_LENGTH_FIELD_LENGTH;
  const header = new Uint8Array(keyIdOffset + localPublicKey.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(recordSizeOffset, RECORD_SIZE);
  header[keyIdLengthOffset] = localPublicKey.length;
  header.set(localPublicKey, keyIdOffset);
  return concatBytes(header, ciphertext);
};

const readErrorBody = async (response: Response) => {
  try {
    return (await response.text()).slice(0, MAX_ERROR_BODY_LENGTH);
  } catch {
    return "";
  }
};

/** Deno는 읽지 않은 응답 본문이 자원을 붙잡으므로 쓰지 않는 본문도 비운다 */
const discardBody = async (response: Response) => {
  try {
    await response.text();
  } catch {
    // 본문을 못 읽어도 결과 판정에는 영향이 없다
  }
};

const isGoneStatus = (status: number) => status === 404 || status === 410;

export const createWebPushSender = (
  config: VapidConfig,
  {
    fetchImpl = (...args) => fetch(...args),
    now = () => new Date(),
  }: { fetchImpl?: FetchLike; now?: () => Date } = {},
): WebPushSender => {
  let signingKeyPromise: Promise<CryptoKey> | null = null;
  // push 서비스 origin별 JWT. 한 번 실행에서 같은 서비스로 가는 전송은 서명을 한 번만 한다
  const jwtCache = new Map<string, { token: Promise<string>; expiresAt: number }>();

  const getVapidJwt = (audience: string): Promise<string> => {
    const nowSeconds = Math.floor(now().getTime() / 1000);
    const cached = jwtCache.get(audience);
    if (cached && cached.expiresAt - VAPID_JWT_REFRESH_MARGIN_SECONDS > nowSeconds) {
      return cached.token;
    }
    signingKeyPromise ??= importVapidSigningKey(config);
    const expiresAt = nowSeconds + VAPID_JWT_LIFETIME_SECONDS;
    const token = signingKeyPromise.then((key) =>
      createVapidJwt(key, audience, config.subject, expiresAt),
    );
    // 실패한 서명은 다음 전송에서 다시 시도한다
    token.catch(() => {
      if (jwtCache.get(audience)?.token === token) jwtCache.delete(audience);
      signingKeyPromise = null;
    });
    jwtCache.set(audience, { token, expiresAt });
    return token;
  };

  return {
    async send(subscription, payload, { ttlSeconds }) {
      let audience: string;
      try {
        audience = new URL(subscription.endpoint).origin;
      } catch {
        return { ok: false, status: null, expired: false, message: "endpoint가 URL이 아닙니다." };
      }

      let body: Bytes;
      let jwt: string;
      try {
        [body, jwt] = await Promise.all([
          encryptWebPushPayload(subscription, textEncoder.encode(payload)),
          getVapidJwt(audience),
        ]);
      } catch (error) {
        return {
          ok: false,
          status: null,
          expired: false,
          message: error instanceof Error ? error.message : String(error),
        };
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const response = await fetchImpl(subscription.endpoint, {
          method: "POST",
          headers: {
            Authorization: `vapid t=${jwt}, k=${config.publicKey}`,
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            TTL: String(Math.max(0, Math.floor(ttlSeconds))),
            Urgency: "normal",
          },
          body,
          // push 서비스는 리다이렉트하지 않는다. 등록된 endpoint 밖으로 요청이 나가지 않게 따라가지 않는다
          redirect: "error",
          signal: controller.signal,
        });
        if (response.ok) {
          await discardBody(response);
          return { ok: true };
        }
        return {
          ok: false,
          status: response.status,
          expired: isGoneStatus(response.status),
          message: await readErrorBody(response),
        };
      } catch (error) {
        return {
          ok: false,
          status: null,
          expired: false,
          message: error instanceof Error ? error.message : String(error),
        };
      } finally {
        clearTimeout(timeout);
      }
    },
  };
};

let cachedEnv: {
  key: string;
  config: VapidConfig | null;
  sender: WebPushSender | null;
} | null = null;

const readEnvVapid = () => {
  const key = `${process.env.VAPID_PUBLIC_KEY ?? ""}\n${process.env.VAPID_PRIVATE_KEY ?? ""}\n${process.env.VAPID_SUBJECT ?? ""}`;
  if (cachedEnv?.key !== key) {
    const config = readVapidConfig(process.env);
    cachedEnv = { key, config, sender: config ? createWebPushSender(config) : null };
  }
  return cachedEnv;
};

/** env VAPID 설정으로 만든 발송 클라이언트. 설정이 없거나 틀렸으면 null(알림 꺼짐) */
export const getEnvWebPushSender = (): WebPushSender | null => readEnvVapid().sender;

/** 웹이 구독을 만들 때 쓰는 VAPID 공개키. 설정이 없거나 틀렸으면 null */
export const getEnvVapidPublicKey = (): string | null =>
  readEnvVapid().config?.publicKey ?? null;
