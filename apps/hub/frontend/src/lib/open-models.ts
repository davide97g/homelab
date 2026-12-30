// The open-weight models archived on the NAS, and the hardware this page
// measures them against.
//
// A snapshot rather than an endpoint: the archive is written once by the
// models-fetch container and then never changes, so polling a 2.5 TB folder to
// learn the same seven numbers every five seconds would buy nothing. Every
// figure below was read on 2026-12-14 from the files themselves: sizes from
// model.safetensors.index.json, parameter counts from the model cards (checked
// against the tensor shapes in the safetensors headers), attention layout from
// config.json. When the archive changes, change this file.

export const ARCHIVE = {
  path: "/volume1/models",
  checkedOn: "2026-12-14",
  finishedAt: "2026-12-11T04:52:27Z",
  fetcher: "models-fetch (aria2, sha256 per LFS file, capped at 105 MiB/s)",
} as const;

export type Precision = "q3" | "q4" | "q8" | "native";

export const PRECISIONS: { value: Precision; label: string; hint: string }[] = [
  { value: "q3", label: "Q3", hint: "about 3.5 bits per weight — GGUF IQ3/Q3_K, noticeably worse" },
  { value: "q4", label: "Q4", hint: "about 4.8 bits per weight — GGUF Q4_K_M / UD-Q4_K_XL, the usual local pick" },
  { value: "q8", label: "Q8", hint: "about 8.5 bits per weight — GGUF Q8_0 or FP8, close to lossless" },
  { value: "native", label: "As published", hint: "the files on the NAS, byte for byte" },
];

/** Bytes per weight for the quantised formats. `native` is per model. */
export const BYTES_PER_PARAM: Record<Exclude<Precision, "native">, number> = { q3: 0.44, q4: 0.6, q8: 1.06 };

export type OpenModel = {
  id: string;
  repo: string;
  maker: string;
  /** Parameters stored, in billions, everything included. What memory has to hold. */
  totalB: number;
  /** Parameters touched per generated token, in billions. What speed is bounded by. */
  activeB: number;
  /** One line on where the totals come from when they are not the plain number. */
  paramsNote?: string;
  /** Size of the published weights, from the safetensors index, in GB (10^9). */
  diskGB: number;
  format: string;
  contextK: number;
  contextNote?: string;
  vision: boolean;
  license: string;
  /** KV cache per token at bf16, in KiB, from config.json. Long context costs this per token. */
  kvKiB: number;
  kvNote: string;
  architecture: string;
  engines: string;
  commit: string;
  notes: string[];
  /** What the model card says to run it on, verbatim in substance. */
  officialHardware?: string;
  /** Already measured on our own hardware. */
  measured?: { host: string; precision: Precision; tokS: number; note: string };
};

