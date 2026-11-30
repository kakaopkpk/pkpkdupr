import type { DbClient } from "./client";

/**
 * 추천 매칭 시작(상태 다시 읽기 → 추천 계산 → 경기 생성)을 세션마다 하나씩 실행한다.
 * 두 사람이 같은 세션에서 동시에 확정해도 뒤 요청은 앞 요청이 만든 경기를 읽고 계산한다.
 */
export class RecommendedMatchStartLock {
  /** 이 프로세스에서 마지막으로 줄 선 run이 끝나면 resolve된다(reject되지 않는다) */
  private queueTail: Promise<void> = Promise.resolve();

  constructor(private readonly client: DbClient) {}

  /**
   * DB 잠금 대기가 풀 커넥션을 점유해 교착되지 않도록(RatingWriteLock과 같은 이유) 같은 프로세스 안에서는
   * 세션과 상관없이 한 줄로 세우고, DB 잠금은 프로세스(Edge 인스턴스) 사이 직렬화를 세션 단위로 맡는다.
   */
  async run<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.queueTail;
    let release!: () => void;
    this.queueTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await this.client.withAdvisoryXactLock(
        `pkpkdupr:recommended-match-start:${sessionId}`,
        fn,
      );
    } finally {
      release();
    }
  }
}
