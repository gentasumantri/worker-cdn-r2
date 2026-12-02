import { bindings, defineConfig } from "cf/config"

const fromShell = (name: string) => {
  const value = process.env[name]
  return value ? bindings.text(value) : undefined
}

const bucketName = process.env.R2_BUCKET
const publicPrefix = process.env.PUBLIC_PATH_PREFIX

export default defineConfig({
  worker: {
    name: process.env.WORKER_NAME || "worker-cdn-r2",
    compatibilityDate: "2025-01-01",
    entrypoint: "src/index.js",
    workersDev: false,
    previewUrls: false,
    env: {
      BUCKET: bucketName ? bindings.r2({ name: bucketName }) : undefined,
      PUBLIC_PATH_PREFIX: fromShell("PUBLIC_PATH_PREFIX"),
      PUBLIC_CACHE_TTL: fromShell("PUBLIC_CACHE_TTL"),
      SIGNING_KEY: publicPrefix === "*" ? undefined : bindings.secret(),
    },
    observability: {
      enabled: false,
      headSamplingRate: 1,
      logs: {
        enabled: true,
        headSamplingRate: 1,
        persist: true,
        // Captures full request URLs, including the HMAC `sig` query param on private paths.
        // Set to false if log access is broader than the token-replay window you accept.
        invocationLogs: true,
      },
      traces: {
        enabled: true,
        persist: true,
        headSamplingRate: 1,
      },
    },
  },
})
