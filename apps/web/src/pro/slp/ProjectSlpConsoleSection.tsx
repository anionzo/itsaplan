'use client';

import { useShell } from '@/context/shellContext';
import SlpConsolePage from './SlpConsolePage';
import { useSlpConsolesQuery } from './services/slp.service';

export default function ProjectSlpConsoleSection() {
  const { project } = useShell();
  const consoles = useSlpConsolesQuery();
  if (!project || consoles.isPending) return null;

  const projectTeamId = project.project.teamId;
  const currentConfigured = consoles.data?.find(
    (entry) => entry.teamId === projectTeamId && Boolean(entry.consoleOrigin),
  );
  const fallbackConfigured = consoles.data?.find((entry) => Boolean(entry.consoleOrigin));
  const effectiveTeamId = currentConfigured?.teamId ?? fallbackConfigured?.teamId ?? projectTeamId;

  return <SlpConsolePage teamId={effectiveTeamId} />;
}
