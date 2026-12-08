import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { get } from "node:http";
import { createRequire } from "node:module";
import { isIP } from "node:net";
import { parseEnv } from "node:util";

const localGateway = "http://127.0.0.1:54321";
const appHost = "127.0.0.1";
const appPort = "3001";
const require = createRequire(import.meta.url);

function readProfile(name) {
  try {
    return parseEnv(readFileSync(new URL(`../${name}`, import.meta.url), "utf8"));
  } catch {
    throw new Error(`Could not read ${name}. Set it up from ${name}.example.`);
  }
}

function isPublishableKey(key) {
  if (/^sb_publishable_[A-Za-z0-9_-]{16,}$/.test(key)) return true;
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key)) return false;
  try {
    const payload = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8"));
    return payload?.role === "anon";
  } catch {
    return false;
  }
}

function isApprovedHostedOrigin(value, expected) {
  if (value !== expected) return false;
  try {
    const parsed = new URL(value);
    const host = parsed.hostname;
    return parsed.protocol === "https:" && parsed.origin === value
      && host.includes(".") && !isIP(host) && !host.endsWith(".localhost")
      && !host.endsWith(".local") && !host.endsWith(".");
  } catch {
    return false;
  }
}

async function checkLocalGateway(key) {
  const ready = await new Promise((resolve, reject) => {
    get(`${localGateway}/auth/v1/settings`, {
      agent: false,
      headers: { apikey: key },
      signal: AbortSignal.timeout(3000),
    }, (response) => {
      if (response.statusCode !== 200 || !response.headers["content-type"]?.includes("application/json")) {
        response.resume();
        resolve(false);
        return;
      }
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
        if (body.length > 32_768) response.destroy(new Error("Unexpected Auth settings response."));
      });
      response.on("error", reject);
      response.on("end", () => {
        try {
          const settings = JSON.parse(body);
          resolve(typeof settings?.disable_signup === "boolean" && settings.external !== null
            && typeof settings.external === "object");
        } catch {
          resolve(false);
        }
      });
    }).on("error", reject);
  }).catch(() => {
    throw new Error("Local Supabase is unavailable. Start the isolated local stack and try again.");
  });
  if (!ready) {
    throw new Error("The local gateway did not accept the publishable key or Auth is not ready.");
  }
}

async function main(args) {
  if (args.some((arg) => arg !== "--hosted" && arg !== "--ai")
      || new Set(args).size !== args.length) {
    throw new Error("Usage: npm run dev [-- --ai] or npm run dev:hosted [-- --ai].");
  }

  const hosted = args.includes("--hosted");
  const ai = args.includes("--ai");
  const mode = hosted ? "hosted" : "local";
  const profile = readProfile(`.env.glovebox.${mode}`);
  const url = profile.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const key = profile.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ?? "";
  if (hosted ? !isApprovedHostedOrigin(url, profile.GLOVEBOX_EXPECTED_HOSTED_ORIGIN?.trim()) : url !== localGateway) {
    throw new Error(hosted
      ? "Hosted Supabase must match the explicitly configured HTTPS origin."
      : `Local Supabase URL must be exactly ${localGateway}.`);
  }
  if (!isPublishableKey(key)) {
    throw new Error("Set a Supabase publishable key or legacy anon key in the selected profile.");
  }
  const openAiKey = ai ? profile.OPENAI_API_KEY?.trim() : "";
  if (ai && !openAiKey) throw new Error("AI testing requires an OpenAI key in the selected profile.");
  if (!hosted) await checkLocalGateway(key);

  // Define the app's variables, including empty values, before Next.js loads dotenv files.
  const settings = {
    NODE_ENV: "development",
    GLOVEBOX_DEV_MODE: mode,
    NEXT_PUBLIC_SUPABASE_URL: url,
    SUPABASE_URL: url,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: key,
    SUPABASE_PUBLISHABLE_KEY: key,
    SUPABASE_ANON_KEY: key,
    NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "",
    NEXT_PUBLIC_SUPABASE_SECRET_KEY: "",
    SUPABASE_SERVICE_ROLE_KEY: "",
    SUPABASE_SECRET_KEY: "",
    OPENAI_API_KEY: openAiKey,
    OPENAI_BASE_URL: "https://api.openai.com/v1",
    OPENAI_ADMIN_KEY: "",
    OPENAI_ORG_ID: "",
    OPENAI_PROJECT_ID: "",
    OPENAI_WEBHOOK_SECRET: "",
  };
  // Windows treats environment names case-insensitively.
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !Object.hasOwn(settings, name.toUpperCase())),
  );

  console.log(`[${hosted ? "HOSTED SUPABASE / REAL DATA" : "LOCAL SUPABASE"}] http://${appHost}:${appPort} | AI ${ai ? "enabled" : "disabled"}`);
  const child = spawn(process.execPath, [
    require.resolve("next/dist/bin/next"),
    "dev", "--hostname", appHost, "--port", appPort,
  ], { cwd: new URL("../", import.meta.url), env: { ...inherited, ...settings }, stdio: "inherit" });
  child.once("error", () => {
    console.error("Could not launch the development server.");
    process.exitCode = 1;
  });
  child.once("exit", (code, signal) => {
    process.exitCode = code ?? (signal === "SIGINT" || signal === "SIGTERM" ? 0 : 1);
  });
  process.once("SIGINT", () => child.kill("SIGINT"));
  process.once("SIGTERM", () => child.kill("SIGTERM"));
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
