import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { aiMonitoringClient } from './aiMonitoring.client';
import type { AiModelsMonitoringSnapshotDto } from './aiMonitoring.types';

export const AI_MONITORING_QUERY_KEY = ['admin', 'ai-models-monitoring'] as const;

export function useAiModelsMonitoringQuery(accessToken: string | null) {
  return useQuery<AiModelsMonitoringSnapshotDto, Error>({
    queryKey: AI_MONITORING_QUERY_KEY,
    queryFn: () => aiMonitoringClient.getOverview(accessToken, { probe: false }),
    enabled: Boolean(accessToken),
    refetchInterval: 30_000,
    retry: 1,
  });
}

export function useProbeAiModelsMutation(accessToken: string | null) {
  const queryClient = useQueryClient();

  return useMutation<AiModelsMonitoringSnapshotDto, Error, void>({
    mutationFn: () => aiMonitoringClient.getOverview(accessToken, { probe: true }),
    onSuccess: (snapshot) => {
      queryClient.setQueryData(AI_MONITORING_QUERY_KEY, snapshot);
    },
  });
}
