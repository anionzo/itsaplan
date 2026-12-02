import { type ProFeature } from '@/utils/app';

// This build is the pro build: every feature the button would sell is already here,
// so it renders nothing anywhere it is mounted. Kept as a component because CE
// consumers import it directly; removing it would touch every one of them.
export default function UpgradeToProButton({
  feature,
  className,
}: {
  feature: ProFeature;
  className?: string;
}) {
  void feature;
  void className;
  return null;
}
