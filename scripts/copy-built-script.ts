import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

async function main(): Promise<void> {
  const scriptPath = resolve("dist/kima-scraper.js");
  const script = await readFile(scriptPath, "utf8");

  const child = spawn("powershell", ["-NoProfile", "-Command", "Set-Clipboard"], {
    stdio: ["pipe", "inherit", "inherit"]
  });

  child.stdin.end(script);

  await new Promise<void>((resolvePromise, rejectPromise) => {
    child.on("error", rejectPromise);
    child.on("exit", (code) => {
      if (code) {
        rejectPromise(new Error(`Set-Clipboard exited with code ${code}`));
        return;
      }

      resolvePromise();
    });
  });

  console.log("Built dist/kima-scraper.js and copied it to clipboard.");
  console.log("Open https://kimatechalex.com, paste it in DevTools Console, and press Enter.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
