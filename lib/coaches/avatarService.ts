import crypto from "node:crypto";
import sharp from "sharp";
import { meteredFetch } from "@/lib/ai/metering";
import { imageUnitCostUsd } from "@/lib/ai/pricing";
import { generateImage, generateNarrative, visionModel } from "@/lib/grok/client";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import {
  checkAvatarRateLimit,
  evaluateAvatarReservation,
  leagueDailyImageBudget,
  validateAvatarUpload,
  type AvatarRateLimitCheck,
} from "./avatarValidation";
import type { CoachStore } from "./store";
import { schoolColorsForAvatar } from "./seed";
import { getCoachStore } from "./store";
import type {
  AvatarGenerationApproach,
  AvatarGenerationOption,
  CoachAvatarGeneration,
  CoachWithTenures,
} from "./types";

export const AVATAR_SOURCE_BUCKET = "coach-avatar-sources";
export const AVATAR_PUBLIC_BUCKET = "coach-avatars";
export const AVATAR_OUTPUT_SIZE = 512;
export const AVATAR_OPTION_COUNT = 3;
export const ESTIMATED_COST_PER_IMAGE_USD = imageUnitCostUsd();

const XAI_IMAGE_EDITS_URL =
  process.env.XAI_IMAGE_EDITS_URL?.trim() || "https://api.x.ai/v1/images/edits";

export interface AvatarVariantSpec {
  index: number;
  variantLabel: string;
  prompt: string;
}

export function buildAvatarVariantPrompts(schoolName: string): AvatarVariantSpec[] {
  const colors = schoolColorsForAvatar(schoolName);
  const baseStyle =
    "High-end sports broadcast coach portrait, dark charcoal and warm broadcast gold rim lighting, " +
    "clean dark studio gradient background with subtle gold bokeh, crisp sharp focus on face, " +
    "tasteful editorial realism, recognizable facial likeness, square 1:1 head-and-shoulders framing, no text, no watermarks, no logos.";

  return [
    {
      index: 0,
      variantLabel: "Sideline Broadcast",
      prompt: `Transform this person into a college football head coach portrait on a night stadium sideline. Wearing a sleek coaching quarter-zip pullover and sideline headset in ${colors}. ${baseStyle}`,
    },
    {
      index: 1,
      variantLabel: "Studio Gold",
      prompt: `Transform this person into a prime-time studio college football coach portrait. Wearing a tailored coaching polo and dark sideline vest accented with ${colors}. Dramatic warm gold key light, confident composed expression. ${baseStyle}`,
    },
    {
      index: 2,
      variantLabel: "Gameday Tunnel",
      prompt: `Transform this person into a college football head coach portrait in a dark stadium tunnel with warm golden backlighting. Wearing a modern athletic coaching hoodie layered under a windbreaker in ${colors}, whistle lanyard tucked neatly. ${baseStyle}`,
    },
  ];
}

function resolveAvatarImageModel(): string {
  const configured = process.env.XAI_MODEL_AVATAR_IMAGE?.trim() || process.env.XAI_MODEL_IMAGE?.trim();
  if (!configured || configured === "grok-2-image-1212") {
    return "grok-imagine-image";
  }
  return configured;
}

async function callXaiImageEdit(input: {
  apiKey: string;
  model: string;
  prompt: string;
  dataUri: string;
}): Promise<Buffer> {
  const response = await meteredFetch(
    { feature: "avatars" },
    { kind: "image_edit", provider: "xai", requestedModel: input.model, inputImages: 1 },
    () => fetch(XAI_IMAGE_EDITS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: input.model,
      prompt: input.prompt,
      image: { url: input.dataUri, type: "image_url" },
      aspect_ratio: "1:1",
      response_format: "b64_json",
    }),
    signal: AbortSignal.timeout(90_000),
    }),
  );

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(`xAI image edit failed (${response.status}): ${errText.slice(0, 300)}`);
  }

  const json = (await response.json()) as {
    data?: Array<{ b64_json?: string; url?: string }>;
  };
  const item = json.data?.[0];
  if (!item) throw new Error("xAI image edit returned no image data.");
  if (item.b64_json) {
    return Buffer.from(item.b64_json, "base64");
  }
  if (item.url) {
    const dl = await fetch(item.url, { signal: AbortSignal.timeout(30_000) });
    if (!dl.ok) throw new Error(`Failed to download edited avatar (${dl.status}).`);
    return Buffer.from(await dl.arrayBuffer());
  }
  throw new Error("xAI image edit response missing b64_json and url.");
}

