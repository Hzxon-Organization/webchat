// The project board's parts as a library, for the design system (.design-sync/). Each part is the
// app's own component, exported from where the app keeps it; only BoardTheme is written here.
// Buttons are the app's global `.btn` classes, which come with its styles.
import '../../../client/src/layers.css';

export { BoardTheme } from './BoardTheme';
export {
  BoardGroup,
  BoardLane,
  BoardLanes,
  BoardMenu,
  CardFace,
  CardRow,
  Face,
  FoldChip,
  ProposalFace,
  PullNumber,
  StateChip,
} from '../../../client/src/components/BoardParts';
export { CardPeek } from '../../../client/src/components/CardPeek';
export { RunAsk, RunPanel, RunStep } from '../../../client/src/components/RunPanel';
export { Tag } from '../../../client/src/components/PullTags';
export { Avatar } from '../../../client/src/components/Avatar';
export { Markdown } from '../../../client/src/components/Markdown';
// The controls the board's parts are built with.
export { Banner } from '../../../client/src/ui/Banner';
export { IconButton } from '../../../client/src/ui/IconButton';
export {
  FileIcon,
  HistoryIcon,
  PencilIcon,
  PlayIcon,
  StopIcon,
  TrashIcon,
} from '../../../client/src/components/icons';
