import {defineConfig} from '@playwright/test'
import base from './playwright.config'

/** Dedicated locale acceptance on an isolated build using the actual production configuration. */
export default defineConfig({
 ...base,
 testMatch:'**/i18n-*.spec.ts',
 testIgnore:[],
})
