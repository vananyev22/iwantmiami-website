import { build } from "esbuild";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const outdir = await mkdtemp(path.join(tmpdir(), "iwm-bundle-"));
const names = ["availability", "quote", "inquiry", "reviews", "config"];
try {
  for (const name of names) {
    await build({
      entryPoints: [`netlify/functions/${name}.mts`],
      bundle: true,
      format: "esm",
      platform: "node",
      outfile: path.join(outdir, `${name}.js`),
      external: ["@netlify/blobs", "@netlify/functions"],
      logLevel: "silent",
    });
  }
  const quote = await readFile(path.join(outdir, "quote.js"), "utf8");
  if (!quote.includes("https://booking.guesty.com")) {
    throw new Error("Quote bundle did not include the Guesty host.");
  }
  if (!quote.includes("/api/reservations/quotes")) {
    throw new Error("Quote bundle did not include the quote path.");
  }
  if (!quote.includes("6ad2dbc52015c00012f91eaf") || !quote.includes("6aa042bac6d5600013646839")) {
    throw new Error("Quote bundle did not include both listing ids.");
  }
  if (/requin/i.test(quote)) throw new Error("Bundle contains a private account name.");
  const inquiry = await readFile(path.join(outdir, "inquiry.js"), "utf8");
  if (!inquiry.includes("/inquiry")) throw new Error("Inquiry bundle is missing the inquiry path.");
} finally {
  await rm(outdir, { recursive: true, force: true });
}
