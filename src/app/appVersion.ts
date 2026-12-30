import packageInfo from '../../package.json'

// The running shell embeds this value at build time, including cold/offline
// launches. Never display the waiting worker's build as the active app.
export const APP_VERSION=packageInfo.version
