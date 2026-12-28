import type { ProjectDTO } from '../../../shared/types';

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0]![0]! + words[words.length - 1]![0]! : (words[0]?.[0] ?? '?');
  return letters.toUpperCase();
}

interface AvatarProps {
  name: string;
  seed: number;
  size?: number;
  online?: boolean;
  square?: boolean;
}

export function Avatar({ name, seed, size = 44, online, square }: AvatarProps) {
  return (
    <span
      className={`avatar tone-${seed % 4} ${square ? 'avatar-square' : ''}`}
      style={{ width: size, height: size, fontSize: `${Math.round(size * 0.34) / 16}rem` }}
    >
      {initials(name)}
      {online && <span className="avatar-online" role="img" aria-label="online" />}
    </span>
  );
}

export const nameColor = (seed: number) => `var(--name-${seed % 9})`;

export const ProjectTile = ({ project, size }: { project: ProjectDTO; size: number }) => (
  <Avatar name={project.name} seed={project.id + 5} size={size} square />
);
