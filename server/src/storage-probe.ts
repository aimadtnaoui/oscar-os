// Temporary OSCAR-13 validation. No arbitrary paths, downloads or file picker.
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, unlink } from "node:fs/promises";
import { isAbsolute, join, resolve, sep } from "node:path";
import { Router, type Request } from "express";
import { page, client } from "./storage-probe-page.js";

const sizes = [6, 30, 50];
const MB = 1_000_000;
const marker = "marker.txt";
const filename = (size: number) => "sample-" + size + ".bin";

class InvalidSample extends Error {}

async function privateDirectory(path: string) {
  const stat = await lstat(path);
  if (
    !stat.isDirectory() ||
    stat.uid !== process.getuid?.() ||
    (stat.mode & 0o777) !== 0o700 ||
    (await realpath(path)) !== path
  )
    throw new Error("Unsafe directory");
}

async function inspect(directory: string, size: number) {
  const name = size ? filename(size) : marker;
  const bytes = size ? size * MB : 36;
  const file = await open(
    join(directory, name),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await file.stat();
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o777) !== 0o600 ||
      stat.size !== bytes
    )
      throw new InvalidSample();
    const hash = createHash("sha256");
    let read = 0;
    for await (const chunk of file.createReadStream({ autoClose: false })) {
      read += chunk.length;
      if (read > bytes) throw new InvalidSample();
      hash.update(chunk);
    }
    if (read !== bytes) throw new InvalidSample();
    return { name, bytes, sha256: hash.digest("hex") };
  } finally {
    await file.close();
  }
}

async function upload(req: Request, directory: string, size: number) {
  const started = performance.now();
  const baseline = process.memoryUsage.rss();
  let peak = baseline,
    written = 0;
  const hash = createHash("sha256");
  const path = join(directory, filename(size));
  // Exclusive creation also protects against another worker and a previous run.
  const file = await open(path, "wx", 0o600);
  try {
    try {
      for await (const chunk of req) {
        written += chunk.length;
        if (
          written > size * MB ||
          !Buffer.isBuffer(chunk) ||
          !chunk.every((byte) => byte === size)
        )
          throw new InvalidSample();
        hash.update(chunk);
        await file.writeFile(chunk);
        peak = Math.max(peak, process.memoryUsage.rss());
      }
      if (!req.complete || written !== size * MB) throw new InvalidSample();
      await file.sync();
    } finally {
      await file.close();
    }
  } catch (error) {
    // Only this request's exclusive, incomplete file. Never remove a pre-existing sample.
    await unlink(path);
    throw error;
  }
  const sample = await inspect(directory, size);
  if (sample.sha256 !== hash.digest("hex")) throw new InvalidSample();
  return {
    ...sample,
    serverMs: Math.round(performance.now() - started),
    rssRiseMB: (peak - baseline) / MB,
  };
}

export function storageProbe(
  root: string,
  origin: string,
  authorized: (req: Request) => Promise<boolean>,
) {
  const router = Router();
  const instance = randomUUID();
  let busy = false;
  router.use(async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (
      req.method === "POST" &&
      (req.get("origin") !== origin || req.get("x-oscar") !== "1")
    ) {
      res.sendStatus(403);
      return;
    }
    if (!(await authorized(req))) {
      res.sendStatus(401);
      return;
    }
    next();
  });
  router.get("/", (_req, res) => res.type("html").send(page));
  router.get("/client.js", (_req, res) => res.type("js").send(client));

  router.all(
    ["/start", "/upload/:size", "/verify", "/restore"],
    async (req, res) => {
      const checking = req.path === "/verify" || req.path === "/restore";
      if (req.method !== (checking ? "GET" : "POST"))
        return res.sendStatus(405);
      if (busy) return res.sendStatus(409);
      busy = true;
      try {
        if (
          !isAbsolute(root) ||
          resolve(root) !== root ||
          !root.endsWith("/private_storage/oscaros.store") ||
          root.startsWith(process.cwd() + sep) ||
          /\/(public_html|hbuilds)\//.test(root)
        )
          throw new Error("Invalid root");
        await privateDirectory(root);
        const directory = join(
          root,
          req.path === "/restore" ? "oscar13-restore" : "oscar13-probe",
        );
        if (req.path === "/start") {
          if (
            req.headers["transfer-encoding"] ||
            Number(req.headers["content-length"] ?? 0) !== 0
          )
            return res.sendStatus(400);
          await mkdir(directory, { mode: 0o700 });
          await privateDirectory(directory);
          const file = await open(join(directory, marker), "wx", 0o600);
          try {
            await file.writeFile(randomUUID());
            await file.sync();
          } finally {
            await file.close();
          }
        }
        await privateDirectory(directory);
        const identity = await inspect(directory, 0);
        if (req.path === "/start") return res.json({ instance, identity });
        if (checking) {
          const files = [];
          for (const size of sizes) {
            try {
              files.push(await inspect(directory, size));
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "ENOENT")
                throw error;
              files.push({ name: filename(size), missing: true });
            }
          }
          return res.json({ instance, identity, files });
        }
        const size = sizes.find((n) => String(n) === req.params.size);
        if (!size || req.get("content-length") !== String(size * MB))
          return res.sendStatus(413);
        if (
          req.get("content-type") !== "application/octet-stream" ||
          req.get("content-encoding") ||
          req.headers["transfer-encoding"]
        )
          return res.sendStatus(415);
        return res.json({
          instance,
          identity,
          sample: await upload(req, directory, size),
        });
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        const status =
          error instanceof InvalidSample
            ? 422
            : code === "EEXIST"
              ? 409
              : code === "ENOENT"
                ? 404
                : 500;
        if (!res.destroyed) res.status(status).json({ error: "PROBE_FAILED" });
      } finally {
        busy = false;
      }
    },
  );
  return router;
}
