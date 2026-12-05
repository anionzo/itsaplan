'use client';

import { SlpSettingsSection } from '@/cloud';
import { useRouteTeam } from '@/features/teams/hooks/useRouteTeam';

export default function Page() {
  const team = useRouteTeam();
  return team && <SlpSettingsSection teamId={team.id} />;
}
