import { opsApiClient } from '../../services/api/client';
import { opsEndpoints } from '../../services/api/endpoints';
import type { AiModelsMonitoringSnapshotDto } from './aiMonitoring.types';

export const aiMonitoringClient = {
  getOverview(
    accessToken: string | null,
    options: { probe?: boolean } = {},
  ): Promise<AiModelsMonitoringSnapshotDto> {
    const query = options.probe ? '?probe=true' : '';
    return opsApiClient.request<AiModelsMonitoringSnapshotDto>(
      `${opsEndpoints.admin.aiModelsMonitoring}${query}`,
      {
        accessToken,
      },
    );
  },
};
