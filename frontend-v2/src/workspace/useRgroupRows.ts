// R-group rows of the paper's scaffolds (GET /papers/{id}/rgroups): one list per paper, read by
// one poller (the workspace) every 2 s while a reading is in flight; each scaffold reads its
// own entry from that list. A reading never reopens the paper, so there is no live stream for it.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext } from "react";
import { api } from "../api/client";
import { keys } from "../api/queries";
import type { RgroupExtractionOut, RgroupList, RgroupRow } from "../api/types";
import { anyRgroupActive, extractionFor } from "./rgroups";

export const RGROUP_POLL_MS = 2000;

/** The open paper's id, for the scaffolds below the workspace (null outside one). */
export const RgroupPaper = createContext<string | null>(null);

/**
 * The paper's list, read again every RGROUP_POLL_MS while a reading is queued or running, or
 * about to start by itself (`auto_pending`). `enabled`: the paper has a scaffold (a paper
 * without one never asks).
 */
export function useRgroupList(paperId: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.rgroups(paperId),
    queryFn: ({ signal }) => api.getPaperRgroups(paperId, { signal }),
    enabled,
    refetchInterval: (query) =>
      anyRgroupActive(query.state.data) || (query.state.data?.auto_pending?.length ?? 0) > 0
        ? RGROUP_POLL_MS
        : false,
  });
}

/**
 * A scaffold's rows as the curator edited them (curator test 2026-11-30): null when not edited.
 * `save` and `reset` write them and update the cache at once.
 */
export function useEditedRows(segmentId: string, box: readonly number[] | null = null) {
  const client = useQueryClient();
  const key = keys.rgroupRows(segmentId);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.getRgroupRows(segmentId, { signal }),
    staleTime: Infinity,
  });
  const save = useCallback(
    async (rows: RgroupRow[]) => {
      client.setQueryData(key, await api.putRgroupRows(segmentId, rows, box));
    },
    [client, key, segmentId, box],
  );
  const reset = useCallback(async () => {
    await api.resetRgroupRows(segmentId, box);
    client.setQueryData(key, { rows: [], edited: false });
  }, [client, key, segmentId, box]);
  return { edited: query.data?.edited ? query.data.rows : null, loaded: !query.isPending, save, reset };
}

export type RgroupReading = {
  /** The paper's list is in (or failed): until then Edit would start from nothing. */
  loaded: boolean;
  /** The deployment reads R-groups (false also before the list is in). */
  available: boolean;
  /** The prediction's reading; undefined: never asked for. */
  extraction: RgroupExtractionOut | undefined;
  /** Never asked for, but its reading starts by itself within seconds. */
  pending: boolean;
  /** POST, then the list is read again (it polls from there). Rejects with the ApiError. */
  start: (rerun: boolean) => Promise<void>;
};

/**
 * One prediction's reading (card, focus mode). It never polls itself: the workspace's
 * useRgroupList does, and this reads the same cached list.
 */
export function useRgroupReading(predictionId: string | undefined): RgroupReading {
  const paperId = useContext(RgroupPaper);
  const client = useQueryClient();
  const select = useCallback(
    (list: RgroupList) => ({
      available: list.available,
      extraction: extractionFor(list, predictionId),
      pending: predictionId !== undefined && (list.auto_pending ?? []).includes(predictionId),
    }),
    [predictionId],
  );
  const query = useQuery({
    queryKey: keys.rgroups(paperId ?? ""),
    queryFn: ({ signal }) => api.getPaperRgroups(paperId ?? "", { signal }),
    enabled: paperId !== null && predictionId !== undefined,
    staleTime: Infinity,
    select,
  });
  const start = useCallback(
    async (rerun: boolean) => {
      if (paperId === null || predictionId === undefined) return;
      await api.startRgroups(predictionId, rerun);
      await client.invalidateQueries({ queryKey: keys.rgroups(paperId) });
    },
    [client, paperId, predictionId],
  );
  return {
    available: query.data?.available ?? false,
    loaded: !query.isPending,
    extraction: query.data?.extraction,
    pending: query.data?.pending ?? false,
    start,
  };
}
