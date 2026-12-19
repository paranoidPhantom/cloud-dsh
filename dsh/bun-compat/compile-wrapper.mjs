const result = await Bun.build({
  entrypoints: ['/usr/local/lib/dsh-start.mjs'],
  compile: {
    outfile: '/usr/local/bin/dsh-start',
    aot: true,
  },
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
