// 图标：统一来自 lucide，按需引入（打包时会摇掉未使用的图标）
import {
  createElement,
  Bed,
  Bell,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock,
  CornerDownRight,
  Download,
  Ellipsis,
  ExternalLink,
  Flag,
  FolderTree,
  Grid2x2,
  ListTree,
  Moon,
  MoonStar,
  Palette,
  Pencil,
  Pin,
  Plus,
  Repeat,
  Search,
  Settings,
  Stamp,
  StickyNote,
  Sun,
  Target,
  Trash,
  Undo2,
  X,
} from "lucide";

const ICONS = {
  today: CalendarDays,
  projects: FolderTree,
  matrix: Grid2x2,
  checkin: Stamp,
  sun: Sun,
  moon: Moon,
  palette: Palette,
  settings: Settings,
  export: Download,
  note: StickyNote,
  search: Search,
  plus: Plus,
  check: Check,
  close: X,
  edit: Pencil,
  trash: Trash,
  prev: ChevronLeft,
  next: ChevronRight,
  down: ChevronDown,
  pin: Pin,
  open: ExternalLink,
  clock: Clock,
  done: CircleCheck,
  tree: ListTree,
  undo: Undo2,
  more: Ellipsis,
  repeat: Repeat,
  bell: Bell,
  flag: Flag,
  target: Target,
  sleep: MoonStar,
  bed: Bed,
  sub: CornerDownRight,
} as const;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName, size = 18): SVGElement {
  const svg = createElement(ICONS[name]);
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  return svg;
}
