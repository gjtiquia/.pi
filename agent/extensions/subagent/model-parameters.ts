import { Type } from "typebox";
import {
	MODEL_DESCRIPTION,
	MODEL_TIER_DESCRIPTION,
	MODEL_TIER_VALUES,
	THINKING_LEVEL_DESCRIPTION,
	THINKING_LEVEL_VALUES,
} from "../../preferences/model-tiers.ts";

// Plain string enums on the wire, with TypeBox inference for both tool handlers.
export const modelParameters = {
	modelTier: Type.Optional(Type.Enum(MODEL_TIER_VALUES, { type: "string", description: MODEL_TIER_DESCRIPTION })),
	model: Type.Optional(Type.String({ description: MODEL_DESCRIPTION })),
	thinkingLevel: Type.Optional(Type.Enum(THINKING_LEVEL_VALUES, { type: "string", description: THINKING_LEVEL_DESCRIPTION })),
};