export const MODELS: OpenModel[] = [
  {
    id: "inkling-2-mini",
    repo: "thinkingmachines/Inkling-2-Mini",
    maker: "Thinking Machines",
    totalB: 26.4,
    activeB: 5.4,
    paramsNote: "3.4B active, but the middle layers run three times: 5.4B effective per token",
    diskGB: 19.5,
    format: "NVFP4 + MXFP8",
    contextK: 1024,
    vision: true,
    license: "Apache-2.0",
    kvKiB: 96,
    kvNote: "24 layers × 8 KV heads × 128, full attention: an upper bound",
    architecture: "Looped MoE transformer, 128 experts, 8 per token",
    engines: "llama.cpp (ggml-org GGUF), Ollama, Unsloth, SGLang, vLLM",
    commit: "fcd43a4",
    officialHardware: "Apple silicon with 32 GB or more, or any GPU with 32 GB of VRAM or more",
    notes: [
      "The only one here that fits a single consumer GPU or a 32 GB Mac without heroics.",
      "Reasoning effort at minimum does not switch reasoning off, and the card warns it can loop re-checking its own work: cap output tokens and agent turns.",
      "Looped models are new to local runtimes, so real speed varies more than the estimate suggests.",
    ],
  },
  {
    id: "qwen4-35b-a3b",
    repo: "Qwen/Qwen4-35B-A3B",
    maker: "Qwen",
    totalB: 57,
    activeB: 3,
    paramsNote: "35B model + 20B n-gram embedding + 2B MTP head",
    diskGB: 113.6,
    format: "BF16",
    contextK: 1024,
    vision: true,
    license: "Apache-2.0",
    kvKiB: 20,
    kvNote: "only 10 of 40 layers keep a KV cache, the rest are linear attention",
    architecture: "Hybrid linear + sparse attention MoE, 256 experts, 8 + 1 shared per token",
    engines: "llama.cpp, Ollama, SGLang, vLLM, TokenSpeed",
    commit: "c93e56b",
    measured: {
      host: "box",
      precision: "q4",
      tokS: 17,
      note: "qwen4:35b-a3b-abl-q4 (SC117 abliterated UD-Q4_K_XL, 36 GB) in Ollama, 42/42 layers on the iGPU, ~175 tok/s prefill",
    },
    notes: [
      "Running on the box today as qwen4:35b-a3b-abl-q4, the abliterated (uncensored) build since 2026-12-15. The coding eval ran on the stock build: good one-shot quality, too slow for an interactive agent loop.",
      "The n-gram embedding is a lookup table: in GGUF it sits in its own shard and can stay in CPU memory, which is why 36 GB of weights run on a 26.5 GiB iGPU.",
      "Thinking is on by default (reasoning_effort high); \"off\" disables it.",
    ],
  },
  {
    id: "qwen3.8-flash-next",
    repo: "Qwen/Qwen3.8-Flash-Next",
    maker: "Qwen",
    totalB: 180,
    activeB: 6,
    paramsNote: "125B model + 51B n-gram embedding + 4B MTP head",
    diskGB: 360,
    format: "BF16",
    contextK: 262,
    contextNote: "262K native, up to 1M with YaRN",
    vision: true,
    license: "Qwen Community 1.0",
    kvKiB: 24,
    kvNote: "12 of 48 layers keep a KV cache, the rest are Gated DeltaNet",
    architecture: "Preview of the Qwen4 architecture: DeltaNet + Qwen Sparse Attention, 512 experts, 10 + 1 shared",
    engines: "SGLang, vLLM, TokenSpeed",
    commit: "812d96e",
    notes: [
      "An experimental preview, not the production Qwen3.8-Flash. The licence is Qwen's own, not Apache: read it before using it for anything public.",
      "6B active makes it fast for its size once it fits; the problem is fitting 180B.",
    ],
  },
  {
    id: "glm-5.3-flash",
    repo: "zai-org/GLM-5.3-Flash",
    maker: "Z.ai",
    totalB: 320,
    activeB: 18,
    diskGB: 328.3,
    format: "FP8 (e4m3, 128×128 blocks)",
    contextK: 1024,
    vision: true,
    license: "MIT",
    kvKiB: 11,
    kvNote: "11 sparse-attention layers with a 512-wide latent, 34 linear layers",
    architecture: "Hybrid linear + DeepSeek sparse attention MoE, 288 experts, 8 + 1 shared",
    engines: "SGLang, vLLM, TokenSpeed, KTransformers, Unsloth",
    commit: "46a050b",
    notes: [
      "First natively multimodal GLM-5. The card claims it beats GLM-5.2 at a tenth of the price.",
      "reasoning_effort is low / high / max and defaults to max. For chat, pass clear_thinking=true.",
      "The smallest KV cache in the archive: 1M tokens of context costs about 11 GB.",
    ],
  },
  {
    id: "inkling-2-small",
    repo: "thinkingmachines/Inkling-2-Small",
    maker: "Thinking Machines",
    totalB: 594,
    activeB: 17,
    diskGB: 390.1,
    format: "NVFP4 (native training precision)",
    contextK: 1024,
    vision: true,
    license: "Apache-2.0",
    kvKiB: 192,
    kvNote: "48 layers × 8 KV heads × 128, full attention: an upper bound",
    architecture: "MoE transformer, 384 experts, 8 per token",
    engines: "SGLang, vLLM, TokenSpeed, Unsloth, Transformers",
    commit: "885d78b",
    officialHardware: "NVFP4: 500 GB of GPU memory or more, e.g. 2× B300 or 4× H200. MXFP8 variant (not archived): 800 GB, 4× B300 or 8× H200",
    notes: [
      "Trained in NVFP4, so the 4-bit files are the real thing, not a quantisation. NVFP4 kernels need Blackwell GPUs to run at speed.",
      "Leads the open models in its own card's table on agentic search, knowledge work and visual creation.",
      "The biggest KV cache here: 1M tokens of context is about 200 GB on top of the weights.",
    ],
  },
  {
    id: "deepseek-v4.1-flash-1017",
    repo: "deepseek-ai/DeepSeek-V4.1-Flash-1017",
    maker: "DeepSeek",
    totalB: 552,
    activeB: 16,
    diskGB: 510.3,
    format: "FP8 + FP4 experts",
    contextK: 1024,
    vision: true,
    license: "MIT",
    kvKiB: 40,
    kvNote: "one 512-wide KV head per layer before compression; sliding window + compressed sparse attention make it much smaller",
    architecture: "Sliding-window + compressed sparse attention, engram n-gram lookups, 384 experts, 6 + 1 shared, 3 MTP layers",
    engines: "Reference torchrun code in the repo (8-way tensor parallel), SGLang, vLLM",
    commit: "08c8657",
    notes: [
      "No Jinja chat template: prompts are built with the encoding/ Python reference or deepseek-recipe.",
      "Best open model in the archive on coding and agent benchmarks (DeepSWE 77.0, Terminal-Bench 4.0 42.3).",
      "The reference inference converts the weights into one file per GPU, 8 by default.",
    ],
  },
  {
    id: "glm-5.3",
    repo: "zai-org/GLM-5.3",
    maker: "Z.ai",
    totalB: 753,
    activeB: 40,
    diskGB: 755.6,
    format: "FP8 (e4m3, 128×128 blocks)",
    contextK: 1024,
    vision: false,
    license: "GLM-5.3 licence",
    kvKiB: 88,
    kvNote: "78 layers of MLA, 512 latent + 64 rope",
    architecture: "MoE with DeepSeek sparse attention, 256 experts, 8 + 1 shared",
    engines: "SGLang, vLLM, TokenSpeed, KTransformers, Unsloth, Ascend NPU",
    commit: "ba32f8c",
    notes: [
      "The flagship and the largest file set on the NAS (756 GB). Text only.",
      "40B active is what makes it slow everywhere: every token reads 2.3× more weights than DeepSeek's.",
      "reasoning_effort defaults to max; evaluated with 128K output tokens.",
    ],
  },
];

