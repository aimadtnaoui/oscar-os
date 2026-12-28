import { argon2id } from "hash-wasm";

// Version 1. Isolate WASM and its working memory from the page; one worker per unlock.
self.onmessage = async ({
  data: { password, salt },
}: MessageEvent<{ password: string; salt: Uint8Array }>) => {
  try {
    const bytes = await argon2id({
      password,
      salt,
      iterations: 3,
      memorySize: 65536,
      parallelism: 1,
      hashLength: 32,
      outputType: "binary",
    });
    self.postMessage(bytes);
    bytes.fill(0);
  } catch {
    self.postMessage(null);
  }
};
