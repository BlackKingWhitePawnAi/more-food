import type { SectionId } from './navigation'
import type { RecipeCategory } from '../domain/recipes'

export type IconName = SectionId | 'map' | 'back' | 'location' | 'favorite' | 'minimize' | 'operations' | 'settings' | 'brand' | 'close' | 'add' | 'minus' | 'check' | 'edit' | 'copy' | 'delete' | 'search' | 'info' | 'question' | 'error' | 'offline' | 'cloud-done' | 'download' | 'upload' | 'scanner' | 'camera' | 'chevron' | 'chevron-down' | 'repeat' | 'breakfast' | 'lunch' | 'dinner' | 'dessert' | 'snack' | 'sparkles' | 'bell' | 'share' | 'flash' | 'clock' | 'external-link' | 'more-vertical' | 'filter'

export const recipeCategoryIcons: Record<RecipeCategory, IconName> = {
  breakfast: 'breakfast', lunch: 'lunch', dinner: 'dinner', dessert: 'dessert', snack: 'snack',
}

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
    map: <path d="M3 6 9 3l6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15"/>,
    back: <path d="M19 12H5m7-7-7 7 7 7"/>,
    location: <><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/></>,
    favorite: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-3-5.5 3 1-6.2L3 9.6l6.2-.9L12 3Z"/>,
    analytics: <><path d="M4 3v17h17M8 16v-4m5 4V8m5 8V5" /></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4"/></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2m0-14-2 2M7 17l-2 2" /><circle cx="12" cy="12" r="7" /></>,
    brand: <><path d="M4 13h16c0 5-3 8-8 8s-8-3-8-8Zm8 0V4m0 5C7 9 5 6 5 3c4 0 7 2 7 6Zm0 0c5 0 7-3 7-6-4 0-7 2-7 6Z" /></>,
    add: <path d="M12 5v14M5 12h14" />,
    minus: <path d="M5 12h14" />,
    check: <path d="m5 12 4 4L19 6" />,
    edit: <><path d="m4 17-1 4 4-1L20 7l-4-4L4 17Z" /><path d="m13 6 4 4" /></>,
    'external-link': <><path d="M13 3h8v8m0-8L11 13"/><path d="M21 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6"/></>,
    'more-vertical': <><circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/></>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    share: <><circle cx="6" cy="12" r="3"/><circle cx="18" cy="5" r="3"/><circle cx="18" cy="19" r="3"/><path d="m9 10.5 6-4m-6 7 6 4"/></>,
    copy: <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></>,
    delete: <><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" /></>,
    search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6m0-10v.2" /></>,
    question: <><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-1 .8-1.5 1.3-1.5 2.5m0 3v.2"/></>,
    error: <><circle cx="12" cy="12" r="9" /><path d="M12 7v6m0 4v.2" /></>,
    offline: <><path d="M3 8a14 14 0 0 1 18 0M6 12a9 9 0 0 1 12 0M9 16a4.5 4.5 0 0 1 6 0M3 3l18 18" /><circle cx="12" cy="20" r=".7" /></>,
    'cloud-done': <><path d="M5 18a4 4 0 0 1-1-8 7 7 0 0 1 13-2 5 5 0 0 1 2 10" /><path d="m9 15 3 3 6-6" /></>,
    download: <><path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4" /></>,
    upload: <><path d="M12 15V3M7 8l5-5 5 5M4 17v4h16v-4" /></>,
    scanner: <><path d="M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5M3 12h18M8 7v3m4-3v3m4-3v3m-8 4v3m4-3v3m4-3v3" /></>,
    camera: <><path d="M3 7h5l2-3h4l2 3h5v13H3Z" /><circle cx="12" cy="13" r="4" /></>,
    flash: <path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z"/>,
    chevron: <path d="m9 5 7 7-7 7" />,
    filter: <><path d="M4 7h16M7 12h10M10 17h4"/><circle cx="8" cy="7" r="2"/><circle cx="16" cy="12" r="2"/></>,
    'chevron-down': <path d="m5 9 7 7 7-7" />,
    repeat: <><path d="M4 9h13l-3-3m3 3-3 3M20 15H7l3 3m-3-3 3-3" /></>,
    breakfast: <><path d="M5 15h14M3 19h18M7 15a5 5 0 0 1 10 0M12 3v3M4.2 7.2l2.2 2.2m13.4-2.2-2.2 2.2M2 13h3m14 0h3" /></>,
    lunch: <><path d="M3 12h18c0 4.5-3.2 8-9 8s-9-3.5-9-8ZM9 4c-2 2 2 3 0 5m6-5c-2 2 2 3 0 5M9 20h6" /></>,
    dinner: <><path d="M17.7 15.8A8 8 0 0 1 8.2 6.3 8.5 8.5 0 1 0 17.7 15.8ZM18 3v5m-2.5-2.5h5" /></>,
    dessert: <><path d="M5 11h14l-3 9H8l-3-9Zm1.5 0a4 4 0 0 1 2.7-5.2L12 3l2.8 2.8a4 4 0 0 1 2.7 5.2M10 14l1 4m3-4-1 4" /></>,
    snack: <><path d="M12 8C9 5 4 7 4 12c0 4 2.5 8 5.5 8 1 0 1.8-.5 2.5-.5s1.5.5 2.5.5c3 0 5.5-4 5.5-8 0-5-5-7-8-4Zm0 0c0-3 1.8-5 4.5-5-.3 2.5-1.5 4-4.5 5Z" /></>,
    sparkles: <><path d="m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5L12 2ZM20 2v4m-2-2h4"/></>,
    minimize: <path d="M5 17h14"/>,
    operations: <><rect x="4" y="7" width="16" height="13" rx="3"/><path d="M8 7V4h8v3M8 12h8m-8 4h5"/></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
  } as const
  return <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="var(--stroke-icon)" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>
}
