// ============================================================
// DocInit Tool - initialize the project documentation skeleton
// ============================================================

import { z } from "zod";
import { toToolJsonSchema } from "./json-schema.js";

export const DOC_INIT_TOOL_NAME = "DocInit";

export const DocInitInputSchema = z
  .object({
    path: z
      .string()
      .min(1)
      .max(2000)
      .optional()
      .describe(
        "Optional workspace-relative project root. Omit to use the session workspace root. Paths outside the workspace are rejected.",
      ),
  })
  .strict();
export type DocInitInput = z.infer<typeof DocInitInputSchema>;
export const DocInitInputJsonSchema = toToolJsonSchema(DocInitInputSchema);

export const DocInitOutputSchema = z
  .object({
    text: z.string(),
    created: z.array(z.string()),
    skipped: z.array(z.string()),
  })
  .strict();
export type DocInitOutput = z.infer<typeof DocInitOutputSchema>;
export const DocInitOutputJsonSchema = toToolJsonSchema(DocInitOutputSchema);