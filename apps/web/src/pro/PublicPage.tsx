'use client';

import { notFound } from 'next/navigation';
import PublicFormPage from './forms/PublicFormPage';
import PublicPortalPage from './PublicPortalPage';

// The public pages this build serves at /p/<path>: forms for now. Anything else is a
// 404, as in CE.
export default function PublicPage({ path }: { path: string[] }) {
  if (path[0] === 'forms' && path[1]) return <PublicFormPage slug={path[1]} />;
  if (path[0] === 'portal' && path[1]) return <PublicPortalPage slug={path[1]} />;
  return notFound();
}