async function describePortraitWithVision(dataUri: string): Promise<string> {
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) throw new Error("Missing XAI_API_KEY");
  const model = visionModel();
  const baseUrl = process.env.XAI_API_BASE_URL ?? "https://api.x.ai/v1/chat/completions";

  const response = await meteredFetch(
    { feature: "avatars" },
    { kind: "text", provider: "xai", requestedModel: model },
    () => fetch(baseUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 220,
      messages: [
        {
          role: "system",
          content:
            "Describe the person's visual portrait characteristics objectively and concisely for an illustrator: apparent age range, hair style and color, facial hair, glasses if any, build, skin tone, and expression. Do not guess names or private attributes. One concise paragraph.",
        },
        {
          role: "user",
          content: [
            { type: "text", text: "Describe this portrait for a stylized football coach avatar." },
            { type: "image_url", image_url: { url: dataUri } },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(60_000),
    }),
  );

  if (!response.ok) {
    return generateNarrative({ feature: "avatars" },
      "Create a concise neutral description of a confident college football coach portrait.",
      "One short sentence describing a football coach portrait.",
    );
  }

  const json = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return (
    json.choices?.[0]?.message?.content?.trim() ||
    "Confident college football coach portrait with natural features."
  );
}

export async function normalizeSourcePhoto(rawBytes: Uint8Array): Promise<{
  jpegBuffer: Buffer;
  width: number;
  height: number;
}> {
  const meta = await sharp(Buffer.from(rawBytes)).rotate().metadata();
  if (!meta.width || !meta.height) {
    throw new Error("Could not read image dimensions. Upload a valid JPEG, PNG, or WebP photo.");
  }
  if (meta.width > 8000 || meta.height > 8000) {
    throw new Error("Image dimensions are too large. Maximum allowed is 8000x8000 pixels.");
  }
  const jpegBuffer = await sharp(Buffer.from(rawBytes))
    .rotate()
    .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 86, mozjpeg: true })
    .toBuffer();

  return { jpegBuffer, width: meta.width, height: meta.height };
}

export async function encodeAvatarWebp(rawImage: Buffer): Promise<Buffer> {
  return sharp(rawImage)
    .resize(AVATAR_OUTPUT_SIZE, AVATAR_OUTPUT_SIZE, { fit: "cover", position: "attention" })
    .webp({ quality: 82 })
    .toBuffer();
}

export interface GenerateCoachAvatarOptionsResult {
  generation: CoachAvatarGeneration;
  rateLimit: AvatarRateLimitCheck;
}

/**
 * Discards earlier runs for a coach that finished generating but were never selected,
 * and deletes their candidate images and source photo. Runs still in progress
 * (no options yet) and the current run are left alone.
 */
export async function discardUnselectedAvatarRuns(input: {
  store: Pick<CoachStore, "markAvatarGenerationDiscarded">;
  coachId: string;
  exceptGenerationId: string;
  runs: readonly CoachAvatarGeneration[];
  removeFiles?: (bucket: string, paths: string[]) => Promise<void>;
}): Promise<number> {
  const stale = input.runs.filter(
    (r) =>
      r.coachId === input.coachId &&
      r.id !== input.exceptGenerationId &&
      r.status === "generated" &&
      r.options.length > 0,
  );
  if (stale.length === 0) return 0;
  const removeFiles =
    input.removeFiles ??
    (async (bucket: string, paths: string[]) => {
      await getSupabaseServiceClient().storage.from(bucket).remove(paths);
    });
  for (const run of stale) {
    const candidates = run.options.map((o) => o.storagePath).filter(Boolean);
    if (candidates.length > 0) {
      await removeFiles(AVATAR_PUBLIC_BUCKET, candidates).catch(() => {});
    }
    if (run.sourceStoragePath) {
      await removeFiles(AVATAR_SOURCE_BUCKET, [run.sourceStoragePath]).catch(() => {});
    }
    await input.store.markAvatarGenerationDiscarded(run.id);
  }
  return stale.length;
}

