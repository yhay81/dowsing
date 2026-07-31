import { defineCollection } from "astro:content";
import { docsLoader } from "@astrojs/starlight/loaders";
import { docsSchema } from "@astrojs/starlight/schema";

// Astro 7 / Starlight 0.41 の Content Layer API。
// docs コレクションを明示的に定義する必要がある。
export const collections = {
  docs: defineCollection({ loader: docsLoader(), schema: docsSchema() }),
};
