#!/usr/bin/env node
// mimo-gateway-proxy
// ============================================================================
// Proxy lokal tanpa dependensi eksternal untuk mengakses model Xiaomi MiMo
// secara gratis melalui Gitlawb OpenGateway. Kompatibel dengan semua klien
// yang mendukung format API OpenAI.
//
// Jalankan:
//   node proxy.mjs
//
// Lalu arahkan klien ke:
//   http://localhost:19911/v1
//
// Endpoint tersedia:
//   GET  /v1/models             -> daftar model dari upstream
//   POST /v1/chat/completions   -> proxy ke upstream (streaming didukung)
//   GET  /status                -> cek kesehatan proxy
//
// Variabel lingkungan (semua opsional):
//   PORT               default 19911
//   UPSTREAM_URL       default https://opengateway.gitlawb.com/v1/xiaomi-mimo
//   GABUNG_REASONING   "1" -> gabungkan reasoning_content ke dalam content
//                      sebagai blok <think>...</think>
//   BUANG_KEEPALIVE    "1" (default) -> buang chunk keepalive kosong
//   VERBOSE            "1" -> log detail ke stderr
// ============================================================================

import { createServer } from "node:http";
import { URL } from "node:url";

// Konfigurasi dari environment
const PORTA = Number(process.env.PORT || 19911);
const URL_UPSTREAM = (process.env.UPSTREAM_URL || "https://opengateway.gitlawb.com/v1/xiaomi-mimo").replace(/\/$/, "");
const GABUNG_REASONING = process.env.GABUNG_REASONING === "1";
const BUANG_KEEPALIVE = process.env.BUANG_KEEPALIVE !== "0";
const VERBOSE = process.env.VERBOSE === "1";

// Daftar model fallback kalau upstream tidak merespons
const DAFTAR_MODEL = [
  "mimo-v2.5-pro",
  "mimo-v2.5",
  "mimo-v2-pro",
  "mimo-v2-omni",
  "mimo-v2-flash",
];

const catat = (...args) => VERBOSE && console.error("[proxy]", new Date().toISOString(), ...args);

// Header CORS untuk akses dari browser
function headerCors(tambahan = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Api-Key, api-key",
    ...tambahan,
  };
}

// Kirim respons JSON
function kirimJson(res, kode, data) {
  const isi = JSON.stringify(data);
  res.writeHead(kode, headerCors({
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(isi),
  }));
  res.end(isi);
}

// Baca seluruh body request
async function bacaBody(req) {
  const potongan = [];
  for await (const bagian of req) potongan.push(bagian);
  return Buffer.concat(potongan).toString("utf8");
}

// Proses reasoning_content pada respons non-streaming
function prosesReasoningBiasa(obj) {
  if (!GABUNG_REASONING || !obj || !Array.isArray(obj.choices)) return obj;
  for (const pilihan of obj.choices) {
    const pesan = pilihan?.message;
    if (pesan && typeof pesan.reasoning_content === "string" && pesan.reasoning_content.length > 0) {
      const awalan = `<think>\n${pesan.reasoning_content}\n</think>\n\n`;
      pesan.content = awalan + (pesan.content ?? "");
      delete pesan.reasoning_content;
    }
  }
  return obj;
}

// Proses reasoning_content pada setiap baris SSE streaming
function prosesBarisStream(baris) {
  if (!baris.startsWith("data:")) return baris;
  const muatan = baris.slice(5).trim();
  if (!muatan || muatan === "[DONE]") return baris;

  let obj;
  try { obj = JSON.parse(muatan); } catch { return baris; }

  // Buang chunk keepalive kosong
  if (BUANG_KEEPALIVE && Array.isArray(obj.choices) && obj.choices.length > 0) {
    const semuaKosong = obj.choices.every((c) => {
      const d = c?.delta;
      if (!d) return true;
      return !d.content && !d.reasoning_content && !d.role && !d.tool_calls && !c.finish_reason;
    });
    if (semuaKosong) return null;
  }

  // Gabungkan reasoning ke content jika diaktifkan
  if (GABUNG_REASONING && Array.isArray(obj.choices)) {
    for (const pilihan of obj.choices) {
      const d = pilihan?.delta;
      if (!d) continue;
      if (typeof d.reasoning_content === "string" && d.reasoning_content.length > 0) {
        d.content = (d.content || "") + d.reasoning_content;
        delete d.reasoning_content;
      }
    }
    return "data: " + JSON.stringify(obj);
  }

  return baris;
}

