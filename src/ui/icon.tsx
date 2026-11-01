/** Stroke icons drawn on a 20px grid; each name maps to its path data. */
const PATHS = {
  folderPlus:
    'M3 6.5A1.5 1.5 0 0 1 4.5 5h3l1.5 1.5h6.5A1.5 1.5 0 0 1 17 8v6.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5zM10 9v4M8 11h4',
  folder:
    'M3 6.5A1.5 1.5 0 0 1 4.5 5h3l1.5 1.5h6.5A1.5 1.5 0 0 1 17 8v6.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5z',
  chevronLeft: 'M12 4.5 6.5 10l5.5 5.5',
  chevronRight: 'M8 4.5l5.5 5.5L8 15.5',
  chevronUp: 'M4.5 12.5 10 7l5.5 5.5',
  chevronDown: 'M4.5 7.5 10 13l5.5-5.5',
  rotateCw: 'M15.5 9.5a5.5 5.5 0 1 1-1.6-3.9M15.5 3.5v3h-3',
  rotateCcw: 'M4.5 9.5a5.5 5.5 0 1 0 1.6-3.9M4.5 3.5v3h3',
  undo: 'M7 6 4 9l3 3M4 9h8a4 4 0 0 1 0 8H9',
  redo: 'M13 6l3 3-3 3M16 9H8a4 4 0 0 0 0 8h3',
  settings:
    'M10 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4',
  help: 'M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM8 8.2a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6.9v.6M10 13.9v.1',
  keyboard: 'M3 5.5h14v9H3zM6 8.5v.1M8.7 8.5v.1M11.3 8.5v.1M14 8.5v.1M6.5 11.5h7',
  flag: 'M5 17V3.5M5 4h9l-2 3.5 2 3.5H5',
  reject: 'M5.5 5.5l9 9M14.5 5.5l-9 9',
  star: 'M10 3.2l2 4.3 4.6.5-3.4 3.1 1 4.6L10 13.4l-4.2 2.3 1-4.6-3.4-3.1 4.6-.5z',
  compare: 'M3.5 5h5.5v10H3.5zM11 5h5.5v10H11z',
  sliders: 'M4 6h7M15 6h1M4 14h1M9 14h7M13 4v4M7 12v4',
  check: 'M4.5 10.5l3.5 3.5 7.5-8',
  eye: 'M2.5 10S5.2 5 10 5s7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5zM10 12.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z',
  eyeOff:
    'M2.5 10S5.2 5 10 5s7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5zM10 12.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4zM4 4l12 12',
  alert: 'M10 3.5 17 16H3zM10 8.5v3.5M10 14.2v.1',
  external: 'M11 4h5v5M16 4l-7 7M14 12.5V16H4V6h3.5',
  grip: 'M7.5 5v.1M12.5 5v.1M7.5 10v.1M12.5 10v.1M7.5 15v.1M12.5 15v.1',
  trash: 'M4 6h12M8 6V4h4v2M5.5 6l.8 10h7.4l.8-10',
  plus: 'M10 4v12M4 10h12',
  close: 'M5.5 5.5l9 9M14.5 5.5l-9 9',
  queue: 'M4 5h12M4 10h12M4 15h7',
  calendar: 'M4 5.5h12V16H4zM4 9h12M7.5 3.5v3M12.5 3.5v3',
  stack: 'M3.5 7.5 10 4l6.5 3.5L10 11zM3.5 11 10 14.5 16.5 11',
  photo: 'M3.5 5h13v10h-13zM3.5 13l4-4 3 3 2-2 4 4',
  crop: 'M6 3v11h11M3 6h11v11',
  merge: 'M5 4v3a3 3 0 0 0 3 3h4M15 4v3a3 3 0 0 1-3 3M10 10v6',
  split: 'M10 4v6M10 10l-5 6M10 10l5 6',
  move: 'M4 10h12M12 6l4 4-4 4',
  pencil: 'M12.5 4.5l3 3-8 8H4.5v-3z',
  zoom: 'M8.5 14a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM12.5 12.5l4 4M8.5 6v5M6 8.5h5',
  send: 'M3.5 10 16.5 4l-4 12.5-3-5.5z',
  dot: 'M10 10v.1',
  grid: 'M3.5 3.5h13v13h-13zM7.8 3.5v13M12.2 3.5v13M3.5 7.8h13M3.5 12.2h13',
  level: 'M3 14h14M4.5 10.5l11-3.5M14 4.5v1.5M16.5 6.5H15',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  size = 16,
  className,
}: {
  name: IconName;
  size?: number;
  className?: string;
}): React.JSX.Element {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
