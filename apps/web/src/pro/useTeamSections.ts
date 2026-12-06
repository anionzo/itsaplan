'use client';

import { Network, TerminalSquare } from 'lucide-react';
import type { Team } from '@/lib/api/endpoints/teams';
import type { Permissions } from '@/lib/api/endpoints/roles';
import type { SectionNavItem } from '@/components/common/page/SectionNav';
import { teamSectionPath } from '@/utils/paths';

// The core team sections plus the pro registry. The route is team-owned, while
// the permission itself can come from one project role, matching the API guard.
export default function useTeamSections(
  team: Team,
  core: SectionNavItem[],
  permissions: Permissions | undefined,
): SectionNavItem[] {
  if (!permissions?.slp_registry?.read) return core;
  return [
    ...core,
    {
      id: 'slp',
      label: 'SLP',
      icon: Network,
      href: teamSectionPath(team.ref, 'slp'),
    },
    {
      id: 'console',
      label: 'Console',
      icon: TerminalSquare,
      href: teamSectionPath(team.ref, 'console'),
    },
  ];
}