export type Hardware = {
  id: string;
  name: string;
  detail: string;
  /** Memory a model can use, GB. */
  memGB: number;
  /** Memory bandwidth, GB/s, summed across GPUs. */
  bwGBs: number;
  /** Fraction of the bandwidth a single stream actually gets. */
  efficiency: number;
  /** Single-stream ceiling, tok/s. Past a point, kernel launches and (across
   *  GPUs) per-layer all-reduces bound one stream, not bandwidth. */
  maxTokS: number;
  ours?: boolean;
  /** Blackwell or newer: runs NVFP4 natively. */
  nvfp4?: boolean;
};

// Cheapest first, roughly. Specs are the vendors' published figures; usable
// memory leaves room for the OS (unified memory) or is the plain VRAM sum.
export const HARDWARE: Hardware[] = [
  {
    id: "box",
    name: "Mini PC (box)",
    detail: "Ryzen 5 7640HS, Radeon 760M, 40 GB DDR5 — 26.5 GiB to the iGPU, the rest in CPU memory",
    memGB: 35,
    bwGBs: 31,
    efficiency: 1,
    maxTokS: 40,
    ours: true,
  },
  {
    id: "mac",
    name: "MacBook Pro M1 Max",
    detail: "32 GB unified, 400 GB/s — about 24 GB to the GPU by default",
    memGB: 24,
    bwGBs: 400,
    efficiency: 0.5,
    maxTokS: 70,
    ours: true,
  },
  {
    id: "5090",
    name: "RTX 5090",
    detail: "32 GB GDDR7, 1.8 TB/s",
    memGB: 32,
    bwGBs: 1792,
    efficiency: 0.6,
    maxTokS: 220,
    nvfp4: true,
  },
  {
    id: "strix",
    name: "Ryzen AI Max+ 395, 128 GB",
    detail: "Strix Halo mini PC, 256 GB/s, ~110 GB to the GPU on Linux",
    memGB: 110,
    bwGBs: 256,
    efficiency: 0.5,
    maxTokS: 70,
  },
  {
    id: "m3ultra",
    name: "Mac Studio M3 Ultra, 512 GB",
    detail: "819 GB/s, ~460 GB to the GPU after raising the wired limit",
    memGB: 460,
    bwGBs: 819,
    efficiency: 0.5,
    maxTokS: 110,
  },
  {
    id: "4xpro6000",
    name: "4× RTX PRO 6000 Blackwell",
    detail: "4 × 96 GB GDDR7, 1.8 TB/s each, tensor parallel",
    memGB: 384,
    bwGBs: 4 * 1792,
    efficiency: 0.1,
    maxTokS: 150,
    nvfp4: true,
  },
  {
    id: "2xb300",
    name: "2× B300",
    detail: "2 × 288 GB HBM3e, 8 TB/s each",
    memGB: 576,
    bwGBs: 2 * 8000,
    efficiency: 0.1,
    maxTokS: 200,
    nvfp4: true,
  },
  {
    id: "8xh200",
    name: "8× H200",
    detail: "8 × 141 GB HBM3e, 4.8 TB/s each, one HGX node",
    memGB: 1128,
    bwGBs: 8 * 4800,
    efficiency: 0.1,
    maxTokS: 200,
  },
];

