import type { ProjectDTO } from '../../../shared/types';

// Muted, warm tones that sit with the palette in styles.css, for a sender's name in a chat.
const COLORS = ['#b4532a', '#3d6e8c', '#5d7a45', '#a0662a', '#2f7a6b', '#9b4848', '#5a6474', '#86702f', '#8a5468'];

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
  /** Rounded square instead of a circle: projects, so they never look like a person. */
  square?: boolean;
}

export function Avatar({ name, seed, size = 44, online, square }: AvatarProps) {
  return (
    <span
      // The avatar itself takes one of the palette's four soft tones (layout.css), as the design draws people.
      className={`avatar tone-${seed % 4} ${square ? 'avatar-square' : ''}`}
      style={{ width: size, height: size, fontSize: size * 0.34 }}
    >
      {initials(name)}
      {online && <span className="avatar-online" role="img" aria-label="online" />}
    </span>
  );
}

export const nameColor = (seed: number) => COLORS[seed % COLORS.length];

/** A project's tile, drawn as the channel header draws it (ChatView), so a project looks the same everywhere. */
export const ProjectTile = ({ project, size }: { project: ProjectDTO; size: number }) => (
  <Avatar name={project.name} seed={project.id + 5} size={size} square />
);
