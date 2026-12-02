// The Jira mark, simplified to a two-armed pinwheel in the brand blue. Fixed brand
// color: a mark is defined by it, so it does not follow the theme.
export default function SettingsImportExportJiraLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path fill="#2684FF" d="M12 2.5a9.5 9.5 0 0 1 9.5 9.5h-5a4.5 4.5 0 0 0-4.5-4.5V2.5z" />
      <path fill="#2684FF" d="M12 21.5A9.5 9.5 0 0 1 2.5 12h5a4.5 4.5 0 0 0 4.5 4.5v5z" />
    </svg>
  );
}
