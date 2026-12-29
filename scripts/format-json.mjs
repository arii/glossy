import { existsSync, readFileSync } from "node:fs";
import prettier from "prettier";

export async function formatJson(content, filepath) {
  const options = await prettier.resolveConfig(filepath);
  return prettier.format(content, {
    ...options,
    filepath,
  });
}

// Credits and source details are edited in Tina, so a rebuild keeps the ones already in the text file.
export function readCurrentCredits(jsonPath) {
  if (!existsSync(jsonPath)) return {};
  const { author, historicalAuthor, glossedBy, editor, reviewNote, shelfmark, source, sourceEdition } = JSON.parse(
    readFileSync(jsonPath, "utf8"),
  );
  return { author, historicalAuthor, glossedBy, editor, reviewNote, shelfmark, source, sourceEdition };
}
