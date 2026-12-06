'use client';

import { useShell } from '@/context/shellContext';
import SlpConsolePage from './SlpConsolePage';

export default function ProjectSlpConsoleSection() {
  const { project } = useShell();
  if (!project) return null;
  return <SlpConsolePage teamId={project.project.teamId} />;
}
