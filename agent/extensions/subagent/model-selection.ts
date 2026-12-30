import { validateModelSelection, type ModelSelection, type ModelTier, type ThinkingLevel } from "../../preferences/model-tiers.ts";

export interface SavedModelSelection {
  modelTier?: ModelTier;
  modelProvider?: string;
  modelId?: string;
  thinkingLevel?: ThinkingLevel;
}

export function selectionForResume(request: ModelSelection, saved: SavedModelSelection | undefined): ModelSelection {
  if (!saved?.modelProvider || !saved.modelId || !saved.thinkingLevel) {
    throw new Error("Cannot resume: child metadata lacks explicit model/thinking settings. Start a new child with an explicit selection.");
  }

  // Older callers repeat the tier. Keep its concrete selection even if the preset or active provider has changed.
  const omitted = request.model === undefined && request.modelTier === undefined && request.thinkingLevel === undefined;
  if (!omitted) {
    validateModelSelection(request);
    if (request.model !== undefined || request.modelTier !== saved.modelTier) return request;
  }

  return { model: `${saved.modelProvider}/${saved.modelId}`, thinkingLevel: saved.thinkingLevel };
}
