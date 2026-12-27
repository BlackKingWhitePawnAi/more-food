import type { SectionId } from './navigation'

type IconName = SectionId | 'settings' | 'brand' | 'close'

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
    close: <path d="m6 6 12 12M18 6 6 18" />,
  } as const
  return <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>
}
