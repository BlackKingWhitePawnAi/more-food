import {defineConfig} from '@playwright/test'
import base from './playwright.config'

/** Dedicated preview build only; never runs against or deploys the normal production artefact. */
export default defineConfig({
 ...base,
 testMatch:['**/i18n-preview.spec.ts','**/i18n-saved-starter.spec.ts'],
 testIgnore:[],
})
