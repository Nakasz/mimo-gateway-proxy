---
name: mimo-gateway-proxy
description: Instalasi, menjalankan, dan integrasi mimo-gateway-proxy. Gunakan skill ini ketika ingin akses gratis tanpa API key ke model Xiaomi MiMo (mimo-v2.5-pro, mimo-v2-flash, dll) dari klien/SDK yang kompatibel OpenAI.
---

# mimo-gateway-proxy — panduan instalasi & integrasi

Proxy Node.js tanpa dependensi yang meneruskan request dari klien lokal ke
gateway gratis `https://opengateway.gitlawb.com/v1/xiaomi-mimo` dan
mengeksposnya sebagai REST API kompatibel OpenAI di `http://localhost:19911/v1`.

Gunakan ketika:
- Ingin mengakses model Xiaomi MiMo dari tool yang membutuhkan format OpenAI
  (Cline, Continue, Cursor, OpenAI SDK, atau klien lainnya).
- Tool memaksa mengisi API key — proxy ini menerima string apapun karena
  upstream tidak memerlukan autentikasi.
- Tool tidak mengenali field `reasoning_content` — aktifkan `GABUNG_REASONING=1`
  untuk menggabungkannya ke dalam `<think>...</think>` di field `content`.

## 1. Persyaratan

- Node.js ≥ 18 (menggunakan `fetch` bawaan). Cek dengan `node -v`.
- Port `19911` tersedia (atau pilih port lain via `PORT=...`).
- Akses HTTPS keluar ke `opengateway.gitlawb.com`.

## 2. Instalasi

### A. Jalankan langsung (untuk testing)

```bash
cd /path/ke/mimo-gateway-proxy
node proxy.mjs
```

### B. Install sebagai CLI global

```bash
cd /path/ke/mimo-gateway-proxy
npm install -g .
# sekarang bisa dipanggil dari mana saja
mimo-gateway-proxy
```

### C. Daemon via systemd (server Linux)

```bash
sudo tee /etc/systemd/system/mimo-gateway-proxy.service >/dev/null <<'UNIT'
[Unit]
Description=Proxy lokal untuk Xiaomi MiMo (gratis, tanpa auth)
After=network-online.target

[Service]
Type=simple
ExecStart=/usr/bin/node /opt/mimo-gateway-proxy/proxy.mjs
Environment=PORT=19911
Restart=on-failure
User=nobody

[Install]
WantedBy=multi-user.target
UNIT

sudo mkdir -p /opt/mimo-gateway-proxy
sudo cp proxy.mjs /opt/mimo-gateway-proxy/
sudo systemctl daemon-reload
sudo systemctl enable --now mimo-gateway-proxy
sudo systemctl status mimo-gateway-proxy
```

## 3. Verifikasi

```bash
# cek status
curl -s http://localhost:19911/status
# -> {"aktif":true,"upstream":"https://opengateway.gitlawb.com/v1/xiaomi-mimo",...}

# daftar model
curl -s http://localhost:19911/v1/models | head -c 400

# chat completion non-streaming
curl -s http://localhost:19911/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"mimo-v2.5-pro","messages":[{"role":"user","content":"Halo"}],"max_tokens":20}'

# chat completion streaming
curl -sN http://localhost:19911/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"mimo-v2.5-pro","messages":[{"role":"user","content":"2+2?"}],"stream":true,"max_tokens":80}'
```

Jika respons JSON/SSE valid, proxy siap digunakan.

## 4. Variabel Lingkungan

| Variabel | Default | Keterangan |
|----------|---------|------------|
| `PORT` | `19911` | Port TCP untuk listen |
| `UPSTREAM_URL` | `https://opengateway.gitlawb.com/v1/xiaomi-mimo` | URL upstream gateway |
| `GABUNG_REASONING` | `0` | Jika `1`, gabungkan `reasoning_content` ke `content` sebagai `<think>...</think>` |
| `BUANG_KEEPALIVE` | `1` | Buang chunk `delta:{}` kosong dari upstream. Set `0` jika klien membutuhkannya |
| `VERBOSE` | `0` | Log setiap request ke stderr |

## 5. Integrasi dengan Klien OpenAI-Compatible

Di klien manapun yang mendukung provider custom/OpenAI-compatible, isi:

| Field | Nilai |
|-------|-------|
| Tipe provider | OpenAI-compatible |
| Base URL | `http://localhost:19911/v1` |
| API Key | `none` (atau string apapun — diperlukan karena kebanyakan UI memaksa) |
| Model default | `mimo-v2.5-pro` (atau model `mimo-*` lain dari `/v1/models`) |

Jika klien di mesin lain, arahkan ke `http://<host>:19911/v1` dan pastikan
port terbuka.

### Contoh OpenAI SDK

```js
import OpenAI from "openai";

const klien = new OpenAI({
  baseURL: "http://localhost:19911/v1",
  apiKey: "none",
});

const hasil = await klien.chat.completions.create({
  model: "mimo-v2.5-pro",
  messages: [{ role: "user", content: "Halo" }],
});
console.log(hasil.choices[0].message.content);
```

## 6. Mode Reasoning

Model MiMo mengembalikan proses berpikir di field `delta.reasoning_content`
(konvensi DeepSeek/MiMo), bukan di dalam `content`. Proxy meneruskan field ini
apa adanya secara default.

Jika klien error atau tidak menampilkan reasoning, jalankan dengan:

```bash
GABUNG_REASONING=1 node proxy.mjs
```

Teks reasoning akan digabungkan ke `content` sebagai blok `<think>...</think>`.

## 7. Troubleshooting

| Gejala | Solusi |
|--------|--------|
| `400 Param Incorrect` dari upstream | Route `/v1/xiaomi-mimo` hanya menerima model `mimo-*`. Gunakan `mimo-v2.5-pro` dll. |
| Klien crash karena chunk kosong | Pastikan `BUANG_KEEPALIVE` tidak di-set ke `0` |
| `EADDRINUSE :::19911` | Port sudah terpakai, ganti: `PORT=29911 node proxy.mjs` |
| Streaming hang di browser | Pastikan reverse proxy/CDN tidak buffer SSE. Proxy sudah set `X-Accel-Buffering: no` |
| Reasoning tidak muncul di UI | Set `GABUNG_REASONING=1`, atau pastikan menggunakan model `mimo-v2.5-pro` |
| `model is required` | Pastikan body POST mengandung `"model": "mimo-v2.5-pro"` |

## 8. Update & Uninstall

```bash
# update: pull terbaru lalu restart
sudo systemctl restart mimo-gateway-proxy

# uninstall (systemd)
sudo systemctl disable --now mimo-gateway-proxy
sudo rm /etc/systemd/system/mimo-gateway-proxy.service
sudo rm -rf /opt/mimo-gateway-proxy

# uninstall (npm global)
npm uninstall -g mimo-gateway-proxy
```
