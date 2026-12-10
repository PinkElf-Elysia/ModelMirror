# 2026-12-10 OpenRouter catalog refresh

The four-source snapshot records 660 current non-Batch catalog IDs. The local
snapshot retains 917 identities (660 live, 189 uncertain, 68 expired); 102
Batch serving variants are counted separately. Absence from the current
catalog does not by itself delete an existing model or establish expiration.

- Nano Banana 3, Recraft V2, and FLUX 3.1 Image use the existing dedicated image
  workspace and its published endpoint parameters and rates. The workspace does
  not expose provider-specific layer extraction, segmentation, or arbitrary
  passthrough options.
- The new image Batch entries use the catalog endpoint identifier
  `/v1/images/generations`. They are not exposed for submission in the
  text/embedding Batch workspace; the backend endpoint allowlist is unchanged.
- The Cohere, MAI, Qwen and Fish transcription additions, and the AssemblyAI
  and Qwen preset-voice speech additions, use bounded manual verification
  profiles. The existing verification gate remains in force. Advanced
  transcription and synthesis options are not inferred from marketing text.
- FLUX 3.1 Video and HappyWan variants are listed but not enabled for ordinary
  generation. Their dedicated quality, reference and media billing parameters
  need separate integration. Prompt-driven Qwen TTS Next, Seed Audio 1.5 and
  Fish S3 Pro do not inherit the preset-voice invocation contract.

Catalog parity and local regression tests are not evidence of a successful
provider request. No real provider invocation was used for this refresh.

The final public capture (2026-12-10 07:55:12–07:55:24 America/Phoenix)
also updated pricing for DeepSeek V4 Pro, Qwen 3.5 9B and Qwen 3.6 35B A3B,
and the DeepSeek V4 Pro provider, discount and data-retention sidebar fields.
Those values describe the captured catalog, not guarantees for every route.
