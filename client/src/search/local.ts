import { ranking } from "../../../shared/search";

// Consume the already unlocked list transiently. No access to keys, fields,
// filenames on disk, the network or a persistent store.
type Metadata = {
  id: string;
  title: string;
  folder: string;
  category: string;
  files: { name: string }[];
  trashed: boolean;
};
export function localSearch(items: readonly Metadata[], query: string) {
  const { add, results } = ranking<{ id: string }>(query);
  for (const item of items) {
    if (item.trashed) continue;
    add(
      { id: item.id },
      {
        title: item.title,
        text: [item.folder, item.category, ...item.files.map((f) => f.name)]
          .filter(Boolean)
          .join(" · "),
      },
    );
  }
  return results();
}
