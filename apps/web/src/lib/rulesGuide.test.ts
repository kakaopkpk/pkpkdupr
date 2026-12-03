import { afterEach, describe, expect, it, vi } from "vitest";

const createStorage = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
    values,
  };
};

// 본 장·닫음을 모듈 안에도 기억하므로 테스트마다 새로 불러온다. playerId가 null이면 회원을 알리지 않는다
const loadModule = async (playerId: string | null = "Palice01") => {
  vi.resetModules();
  const module = await import("./rulesGuide");
  module.setRulesGuidePlayerId(playerId);
  return module;
};

describe("rulesGuide", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the home card count in sync with the guide cards", async () => {
    const { RULES_GUIDE_CARD_COUNT } = await loadModule();
    const { RULES_GUIDE_CARDS } = await import(
      "@/components/rules/RulesGuideCards"
    );

    expect(RULES_GUIDE_CARD_COUNT).toBe(RULES_GUIDE_CARDS.length);
  });

  it("labels each card with its section and position in the section", async () => {
    const { RULES_GUIDE_CARDS } = await import(
      "@/components/rules/RulesGuideCards"
    );

    expect(RULES_GUIDE_CARDS.map((card) => card.eyebrow)).toEqual([
      "개요 1/3",
      "개요 2/3",
      "개요 3/3",
      "치는 법 1/4",
      "치는 법 2/4",
      "치는 법 3/4",
      "치는 법 4/4",
      "서브와 경기 진행 1/5",
      "서브와 경기 진행 2/5",
      "서브와 경기 진행 3/5",
      "서브와 경기 진행 4/5",
      "서브와 경기 진행 5/5",
      "부록 1/3",
      "부록 2/3",
      "부록 3/3",
    ]);
  });

  it("keeps the home card until every card has been seen", async () => {
    const storage = createStorage();
    vi.stubGlobal("localStorage", storage);
    const {
      RULES_GUIDE_CARD_COUNT,
      getRulesGuideSeenCount,
      isRulesGuideCardHidden,
      markRulesGuideCardSeen,
      rulesGuideSeenStorageKey,
    } = await loadModule();

    markRulesGuideCardSeen(0);
    markRulesGuideCardSeen(0);
    markRulesGuideCardSeen(RULES_GUIDE_CARD_COUNT - 1);
    expect(getRulesGuideSeenCount()).toBe(2);
    expect(isRulesGuideCardHidden()).toBe(false);
    expect(storage.values.get(rulesGuideSeenStorageKey("Palice01"))).toBe(
      JSON.stringify([0, RULES_GUIDE_CARD_COUNT - 1]),
    );

    for (let index = 0; index < RULES_GUIDE_CARD_COUNT; index += 1) {
      markRulesGuideCardSeen(index);
    }
    expect(getRulesGuideSeenCount()).toBe(RULES_GUIDE_CARD_COUNT);
    expect(isRulesGuideCardHidden()).toBe(true);
  });

  it("counts the guide as read only after every card has been seen", async () => {
    vi.stubGlobal("localStorage", createStorage());
    const { RULES_GUIDE_CARD_COUNT, isRulesGuideRead, markRulesGuideCardSeen } =
      await loadModule();

    markRulesGuideCardSeen(RULES_GUIDE_CARD_COUNT - 1);
    expect(isRulesGuideRead()).toBe(false);
    for (let index = 0; index < RULES_GUIDE_CARD_COUNT; index += 1) {
      markRulesGuideCardSeen(index);
    }
    expect(isRulesGuideRead()).toBe(true);
  });

  it("hides the home card once it is closed", async () => {
    const storage = createStorage();
    vi.stubGlobal("localStorage", storage);
    const {
      closeRulesGuideCard,
      isRulesGuideCardHidden,
      rulesGuideClosedStorageKey,
    } = await loadModule();
    expect(isRulesGuideCardHidden()).toBe(false);

    closeRulesGuideCard();

    expect(isRulesGuideCardHidden()).toBe(true);
    expect(storage.values.get(rulesGuideClosedStorageKey("Palice01"))).toBe("1");
  });

  it("reads progress saved earlier and ignores invalid card numbers", async () => {
    vi.stubGlobal(
      "localStorage",
      createStorage({
        "pkpkdupr:rules-guide-seen-v2:Palice01": JSON.stringify([
          0, 3, 3, 15, -1, 1.5, "2",
        ]),
      }),
    );
    const { getRulesGuideSeenCount, isRulesGuideCardHidden } =
      await loadModule();

    expect(getRulesGuideSeenCount()).toBe(2);
    expect(isRulesGuideCardHidden()).toBe(false);
  });

  it("starts over from the first card, ignoring and removing records from before the achievement", async () => {
    const storage = createStorage({
      "pkpkdupr:rules-guide-seen": JSON.stringify(
        Array.from({ length: 15 }, (_, index) => index),
      ),
      "pkpkdupr:rules-guide-closed": "1",
      "pkpkdupr:rules-guide-dismissed": "1",
    });
    vi.stubGlobal("localStorage", storage);
    const { getRulesGuideSeenCount, isRulesGuideCardHidden, isRulesGuideRead } =
      await loadModule();

    expect(getRulesGuideSeenCount()).toBe(0);
    expect(isRulesGuideRead()).toBe(false);
    expect(isRulesGuideCardHidden()).toBe(false);
    expect([...storage.values.keys()]).toEqual([]);
  });

  it("treats broken saved progress as nothing seen", async () => {
    vi.stubGlobal(
      "localStorage",
      createStorage({ "pkpkdupr:rules-guide-seen": "{" }),
    );
    const { getRulesGuideSeenCount } = await loadModule();

    expect(getRulesGuideSeenCount()).toBe(0);
  });

  it("remembers progress for this run when storage is blocked", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    const {
      closeRulesGuideCard,
      getRulesGuideSeenCount,
      isRulesGuideCardHidden,
      markRulesGuideCardSeen,
    } = await loadModule();
    expect(isRulesGuideCardHidden()).toBe(false);

    expect(() => markRulesGuideCardSeen(1)).not.toThrow();
    expect(getRulesGuideSeenCount()).toBe(1);
    expect(() => closeRulesGuideCard()).not.toThrow();
    expect(isRulesGuideCardHidden()).toBe(true);
  });

  it("keeps progress per player and shows nothing before the player is known", async () => {
    const storage = createStorage();
    vi.stubGlobal("localStorage", storage);
    const {
      RULES_GUIDE_CARD_COUNT,
      closeRulesGuideCard,
      getRulesGuideSeenCount,
      isRulesGuideCardHidden,
      isRulesGuideRead,
      markRulesGuideCardSeen,
      setRulesGuidePlayerId,
    } = await loadModule(null);

    // 회원이 정해지기 전에는 카드를 숨기고 기록도 남기지 않는다
    expect(isRulesGuideCardHidden()).toBe(true);
    markRulesGuideCardSeen(0);
    closeRulesGuideCard();
    expect([...storage.values.keys()]).toEqual([]);

    setRulesGuidePlayerId("Palice01");
    for (let index = 0; index < RULES_GUIDE_CARD_COUNT; index += 1) {
      markRulesGuideCardSeen(index);
    }
    expect(isRulesGuideRead()).toBe(true);

    setRulesGuidePlayerId("Pbob0001");
    expect(getRulesGuideSeenCount()).toBe(0);
    expect(isRulesGuideRead()).toBe(false);
    expect(isRulesGuideCardHidden()).toBe(false);
    markRulesGuideCardSeen(2);

    // 로그아웃 뒤 같은 회원으로 다시 들어오면 그 회원의 기록이 그대로다
    setRulesGuidePlayerId(null);
    expect(getRulesGuideSeenCount()).toBe(0);
    setRulesGuidePlayerId("Palice01");
    expect(getRulesGuideSeenCount()).toBe(RULES_GUIDE_CARD_COUNT);

    const reloaded = await loadModule("Pbob0001");
    expect(reloaded.getRulesGuideSeenCount()).toBe(1);
    reloaded.setRulesGuidePlayerId("Palice01");
    expect(reloaded.isRulesGuideRead()).toBe(true);
  });

  it("moves the device record to the first player to log in and removes the device keys", async () => {
    const storage = createStorage({
      "pkpkdupr:rules-guide-seen-v2": JSON.stringify([0, 1, 2]),
      "pkpkdupr:rules-guide-closed-v2": "1",
    });
    vi.stubGlobal("localStorage", storage);
    const {
      getRulesGuideSeenCount,
      isRulesGuideCardHidden,
      setRulesGuidePlayerId,
    } = await loadModule("Palice01");

    expect(getRulesGuideSeenCount()).toBe(3);
    expect(isRulesGuideCardHidden()).toBe(true);
    expect(storage.values.has("pkpkdupr:rules-guide-seen-v2")).toBe(false);
    expect(storage.values.has("pkpkdupr:rules-guide-closed-v2")).toBe(false);
    expect(storage.values.get("pkpkdupr:rules-guide-seen-v2:Palice01")).toBe(
      JSON.stringify([0, 1, 2]),
    );
    expect(storage.values.get("pkpkdupr:rules-guide-closed-v2:Palice01")).toBe(
      "1",
    );

    setRulesGuidePlayerId("Pbob0001");
    expect(getRulesGuideSeenCount()).toBe(0);
    expect(isRulesGuideCardHidden()).toBe(false);
  });
});
