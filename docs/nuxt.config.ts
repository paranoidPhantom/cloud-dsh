export default defineNuxtConfig({
  extends: ['docus'],
  site: { name: 'cloud-dsh' },
  mcp: { enabled: false },
  robots: { robotsTxt: false },
  nitro: { prerender: { autoSubfolderIndex: true } },
})
