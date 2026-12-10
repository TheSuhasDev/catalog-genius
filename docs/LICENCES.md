# Model & Dataset Licences

> Snapshot compiled from project stack & [`ai/LICENCES.md`](../ai/LICENCES.md). Entries marked **check** should be verified against upstream commercial terms prior to paid commercial launch.

| Model / Dataset | Role in Catalog Genius | Licence | Commercial Use | Source | Notes |
| --- | --- | --- | --- | --- | --- |
| Gemini API (2.5 Flash / 3.1 Flash Lite / 2.5 Flash Lite) | Multimodal fact extraction, fallback copy & translation | Proprietary / Google Gemini API Terms | check (free tier limited; verify paid commercial SLA) | https://ai.google.dev/gemini-api/terms | Primary free vision extractor |
| OpenAI API (`gpt-5-nano`) | Listing copy, translation, claim verification, change-request interpretation | Proprietary / OpenAI Business Terms | yes (under standard OpenAI terms) | https://openai.com/policies/terms-of-use/ | Used within free/developer credit caps |
| Cloudflare Workers AI (`@cf/black-forest-labs/flux-1-schnell`, `@cf/meta/llama-3.1-8b-instruct`) | Packshot & text-only backgrounds; last-resort text fallback | Cloudflare Terms; FLUX.1 schnell Apache-2.0; Llama 3.1 Community | yes / check FLUX & Llama model cards | https://developers.cloudflare.com/workers-ai/models/ | Free-tier daily neuron quota |
| FLUX.2 `[klein]` 4B | Optional local / Colab background generator (`flux_colab_provider.py`) | Apache-2.0 (verify model card) | yes (verify upstream card) | https://huggingface.co/black-forest-labs/FLUX.2-klein-4B | Stub ready behind provider interface |
| rembg (`isnet-general-use`) | Foreground cutout mask (`ai/packshot/cutout.py`) | MIT | yes | https://github.com/danielgatis/rembg | Runs locally on RTX 3050 / CPU |
| BiRefNet | Optional high-detail segmentation swap | MIT | yes | https://github.com/ZhengPeng7/BiRefNet | Configurable model slot |
| Real-ESRGAN (`RealESRGAN_x2plus`) | 2048×2048 tiled background upscaling (Lanczos fallback active) | BSD-3-Clause | yes | https://github.com/xinntao/Real-ESRGAN | Optional with automatic Lanczos fallback |
| PaddleOCR | Primary CPU/GPU OCR reader (optional) | Apache-2.0 | yes | https://github.com/PaddlePaddle/PaddleOCR | Optional; falls back cleanly to EasyOCR |
| EasyOCR | Product printed-text OCR & fidelity text gate | Apache-2.0 | yes | https://github.com/JaidedAI/EasyOCR | Installed & active on GPU |
| OpenCLIP (`ViT-B-32`, `openai`) | Authenticity classifier embeddings & text-image alignment check | MIT | yes | https://github.com/mlfoundations/open_clip | Local GPU/CPU inference |
| Facebook DINOv2 (`dinov2-small`) | Fidelity shape similarity embeddings | Apache-2.0 | yes | https://huggingface.co/facebook/dinov2-small | Local GPU/CPU inference |
| OpenAI Whisper / Web Speech API | Voice change-request transcription (browser SpeechRecognition + local Whisper fallback) | MIT (Whisper) | yes | https://github.com/openai/whisper | Zero external audio retention |
| `TheKernel01/Tiny-GenImage` | Authenticity training/eval subset (Real vs 8 generators) | CC BY-NC-SA 4.0 | **no** (non-commercial) | https://huggingface.co/datasets/TheKernel01/Tiny-GenImage | Replace with commercial dataset (e.g. commercial-cleared real + in-house AI outputs) before paid launch |
| GenImage / ArtiFact / Synthbuster | Research authenticity benchmarks | Check individual generator & source subsets | check | https://github.com/GenImage-Dataset/GenImage | Reference evaluation datasets |
