// Build the Mac (Apple Silicon + Intel) and Windows apps into ../dist.  Usage: node build/pack.js [darwin|win32]
const path = require("path");
const { createRequire } = require("module");
const ROOT = path.resolve(__dirname, "..");
const APP = path.join(ROOT, "app");
const rq = createRequire(path.join(APP, "package.json"));
const { pathToFileURL } = require("url");
(async () => {
  const { packager } = await import(pathToFileURL(path.join(APP, "node_modules/@electron/packager/dist/index.js")).href);
  const common = { dir: APP, name: "teamdot", out: path.join(ROOT, "dist"), overwrite: true, asar: true,
    appBundleId: "app.teamdot.desktop", appCategoryType: "public.app-category.productivity", appCopyright: "teamdot",
    ignore: [/^\/node_modules\/(?!$)/, /^\/test/], electronVersion: rq("electron/package.json").version };
  const only = process.argv[2];
  for (const [platform, arch] of [["darwin", "arm64"], ["darwin", "x64"], ["win32", "x64"]].filter(([p]) => !only || p === only)) {
    const out = await packager({ ...common, platform, arch, icon: platform === "darwin" ? path.join(__dirname, "icon.icns") : path.join(__dirname, "icon.ico"),
      ...(platform === "win32" ? { win32metadata: { CompanyName: "teamdot", ProductName: "teamdot", FileDescription: "teamdot" } } : {}) });
    // packager can't set the .exe icon on Linux without Wine; do it in pure JS
    if (platform === "win32") require("child_process").execFileSync("node", [path.join(__dirname, "win-icon.mjs"), `${out[0]}/teamdot.exe`, path.join(__dirname, "icon.ico"), rq("./package.json").version], { stdio: "inherit" });
    console.log(out);
  }
})().catch((e) => { console.error(e); process.exit(1); });
