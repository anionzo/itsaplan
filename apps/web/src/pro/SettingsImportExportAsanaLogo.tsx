// The Asana mark: three coral circles in a triangle. Fixed brand color: a mark is
// defined by it, so it does not follow the theme.
export default function SettingsImportExportAsanaLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <circle cx="12" cy="6.5" r="4" fill="#F06A6A" />
      <circle cx="6.5" cy="16.5" r="4" fill="#F06A6A" />
      <circle cx="17.5" cy="16.5" r="4" fill="#F06A6A" />
    </svg>
  );
}