export async function generateCoachAvatarOptions(input: {
  coach: CoachWithTenures;
  requestedByDiscordId: string;
  fileBytes: Uint8Array;
  declaredMime?: string | null;
}): Promise<GenerateCoachAvatarOptionsResult> {
  if (!hasSupabaseServiceCredentials()) {
    throw new Error("Supabase storage is not configured on this environment.");
  }
  const apiKey = process.env.XAI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("AI avatar generation is not configured (missing XAI_API_KEY).");
  }

  const validation = validateAvatarUpload({
    bytes: input.fileBytes,
    declaredMime: input.declaredMime,
  });
  if (!validation.ok) {
    throw new Error(validation.error ?? "Invalid photo upload.");
  }

  const store = getCoachStore();
  const recentRuns = await store.listRecentAvatarGenerations(input.coach.id, 30);
  const rateLimit = checkAvatarRateLimit({
    runs: recentRuns.map((r) => ({ createdAt: r.createdAt, status: r.status })),
  });
  if (!rateLimit.allowed) {
    throw new Error(rateLimit.reason ?? "Avatar generation rate limit reached.");
  }

  const { jpegBuffer } = await normalizeSourcePhoto(input.fileBytes);
  const generationId = crypto.randomUUID();
  const sourceStoragePath = input.coach.id + "/" + generationId + ".jpg";
  const supabase = getSupabaseServiceClient();
  const model = resolveAvatarImageModel();

  /* Record the run before any xAI call so simultaneous requests count against the limits. */
  await store.createAvatarGeneration({
    id: generationId,
    coachId: input.coach.id,
    requestedByDiscordId: input.requestedByDiscordId,
    sourceStoragePath: null,
    status: "generated",
    model,
    approach: "image_edit",
    options: [],
    imageCount: AVATAR_OPTION_COUNT,
    estimatedCostUsd: Number((AVATAR_OPTION_COUNT * ESTIMATED_COST_PER_IMAGE_USD).toFixed(4)),
  });

  const dayAgoIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const [coachRuns, leagueRuns] = await Promise.all([
    store.listRecentAvatarGenerations(input.coach.id, 30),
    store.listLeagueAvatarGenerationsSince(dayAgoIso),
  ]);
  const byId = new Map<string, CoachAvatarGeneration>();
  for (const r of [...coachRuns, ...leagueRuns]) byId.set(r.id, r);
  const decision = evaluateAvatarReservation({
    reservationId: generationId,
    coachId: input.coach.id,
    leagueRuns: [...byId.values()].map((r) => ({
      id: r.id,
      coachId: r.coachId,
      createdAt: r.createdAt,
      status: r.status,
      imageCount: r.imageCount,
    })),
    reservedImages: AVATAR_OPTION_COUNT,
    leagueDailyImageBudget: leagueDailyImageBudget(),
  });
  if (!decision.allowed) {
    await store
      .updateAvatarGeneration(generationId, {
        status: "failed",
        imageCount: 0,
        estimatedCostUsd: 0,
        errorMessage: (decision.reason ?? "Avatar generation rate limit reached.").slice(0, 400),
      })
      .catch(() => null);
    throw new Error(decision.reason ?? "Avatar generation rate limit reached.");
  }

  /* A new run replaces any earlier run this coach never picked from. */
  await discardUnselectedAvatarRuns({
    store,
    coachId: input.coach.id,
    exceptGenerationId: generationId,
    runs: coachRuns,
  }).catch(() => 0);

  const { error: srcUploadErr } = await supabase.storage
    .from(AVATAR_SOURCE_BUCKET)
    .upload(sourceStoragePath, jpegBuffer, {
      contentType: "image/jpeg",
      upsert: true,
    });
  if (srcUploadErr) {
    await store
      .updateAvatarGeneration(generationId, {
        status: "failed",
        imageCount: 0,
        estimatedCostUsd: 0,
        errorMessage: ("Source upload failed: " + srcUploadErr.message).slice(0, 400),
      })
      .catch(() => null);
    throw new Error("Failed to store uploaded photo securely: " + srcUploadErr.message);
  }
  await store.updateAvatarGeneration(generationId, { sourceStoragePath }).catch(() => null);

  const schoolName = input.coach.activeTenure?.schoolName ?? "Chaos Dynasty";
  const variants = buildAvatarVariantPrompts(schoolName);
  const dataUri = "data:image/jpeg;base64," + jpegBuffer.toString("base64");

  let approach: AvatarGenerationApproach = "image_edit";
  let generatedBuffers: { variant: AvatarVariantSpec; buffer: Buffer }[] = [];

  try {
    generatedBuffers = await Promise.all(
      variants.map(async (variant) => {
        const buffer = await callXaiImageEdit({
          apiKey,
          model,
          prompt: variant.prompt,
          dataUri,
        });
        return { variant, buffer };
      }),
    );
  } catch (editError) {
    approach = "vision_fallback";
    try {
      const description = await describePortraitWithVision(dataUri);
      generatedBuffers = await Promise.all(
        variants.map(async (variant) => {
          const prompt = "Subject likeness: " + description + ". " + variant.prompt;
          const generated = await generateImage({ feature: "avatars" }, prompt, "1:1");
          return { variant, buffer: generated.buffer };
        }),
      );
    } catch (fallbackError) {
      await supabase.storage.from(AVATAR_SOURCE_BUCKET).remove([sourceStoragePath]).catch(() => {});
      const message =
        fallbackError instanceof Error
          ? fallbackError.message
          : editError instanceof Error
            ? editError.message
            : "Avatar generation failed.";
      await store
        .updateAvatarGeneration(generationId, {
          status: "failed",
          approach,
          sourceStoragePath: null,
          options: [],
          imageCount: 0,
          estimatedCostUsd: 0,
          errorMessage: message.slice(0, 400),
        })
        .catch(() => null);
      throw new Error("Could not generate avatar options: " + message);
    }
  }

  const options: AvatarGenerationOption[] = [];
  try {
    for (const item of generatedBuffers) {
      const webp = await encodeAvatarWebp(item.buffer);
      const storagePath = "candidates/" + input.coach.id + "/" + generationId + "-" + item.variant.index + ".webp";
      const { error: optErr } = await supabase.storage
        .from(AVATAR_PUBLIC_BUCKET)
        .upload(storagePath, webp, {
          contentType: "image/webp",
          upsert: true,
          cacheControl: "3600",
        });
      if (optErr) {
        throw new Error("Failed to save generated avatar option: " + optErr.message);
      }
      const { data: pub } = supabase.storage.from(AVATAR_PUBLIC_BUCKET).getPublicUrl(storagePath);
      options.push({
        index: item.variant.index,
        storagePath,
        publicUrl: pub.publicUrl,
        variantLabel: item.variant.variantLabel,
      });
    }
  } catch (saveError) {
    await supabase.storage.from(AVATAR_SOURCE_BUCKET).remove([sourceStoragePath]).catch(() => {});
    if (options.length > 0) {
      await supabase.storage
        .from(AVATAR_PUBLIC_BUCKET)
        .remove(options.map((o) => o.storagePath))
        .catch(() => {});
    }
    const message = saveError instanceof Error ? saveError.message : "Failed to save generated avatar options.";
    await store
      .updateAvatarGeneration(generationId, {
        status: "failed",
        approach,
        sourceStoragePath: null,
        options: [],
        imageCount: 0,
        estimatedCostUsd: 0,
        errorMessage: message.slice(0, 400),
      })
      .catch(() => null);
    throw new Error(message);
  }

  const estimatedCostUsd = Number((options.length * ESTIMATED_COST_PER_IMAGE_USD).toFixed(4));
  const updated = await store.updateAvatarGeneration(generationId, {
    status: "generated",
    approach,
    sourceStoragePath,
    options,
    imageCount: options.length,
    estimatedCostUsd,
  });
  const generation: CoachAvatarGeneration = updated ?? {
    id: generationId,
    coachId: input.coach.id,
    requestedByDiscordId: input.requestedByDiscordId,
    sourceStoragePath,
    status: "generated",
    model,
    approach,
    options,
    selectedIndex: null,
    imageCount: options.length,
    estimatedCostUsd,
    errorMessage: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const updatedRateLimit = checkAvatarRateLimit({
    runs: [
      { createdAt: generation.createdAt, status: generation.status },
      ...recentRuns.map((r) => ({ createdAt: r.createdAt, status: r.status })),
    ],
  });

  return { generation, rateLimit: updatedRateLimit };
}