/** The NAS is not in the table: 15 GB of RAM, a laptop i3 and no GPU. It keeps
 *  the files; it cannot run any of them past a toy. */

export type UseCase = {
  id: string;
  name: string;
  what: string;
  precision: Precision;
  minTokS: number;
  contextK: number;
};

export const USE_CASES: UseCase[] = [
  { id: "try", name: "Try it", what: "load it and get answers, slowly", precision: "q4", minTokS: 5, contextK: 32 },
  { id: "chat", name: "Daily chat", what: "a personal assistant that reads faster than you do", precision: "q4", minTokS: 20, contextK: 32 },
  { id: "agent", name: "Coding agent", what: "a tool loop over a repo, where every turn waits on the model", precision: "q4", minTokS: 50, contextK: 128 },
  { id: "long", name: "Whole-book context", what: "a 1M-token prompt held in memory", precision: "q4", minTokS: 10, contextK: 1024 },
  { id: "full", name: "As published", what: "the NAS files unquantised, at chat speed", precision: "native", minTokS: 25, contextK: 128 },
];

export function bytesPerParam(model: OpenModel, precision: Precision): number {
  return precision === "native" ? model.diskGB / model.totalB : BYTES_PER_PARAM[precision];
}

export function weightsGB(model: OpenModel, precision: Precision): number {
  return model.totalB * bytesPerParam(model, precision);
}

/** KV cache at bf16 for a context, GB. */
export function kvGB(model: OpenModel, contextK: number): number {
  return (model.kvKiB * 1024 * contextK * 1024) / 1e9;
}

/** Runtime buffers and activations, a flat allowance. */
const OVERHEAD_GB = 1.5;

export function memoryNeededGB(model: OpenModel, precision: Precision, contextK: number): number {
  return weightsGB(model, precision) + kvGB(model, contextK) + OVERHEAD_GB;
}

export type Fit = {
  fits: boolean;
  needGB: number;
  tokS: number;
  measured: boolean;
  /** NVFP4 weights on hardware that has to emulate it. */
  slowFormat: boolean;
};

/** Decode speed is bandwidth-bound: each token reads the active weights once.
 *  tok/s ≈ bandwidth × efficiency ÷ bytes read per token. Multi-token
 *  prediction can add 1.5–2× on top; it is left out, so these are floors more
 *  than promises. */
export function fit(model: OpenModel, hw: Hardware, precision: Precision, contextK: number): Fit {
  const needGB = memoryNeededGB(model, precision, contextK);
  const m = model.measured;
  if (m && m.host === hw.id && m.precision === precision && contextK <= 32) {
    return { fits: true, needGB, tokS: m.tokS, measured: true, slowFormat: false };
  }
  const perToken = model.activeB * bytesPerParam(model, precision);
  const slowFormat = precision === "native" && model.format.startsWith("NVFP4") && !hw.nvfp4;
  const tokS = Math.min(hw.maxTokS, ((hw.bwGBs * hw.efficiency) / perToken) * (slowFormat ? 0.5 : 1));
  return { fits: needGB <= hw.memGB, needGB, tokS, measured: false, slowFormat };
}

/** The first machine in the list that does the job, cheapest first. */
export function cheapestFor(model: OpenModel, useCase: UseCase): { hw: Hardware; fit: Fit } | null {
  for (const hw of HARDWARE) {
    const f = fit(model, hw, useCase.precision, useCase.contextK);
    if (f.fits && f.tokS >= useCase.minTokS) return { hw, fit: f };
  }
  return null;
}
