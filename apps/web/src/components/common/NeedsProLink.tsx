// Nothing in this build belongs to another edition, so the mark renders nothing.
// Kept as a component because CE consumers import it directly.
export default function NeedsProLink({
  feature,
  label,
  hint,
  className,
}: {
  feature: string;
  label: string;
  hint: string;
  className?: string;
}) {
  void feature;
  void label;
  void hint;
  void className;
  return null;
}
