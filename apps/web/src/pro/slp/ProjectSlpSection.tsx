'use client';

import { useShell } from '@/context/shellContext';
import SlpOperationalContent from './components/SlpOperationalContent';

export default function ProjectSlpSection() {
  const { project } = useShell();
  if (!project) return null;
  return <SlpOperationalContent teamId={project.project.teamId} />;
}
