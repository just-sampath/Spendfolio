import { defineConfig } from '@playwright/test'
const port=process.env.SPENDFOLIO_PREVIEW_PORT??'4167'
const baseURL='http://127.0.0.1:'+port
export default defineConfig({
  testDir:'tests/browser',
  timeout:85_000,
  expect:{timeout:10_000},
  workers:1,
  retries:0,
  use:{
    baseURL,
    browserName:'chromium',
    launchOptions:{
      ...(process.env.SPENDFOLIO_CHROMIUM?{executablePath:process.env.SPENDFOLIO_CHROMIUM}:{}),
      args:['--disable-dev-shm-usage'],
    },
    trace:'retain-on-failure',
  },
  webServer:{command:'node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port '+port+' --strictPort',url:baseURL,reuseExistingServer:!process.env.CI,timeout:30000},
})
