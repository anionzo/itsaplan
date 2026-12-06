'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  confirmSlpPairing,
  createSlpConsoleBootstrap,
  deleteSlpConsoleProfile,
  getSlpConsole,
  getSlpSessionTree,
  listSlpConsoleProfiles,
  listSlpConsoles,
  listSlpHubs,
  listSlpSessions,
  patchSlpConsoleProfile,
  patchSlpHub,
  patchSlpSession,
  previewSlpPairing,
  putSlpConsole,
  searchSlpIssues,
  type SlpHubPatch,
  type SlpSessionListParams,
  type SlpSessionPatch,
} from '@/lib/api/endpoints/slp';
import { qk } from '@/services/queryKeys';

export const useSlpHubsQuery = (teamId: number, enabled = true) =>
  useQuery({ queryKey: qk.slpHubs(teamId), queryFn: () => listSlpHubs(teamId), enabled });

export const useSlpSessionsQuery = (teamId: number, params: SlpSessionListParams, enabled = true) =>
  useQuery({
    queryKey: qk.slpSessions(teamId, params),
    queryFn: () => listSlpSessions(teamId, params),
    enabled,
  });

export const useSlpIssueSearchQuery = (teamId: number, q: string, enabled = true) =>
  useQuery({
    queryKey: qk.slpIssueSearch(teamId, q),
    queryFn: () => searchSlpIssues(teamId, q),
    enabled,
  });

export const useSlpSessionTreeQuery = (teamId: number, hubId: string, agentId: string) =>
  useQuery({
    queryKey: qk.slpSessionTree(teamId, hubId, agentId),
    queryFn: () => getSlpSessionTree(teamId, hubId, agentId),
  });

function useInvalidateSlp(teamId: number) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: qk.slpRegistry(teamId) });
}

export function usePatchSlpHub(teamId: number) {
  const invalidate = useInvalidateSlp(teamId);
  return useMutation({
    mutationFn: ({ hubId, patch }: { hubId: string; patch: SlpHubPatch }) =>
      patchSlpHub(teamId, hubId, patch),
    onSuccess: invalidate,
  });
}

export function usePatchSlpSession(teamId: number) {
  const invalidate = useInvalidateSlp(teamId);
  return useMutation({
    mutationFn: ({
      hubId,
      agentId,
      patch,
    }: {
      hubId: string;
      agentId: string;
      patch: SlpSessionPatch;
    }) => patchSlpSession(teamId, hubId, agentId, patch),
    onSuccess: invalidate,
  });
}

const CONSOLE_SYNC_NEEDED_PREFIX = 'slp_console_sync_needed:';

export function markSlpConsoleSyncNeeded(teamId: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${CONSOLE_SYNC_NEEDED_PREFIX}${teamId}`, '1');
  } catch {
    // ignore storage restriction
  }
}

export function consumeSlpConsoleSyncNeeded(teamId: number): boolean {
  if (typeof window === 'undefined') return false;
  const key = `${CONSOLE_SYNC_NEEDED_PREFIX}${teamId}`;
  try {
    const needed = window.localStorage.getItem(key) === '1';
    if (needed) window.localStorage.removeItem(key);
    return needed;
  } catch {
    return false;
  }
}

export const useSlpConsolesQuery = () =>
  useQuery({ queryKey: qk.slpConsoles, queryFn: listSlpConsoles });

export const useSlpConsoleQuery = (teamId: number, enabled = true) =>
  useQuery({ queryKey: qk.slpConsole(teamId), queryFn: () => getSlpConsole(teamId), enabled });

export function usePutSlpConsole(teamId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      consoleOrigin?: string | null;
      embedEnabled?: boolean;
      passwordSyncEnabled?: boolean;
    }) => putSlpConsole(teamId, body),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: qk.slpConsole(teamId) }),
        qc.invalidateQueries({ queryKey: qk.slpConsoles }),
      ]),
  });
}

export const useSlpConsoleProfilesQuery = (teamId: number, enabled = true) =>
  useQuery({
    queryKey: qk.slpConsoleProfiles(teamId),
    queryFn: () => listSlpConsoleProfiles(teamId),
    enabled,
  });

export function usePreviewSlpPairing(teamId: number) {
  return useMutation({
    mutationFn: (pairingLink: string) => previewSlpPairing(teamId, pairingLink),
  });
}

export function useConfirmSlpPairing(teamId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      pairingLink: string;
      trustFingerprint: string;
      label?: string | null;
      password?: string | null;
    }) => confirmSlpPairing(teamId, body),
    onSuccess: () => {
      markSlpConsoleSyncNeeded(teamId);
      return Promise.all([
        qc.invalidateQueries({ queryKey: qk.slpConsoleProfiles(teamId) }),
        qc.invalidateQueries({ queryKey: qk.slpConsole(teamId) }),
        qc.invalidateQueries({ queryKey: qk.slpConsoles }),
      ]);
    },
  });
}

export function usePatchSlpConsoleProfile(teamId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ profileId, label }: { profileId: string; label: string | null }) =>
      patchSlpConsoleProfile(teamId, profileId, { label }),
    onSuccess: () => {
      markSlpConsoleSyncNeeded(teamId);
      return Promise.all([
        qc.invalidateQueries({ queryKey: qk.slpConsoleProfiles(teamId) }),
        qc.invalidateQueries({ queryKey: qk.slpConsole(teamId) }),
        qc.invalidateQueries({ queryKey: qk.slpConsoles }),
      ]);
    },
  });
}

export function useDeleteSlpConsoleProfile(teamId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (profileId: string) => deleteSlpConsoleProfile(teamId, profileId),
    onSuccess: () => {
      markSlpConsoleSyncNeeded(teamId);
      return Promise.all([
        qc.invalidateQueries({ queryKey: qk.slpConsoleProfiles(teamId) }),
        qc.invalidateQueries({ queryKey: qk.slpConsole(teamId) }),
        qc.invalidateQueries({ queryKey: qk.slpConsoles }),
      ]);
    },
  });
}

export function useCreateSlpConsoleBootstrap(teamId: number) {
  return useMutation({
    mutationFn: () => createSlpConsoleBootstrap(teamId),
  });
}
