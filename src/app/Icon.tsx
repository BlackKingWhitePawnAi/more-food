import type { SectionId } from './navigation'

export type IconName = SectionId | 'settings' | 'brand' | 'close' | 'add' | 'check' | 'edit' | 'delete' | 'search' | 'info' | 'error' | 'offline' | 'cloud-done' | 'download' | 'upload' | 'scanner' | 'camera' | 'chevron' | 'repeat'

interface IconProps {
  name: IconName
  size?: number
}

export function Icon({ name, size = 24 }: IconProps) {
  const paths = {
    'meal-plan': <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 10h18m-13 5h2m4 0h2m-8 3h2" /></>,
    shopping: <><path d="M3 4h2l2.4 11h11.3l2.2-8H6" /><circle cx="9" cy="20" r="1" /><circle cx="18" cy="20" r="1" /></>,
    recipes: <><path d="M5 4h11a3 3 0 0 1 3 3v13H7a2 2 0 0 1-2-2V4Zm0 13h14M9 8h6m-6 4h5" /></>,
    products: <><path d="m3 8 9-5 9 5-9 5-9-5Zm0 0v9l9 5 9-5V8m-9 5v9M7.5 5.5l9 5" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2m0-14-2 2M7 17l-2 2" /><circle cx="12" cy="12" r="7" /></>,
    brand: <><path d="M4 13h16c0 5-3 8-8 8s-8-3-8-8Zm8 0V4m0 5C7 9 5 6 5 3c4 0 7 2 7 6Zm0 0c5 0 7-3 7-6-4 0-7 2-7 6Z" /></>,
    add: <path d="M12 5v14M5 12h14" />,
    check: <path d="m5 12 4 4L19 6" />,
    edit: <><path d="m4 17-1 4 4-1L20 7l-4-4L4 17Z" /><path d="m13 6 4 4" /></>,
    delete: <><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" /></>,
    search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6m0-10v.2" /></>,
    error: <><circle cx="12" cy="12" r="9" /><path d="M12 7v6m0 4v.2" /></>,
    offline: <><path d="M3 8a14 14 0 0 1 18 0M6 12a9 9 0 0 1 12 0M9 16a4.5 4.5 0 0 1 6 0M3 3l18 18" /><circle cx="12" cy="20" r=".7" /></>,
    'cloud-done': <><path d="M5 18a4 4 0 0 1-1-8 7 7 0 0 1 13-2 5 5 0 0 1 2 10" /><path d="m9 15 3 3 6-6" /></>,
    download: <><path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4" /></>,
    upload: <><path d="M12 15V3M7 8l5-5 5 5M4 17v4h16v-4" /></>,
    scanner: <><path d="M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5M3 12h18M8 7v3m4-3v3m4-3v3m-8 4v3m4-3v3m4-3v3" /></>,
    camera: <><path d="M3 7h5l2-3h4l2 3h5v13H3Z" /><circle cx="12" cy="13" r="4" /></>,
    chevron: <path d="m9 5 7 7-7 7" />,
    repeat: <><path d="M4 9h13l-3-3m3 3-3 3M20 15H7l3 3m-3-3 3-3" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
  } as const
  return <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>
}
