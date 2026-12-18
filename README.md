# modelBooru

Local-network app to download and keep AI models: Hugging Face, ModelScope, Civitai, direct links, torrents, character cards and lorebooks.

- **app**: SvelteKit on Bun. UI, API, SSE progress, SQLite.
- **aria2**: does every download (HTTP and BitTorrent), checks sha256.

## Run

```sh
cp .env.example .env   # set ARIA2_SECRET, optional HF_TOKEN / CIVITAI_TOKEN, MODELS_DIR
docker compose up -d --build
```

Open `http://<server>:3000`. No login: anyone on the network can add and delete models.

`MODELS_DIR` can be an NFS/SMB mount. Keep `DB_DIR` on a local disk (SQLite over NFS is unsafe).
Torrents need port 6881 (TCP and UDP) open.

## Deploy

`./push.sh` copies the project to `asuka:/volume1/configs/modelbooru` (the `asuka` ssh alias) (tar over ssh; `HOST`, `DIR` to change)
and runs `docker compose up -d --build` there. It never touches `data/`, `models/` and `.env` on the server:
put `ARIA2_SECRET=...` (and `MODELS_DIR=` for a NAS mount, tokens, `PORT`) in that `.env`.

## Develop

```sh
bun install
bun run dev      # needs aria2 with RPC on localhost:6800 (ARIA2_SECRET, ARIA2_URL); WEBSEED_URL=http://localhost:5173 for torrent web seeds
bun run test
bun run check
```

## Layout

Everything is stored as `MODELS_DIR/<kind>/<series>/<family>/<variant>/`, for example
`model/gemma/gemma-3-12b-it/bartowski__google_gemma-3-12b-it-GGUF/` or `lora/sdxl/sdxl_1.0/<name-version>/`.

- **kind**: model, lora, vae, embedding, controlnet, upscaler, character, lorebook, other.
- **series**: the line of families, e.g. `qwen` for `qwen3-0.6b`. Guessed from the letters at the start of
  `base_model` (else the family), so a finetune with its own name joins its base. Fix it by hand when the guess is wrong.
- **family**: all quants and formats of one model share it (from `base_model` or the repo name without
  `-GGUF`, `-4bit`, ...). Civitai uses the base model (SDXL 1.0, Pony, ...). Character cards use the creator.
- You can change kind, series, family and task on the model page at any time. The folder moves.
  A running download or seed stops, moves with its partial files and starts again.

Torrents wait in `torrents/t<time>/` until the file list is known. Previews go to `.previews/` inside the model folder.
"Scan disk" adds existing `<kind>/<series>/<family>/<variant>/` folders that the database does not know.

Search: words match tags or title, `-word` excludes, `kind:lora series:gemma family:gemma-3-12b-it task:text-to-image` filter by field.

Text in the link field (not a link) searches Hugging Face and ModelScope at once. Tick results and add them together; a repo on both sites is added from both.
The same repo from Hugging Face and ModelScope is one model: the second link adds a mirror.
A torrent with a big file (10 MiB or more) of the same name and size as a known model is a source of that model too.
Those files then download through the torrent: from peers and from Hugging Face / ModelScope as web seeds (aria2 reaches them through the app at `WEBSEED_URL`/ws/…).
They go to the model's normal paths and seed from there, up to the seed ratio. Already downloaded files seed if their sample pieces match the torrent.
Gated models (token needed) skip web seeds.
Files with the same name, size and sha256 then download from both sites at once (not for gated HF repos: the token would go to both).

Upload accepts `.torrent`, character cards (PNG or JSON, V1/V2/V3) and lorebooks (JSON).
