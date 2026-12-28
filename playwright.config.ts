import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir:'tests/browser',
  timeout:85_000,
  expect:{timeout:10_000},
  workers:1,
  retries:0,
  use:{
    baseURL:'http://127.0.0.1:4167',
    browserName:'chromium',
    launchOptions:{
      ...(process.env.SPENDFOLIO_CHROMIUM?{executablePath:process.env.SPENDFOLIO_CHROMIUM}:{}),
      args:['--disable-dev-shm-usage'],
    },
    trace:'retain-on-failure',
  },
  webServer:{command:'node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4167 --strictPort',url:'http://127.0.0.1:4167',reuseExistingServer:!process.env.CI,timeout:30000},
})