export async function selectCoachAvatarOption(input: {
  coach: CoachWithTenures;
  generationId: string;
  optionIndex: number;
}): Promise<{ avatarUrl: string; storagePath: string }> {
  if (!hasSupabaseServiceCredentials()) {
    throw new Error("Supabase storage is not configured.");
  }
  const store = getCoachStore();
  const generation = await store.findAvatarGeneration(input.generationId);
  if (!generation || generation.coachId !== input.coach.id) {
    throw new Error("Avatar generation batch not found for this coach.");
  }
  const chosen = generation.options.find((opt) => opt.index === input.optionIndex);
  if (!chosen) {
    throw new Error("Selected avatar option does not exist.");
  }

  const supabase = getSupabaseServiceClient();
  const { data: downloaded, error: dlErr } = await supabase.storage
    .from(AVATAR_PUBLIC_BUCKET)
    .download(chosen.storagePath);
  if (dlErr || !downloaded) {
    throw new Error(`Could not load chosen avatar option: ${dlErr?.message ?? "missing"}`);
  }

  const bytes = Buffer.from(await downloaded.arrayBuffer());
  const finalPath = `active/${input.coach.id}/${generation.id}.webp`;
  const { error: upErr } = await supabase.storage
    .from(AVATAR_PUBLIC_BUCKET)
    .upload(finalPath, bytes, {
      contentType: "image/webp",
      upsert: true,
      cacheControl: "31536000",
    });
  if (upErr) {
    throw new Error(`Failed to publish chosen avatar: ${upErr.message}`);
  }

  const { data: pub } = supabase.storage.from(AVATAR_PUBLIC_BUCKET).getPublicUrl(finalPath);
  const avatarUrl = pub.publicUrl;

  const previousPath = input.coach.avatarStoragePath;
  await store.updateCoachAvatar({
    coachId: input.coach.id,
    avatarUrl,
    avatarStoragePath: finalPath,
  });
  await store.markAvatarGenerationSelected({
    generationId: generation.id,
    selectedIndex: input.optionIndex,
  });

  if (generation.sourceStoragePath) {
    await supabase.storage
      .from(AVATAR_SOURCE_BUCKET)
      .remove([generation.sourceStoragePath])
      .catch(() => {});
  }
  const publicCleanup = generation.options.map((o) => o.storagePath);
  if (previousPath && previousPath !== finalPath) {
    publicCleanup.push(previousPath);
  }
  if (publicCleanup.length > 0) {
    await supabase.storage.from(AVATAR_PUBLIC_BUCKET).remove(publicCleanup).catch(() => {});
  }

  return { avatarUrl, storagePath: finalPath };
}

export async function revertCoachAvatarToInitials(coach: CoachWithTenures): Promise<void> {
  if (!hasSupabaseServiceCredentials()) {
    throw new Error("Supabase storage is not configured.");
  }
  const store = getCoachStore();
  const previousPath = coach.avatarStoragePath;
  await store.updateCoachAvatar({
    coachId: coach.id,
    avatarUrl: null,
    avatarStoragePath: null,
  });
  if (previousPath) {
    const supabase = getSupabaseServiceClient();
    await supabase.storage.from(AVATAR_PUBLIC_BUCKET).remove([previousPath]).catch(() => {});
  }
}