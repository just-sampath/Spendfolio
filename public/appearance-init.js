// Apply the non-financial appearance preference before paint, without inline script.
// Keep the preference and status-bar colors aligned with src/ui/shared/device/appearance.ts.
(() => {
  let saved
  try {
    saved = localStorage.getItem('spendfolio-ui-appearance')
  } catch {
    // When browser storage is unavailable, follow the system colors.
  }
  if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved
  const dark = saved === 'dark' || (saved !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#11181c' : '#e7ebea')
})()
