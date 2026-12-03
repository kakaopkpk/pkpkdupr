import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { MemberListPlayer, Player } from "@pkpkdupr/shared/player";
import { useAuth } from "@/context/AuthContext";
import { useDataVersion } from "@/context/DataSyncContext";
import { apiFetch } from "@/lib/api";
import { CACHED_MEMBERS_KEY, onUserCachesCleared } from "@/lib/userCache";

/** JSON 응답 형태의 회원(날짜는 문자열) */
export type PlayerInfo = Omit<Player, "createdAt" | "updatedAt"> & {
  createdAt: string;
  updatedAt: string;
};

export type MemberListPlayerInfo = Omit<
  MemberListPlayer,
  "createdAt" | "updatedAt" | "lastPlayedAt"
> & {
  createdAt: string;
  updatedAt: string;
  lastPlayedAt: string | null;
};

const PLAYERS_DATA_KINDS = ["players"] as const;

type PlayersStatus = "loading" | "ready" | "error";

interface PlayersState {
  /** 이 상태를 채운 로그인 회원. 계정이 바뀌면 상태를 버린다 */
  ownerId: string | null;
  players: MemberListPlayerInfo[];
  status: PlayersStatus;
  /** 마지막 불러오기 실패 원인. status가 "error"가 아니면 null */
  error: unknown;
}

const INITIAL_STATE: PlayersState = {
  ownerId: null,
  players: [],
  status: "loading",
  error: null,
};

// 여러 화면이 같은 회원 목록을 쓰므로 모듈 단위로 한 벌만 둔다.
let state: PlayersState = INITIAL_STATE;
let inFlight: Promise<void> | null = null;
// 상태를 버릴 때(로그아웃·계정 전환)마다 올린다. 그 전에 나간 요청의 늦은 응답은 같은 계정이어도 버린다
let generation = 0;
const listeners = new Set<() => void>();

const setState = (next: PlayersState) => {
  state = next;
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getSnapshot = () => state;

const readCachedPlayers = (): MemberListPlayerInfo[] | null => {
  try {
    const cached = localStorage.getItem(CACHED_MEMBERS_KEY);
    if (!cached) return null;
    const parsed: unknown = JSON.parse(cached);
    // 이전 형식이나 손상된 값은 캐시가 없는 것으로 본다
    return Array.isArray(parsed) ? (parsed as MemberListPlayerInfo[]) : null;
  } catch {
    return null;
  }
};

const writeCachedPlayers = (players: MemberListPlayerInfo[]) => {
  try {
    localStorage.setItem(CACHED_MEMBERS_KEY, JSON.stringify(players));
  } catch {
    // 저장소가 막혀 있어도 메모리 목록은 쓸 수 있다.
  }
};

/** 메모리 목록과 진행 중 요청을 버려 같은 계정으로 다시 로그인해도 새로 받게 한다 */
export const resetPlayersState = () => {
  if (state.ownerId === null && inFlight === null) return;
  generation += 1;
  inFlight = null;
  setState(INITIAL_STATE);
};

// 로그아웃·계정 전환으로 사용자 캐시를 지울 때 메모리 목록도 함께 비운다
onUserCachesCleared(resetPlayersState);

/** 계정이 바뀌었으면 이전 목록을 버리고, 같은 계정의 오프라인 캐시가 있으면 먼저 보여 준다 */
export const ensureOwner = (ownerId: string) => {
  if (state.ownerId === ownerId) return;
  generation += 1;
  inFlight = null;
  const cached = readCachedPlayers();
  setState({
    ownerId,
    players: cached ?? [],
    status: cached ? "ready" : "loading",
    error: null,
  });
};

/** 실패 상태에서 재요청을 시작하면 불러오는 중으로 돌려 실패 표시를 걷는다 */
const markLoadingAfterError = (ownerId: string) => {
  if (state.ownerId !== ownerId || state.status !== "error") return;
  setState({ ...state, status: "loading", error: null });
};

export const fetchPlayers = (ownerId: string): Promise<void> => {
  if (inFlight) return inFlight;
  markLoadingAfterError(ownerId);
  const requestGeneration = generation;
  const isStale = () =>
    requestGeneration !== generation || state.ownerId !== ownerId;

  const request = (async () => {
    try {
      const res = await apiFetch("/api/players");
      if (!res.ok) {
        throw new Error(`GET /api/players ${res.status}`);
      }
      const players = (await res.json()) as MemberListPlayerInfo[];
      if (isStale()) return;
      writeCachedPlayers(players);
      setState({ ownerId, players, status: "ready", error: null });
    } catch (err) {
      if (isStale()) return;
      // 이미 보여 줄 목록(이전 응답·오프라인 캐시)이 있으면 그대로 둔다.
      if (state.players.length === 0) {
        setState({ ...state, status: "error", error: err });
      }
    }
  })();

  inFlight = request;
  void request.finally(() => {
    if (inFlight === request) inFlight = null;
  });
  return request;
};

/**
 * 소비처가 마운트될 때와 players 데이터 버전이 오를 때 부른다. 이미 ready여도 목록을 다시 받는다.
 * 소비처는 열 때만 마운트돼 닫혀 있는 동안의 변경 신호를 받지 못하므로, 열 때마다 받아 따라잡는다.
 * 보이던 목록은 응답이 올 때까지 그대로 두고, 여러 호출은 진행 중 요청을 공유해 요청은 한 번이다
 */
export const refreshPlayers = (ownerId: string): Promise<void> => {
  ensureOwner(ownerId);
  return fetchPlayers(ownerId);
};

/** GET /api/players 회원 목록. 컴포넌트 간 메모리로 공유하고 localStorage에 캐시한다 */
export const usePlayers = (): {
  players: MemberListPlayerInfo[];
  status: PlayersStatus;
  error: unknown;
  reload: () => Promise<void>;
} => {
  const { player, isAuthenticated } = useAuth();
  const ownerId = isAuthenticated ? (player?.id ?? null) : null;
  const snapshot = useSyncExternalStore(subscribe, getSnapshot);
  const isCurrentOwner = ownerId !== null && snapshot.ownerId === ownerId;

  const dataVersion = useDataVersion(PLAYERS_DATA_KINDS);

  // 마운트(첫 실행)와 데이터 버전 변화, 계정 변화마다 다시 받는다
  useEffect(() => {
    if (!ownerId) return;
    void refreshPlayers(ownerId);
  }, [ownerId, dataVersion]);

  const reload = useCallback(async () => {
    if (!ownerId) return;
    await refreshPlayers(ownerId);
  }, [ownerId]);

  return {
    players: isCurrentOwner ? snapshot.players : INITIAL_STATE.players,
    status: isCurrentOwner ? snapshot.status : INITIAL_STATE.status,
    error: isCurrentOwner ? snapshot.error : INITIAL_STATE.error,
    reload,
  };
};
