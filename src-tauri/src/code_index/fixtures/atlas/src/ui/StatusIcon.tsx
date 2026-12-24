type StatusIconProps = { name: string };

export function StatusIcon({ name }: StatusIconProps) {
  return <span data-icon={name} />;
}
