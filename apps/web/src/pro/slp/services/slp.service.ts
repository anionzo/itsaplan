'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getSlpSessionTree,
  listSlpHubs,
  listSlpSessions,
  patchSlpHub,
  patchSlpSession,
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