// Handler utama
const server = createServer(async (req, res) => {
  try {
    // Tangani preflight CORS
    if (req.method === "OPTIONS") {
      res.writeHead(204, headerCors());
      return res.end();
    }

    const url = new URL(req.url, `http://${req.headers.host}`);
    catat(req.method, url.pathname);

    // Endpoint status/kesehatan
    if (url.pathname === "/" || url.pathname === "/status") {
      return kirimJson(res, 200, {
        aktif: true,
        upstream: URL_UPSTREAM,
        port: PORTA,
        gabung_reasoning: GABUNG_REASONING,
        buang_keepalive: BUANG_KEEPALIVE,
      });
    }

    // GET /v1/models — ambil daftar model dari upstream
    if (req.method === "GET" && (url.pathname === "/v1/models" || url.pathname === "/models")) {
      try {
        const resp = await fetch(`${URL_UPSTREAM}/models`, {
          signal: AbortSignal.timeout(10000),
        });
        const teks = await resp.text();
        res.writeHead(resp.status, headerCors({
          "Content-Type": resp.headers.get("content-type") || "application/json",
        }));
        return res.end(teks);
      } catch (err) {
        catat("gagal ambil model dari upstream:", err.message);
        return kirimJson(res, 200, {
          object: "list",
          data: DAFTAR_MODEL.map((id) => ({ id, object: "model", owned_by: "xiaomi" })),
        });
      }
    }

    // POST /v1/chat/completions — proxy ke upstream
    if (req.method === "POST" && (url.pathname === "/v1/chat/completions" || url.pathname === "/chat/completions")) {
      const mentah = await bacaBody(req);
      let body;
      try {
        body = JSON.parse(mentah);
      } catch {
        return kirimJson(res, 400, {
          error: { message: "Body JSON tidak valid", type: "invalid_request" },
        });
      }

      if (!body.model) {
        return kirimJson(res, 400, {
          error: { message: "Field `model` wajib diisi", type: "invalid_request" },
        });
      }

      const streaming = !!body.stream;

      // Kirim ke upstream
      let upstream;
      try {
        upstream = await fetch(`${URL_UPSTREAM}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Accept": streaming ? "text/event-stream" : "application/json",
            "Accept-Encoding": "identity",
          },
          body: JSON.stringify(body),
        });
      } catch (err) {
        return kirimJson(res, 502, {
          error: { message: `Gagal menghubungi upstream: ${err.message}`, type: "upstream_error" },
        });
      }

      // Respons non-streaming
      if (!streaming) {
        const teks = await upstream.text();
        const tipeKonten = upstream.headers.get("content-type") || "application/json";
        if (tipeKonten.includes("application/json")) {
          try {
            const obj = JSON.parse(teks);
            const hasil = prosesReasoningBiasa(obj);
            const hasilStr = JSON.stringify(hasil);
            res.writeHead(upstream.status, headerCors({
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(hasilStr),
            }));
            return res.end(hasilStr);
          } catch {
            res.writeHead(upstream.status, headerCors({ "Content-Type": tipeKonten }));
            return res.end(teks);
          }
        }
        res.writeHead(upstream.status, headerCors({ "Content-Type": tipeKonten }));
        return res.end(teks);
      }

      // Respons streaming — teruskan baris per baris
      if (!upstream.body) {
        return kirimJson(res, 502, {
          error: { message: "Upstream tidak mengembalikan body", type: "upstream_error" },
        });
      }

      res.writeHead(upstream.status, headerCors({
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
      }));

      const pembaca = upstream.body.getReader();
      const dekoder = new TextDecoder();
      let buffer = "";

      try {
        while (true) {
          const { value, done } = await pembaca.read();
          if (done) break;
          buffer += dekoder.decode(value, { stream: true });

          let posisi;
          while ((posisi = buffer.indexOf("\n")) !== -1) {
            const baris = buffer.slice(0, posisi);
            buffer = buffer.slice(posisi + 1);
            if (baris === "") {
              res.write("\n");
              continue;
            }
            const hasil = prosesBarisStream(baris);
            if (hasil === null) continue;
            res.write(hasil + "\n");
          }
        }
        // Sisa buffer
        if (buffer.length > 0) {
          const hasil = prosesBarisStream(buffer);
          if (hasil !== null) res.write(hasil);
        }
      } catch (err) {
        catat("error streaming:", err.message);
      } finally {
        res.end();
      }
      return;
    }

    // Route tidak ditemukan
    return kirimJson(res, 404, {
      error: {
        message: `Tidak ada route untuk ${req.method} ${url.pathname}`,
        tersedia: ["GET /status", "GET /v1/models", "POST /v1/chat/completions"],
        type: "not_found",
      },
    });
  } catch (err) {
    catat("error handler:", err.stack || err.message);
    try {
      kirimJson(res, 500, { error: { message: err.message, type: "internal_error" } });
    } catch {}
  }
});

server.listen(PORTA, () => {
  console.log(`mimo-gateway-proxy v1.0.0`);
  console.log(`  port     : ${PORTA}`);
  console.log(`  upstream : ${URL_UPSTREAM}`);
  console.log(`  models   : GET  http://localhost:${PORTA}/v1/models`);
  console.log(`  chat     : POST http://localhost:${PORTA}/v1/chat/completions`);
  console.log(`  opsi     : gabung_reasoning=${GABUNG_REASONING}  buang_keepalive=${BUANG_KEEPALIVE}`);
  console.log(`  arahkan klien OpenAI-compatible ke http://localhost:${PORTA}/v1`);
});
