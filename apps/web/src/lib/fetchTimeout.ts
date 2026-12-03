/** GET 요청이 응답 헤더를 받을 때까지 기다리는 최대 시간 */
export const GET_REQUEST_TIMEOUT_MS = 15_000;

/**
 * GET 타임아웃으로 끊은 요청의 오류. TypeError를 이어받아 `isNetworkError`가 fetch 자체 실패와 같게 본다.
 */
export class RequestTimeoutError extends TypeError {
  constructor(timeoutMs: number) {
    super(`요청이 ${timeoutMs}ms 안에 응답하지 않았습니다.`);
    this.name = "RequestTimeoutError";
  }
}

const isGetRequest = (init: RequestInit) =>
  (init.method ?? "GET").toUpperCase() === "GET";

/**
 * GET 요청에만 타임아웃을 건 fetch.
 * 쓰기 요청은 끊으면 서버는 저장했는데 웹은 실패로 보고 다시 보낼 수 있어 타임아웃을 걸지 않는다.
 * 호출부가 넘긴 signal로 중단하면(본문을 읽는 중 포함) 원래 중단 오류를 그대로 던진다.
 */
export const fetchWithGetTimeout = async (
  input: string,
  init: RequestInit = {},
  {
    timeoutMs = GET_REQUEST_TIMEOUT_MS,
    fetchImpl = fetch,
  }: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<Response> => {
  if (!isGetRequest(init)) {
    return fetchImpl(input, init);
  }

  const controller = new AbortController();
  const callerSignal = init.signal ?? undefined;
  const abortFromCaller = () => controller.abort(callerSignal?.reason);
  if (callerSignal?.aborted) {
    abortFromCaller();
  } else {
    callerSignal?.addEventListener("abort", abortFromCaller, { once: true });
  }

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetchImpl(input, { ...init, signal: controller.signal });
  } catch (err) {
    callerSignal?.removeEventListener("abort", abortFromCaller);
    if (timedOut) {
      throw new RequestTimeoutError(timeoutMs);
    }
    throw err;
  } finally {
    // 타임아웃은 응답 헤더까지만 센다. 호출부 signal 연결은 응답 뒤에도 남겨 본문 읽기도 중단할 수 있게 한다.
    clearTimeout(timer);
  }
};
