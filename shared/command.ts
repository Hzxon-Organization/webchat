export const listed = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? ''));

const BEFORE_PROGRAM = /^(?:if|then|elif|else|while|until|do|time|exec|sudo|!|\{|\w+=\S*)$/;
const NO_PROGRAM = /^(?:for|done|fi|case|esac)$/;
const TAKES_SUBCOMMAND = /^(?:git|gh|npm|npx|pnpm|yarn|bun|cargo|go|docker)$/;

export function commandName(command: string) {
  const parts = command
    .replace(/<<-?\s*(['"]?)(\w+)\1(.*)\n[\s\S]*?(?:\n\s*\2(?=\n|$)|$)/g, '$3\n')
    .replace(/'[^']*(?:'|$)|"(?:\\.|[^"\\])*(?:"|$)/g, '""')
    .replace(/\$\(/g, ';')
    .replace(/\\\n|[()]/g, ' ')
    .replace(/(^|\s)#.*/g, '$1')
    .replace(/&>|>&/g, '>')
    .split(/&&|\|\||[;&\n]/);
  const names = parts.flatMap((part) => {
    const words = part.split('|')[0]!.trim().split(/\s+/);
    while (BEFORE_PROGRAM.test(words[0] ?? '')) words.shift();
    const program = words[0]?.split('/').at(-1) ?? '';
    if (!/^[\w.+-]+$/.test(program) || NO_PROGRAM.test(program)) return [];
    const after = TAKES_SUBCOMMAND.test(program) ? words.slice(1, 3) : [];
    const plain = after.findIndex((word) => !/^[a-z][a-z:-]*$/.test(word));
    return [[program, ...(plain < 0 ? after : after.slice(0, plain))].join(' ')];
  });
  const ran = new Set(names);
  const told = [...ran].filter((name) => name !== 'cd' && name !== 'echo');
  if (!told.length) return [...ran][0] ?? 'a command';
  return listed(told.length > 3 ? [...told.slice(0, 3), `${told.length - 3} more`] : told);
}
