import { z } from "zod";

import { ConfigError } from "../errors.ts";
import type { ExecuteOptions } from "../graphql/client.ts";
import { BATCH_UPDATE_LABELS } from "../graphql/documents.ts";
import { fetchAllNodes } from "../graphql/paginate.ts";
import { singleMatch } from "./shared.ts";

const key = z.string().trim().min(1);
const reference = z.object({ id: key }).nullable();
const labelSchema = z.object({
  id: key,
  name: key,
  team: reference,
  isGroup: z.boolean(),
  groupType: z.enum(["multiSelect", "singleSelect"]).nullable(),
  parent: reference,
  inheritedFrom: reference,
});
type Label = z.infer<typeof labelSchema>;
const catalog = z.object({
  issueLabels: z.object({
    nodes: z.array(labelSchema),
    pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
  }),
});

export async function resolveBatchLabels(
  add: string[] = [],
  remove: string[] = [],
  teamId: string,
  credentials: ExecuteOptions,
) {
  if (!add.length && !remove.length) return;
  const labels = await fetchAllNodes<Label, unknown>(
    BATCH_UPDATE_LABELS,
    (data) => {
      const page = catalog.safeParse(data);
      if (!page.success) throw new ConfigError("Incomplete batch label metadata.");
      return page.data.issueLabels;
    },
    credentials,
    { filter: { or: [{ team: { id: { eq: teamId } } }, { team: { null: true } }] } },
  );
  const byId = new Map(labels.map((label) => [label.id, label]));
  if (byId.size !== labels.length || labels.some((label) => label.team && label.team.id !== teamId))
    throw new ConfigError("Duplicate or out-of-scope batch labels.");

  function groupOf(label: Label) {
    if (!label.parent) return null;
    const group = byId.get(label.parent.id);
    if (!group?.isGroup || group.parent)
      throw new ConfigError(`Cannot verify label group for ${label.name}.`);
    return group;
  }

  const seen = new Set<string>();
  function resolve(ref: string) {
    const value = ref.trim().toLowerCase();
    const label = singleMatch(
      labels.filter((item) => item.id.toLowerCase() === value || item.name.toLowerCase() === value),
      `No label found: ${ref}`,
      `Ambiguous label: ${ref}. Use an ID.`,
    );
    if (label.isGroup) throw new ConfigError(`Cannot apply a label group: ${ref}`);
    if (seen.has(label.id)) throw new ConfigError(`Duplicate or conflicting label: ${ref}`);
    seen.add(label.id);
    return { ref, label, group: groupOf(label) };
  }
  const added = add.map(resolve);
  const removed = remove.map(resolve);
  const addedLabelIds = added.map((item) => item.label.id);
  const removedLabelIds = removed.map((item) => item.label.id);

  // Untyped groups default to single-select. Inherited groups share the original group ID.
  const exclusive = new Map<string, Label>();
  for (const { label, group } of added) {
    if (!group || group.groupType === "multiSelect") continue;
    const id = group.inheritedFrom?.id ?? group.id;
    if (exclusive.has(id))
      throw new ConfigError(`Single-select group ${group.name} allows only one addition.`);
    exclusive.set(id, label);
  }

  return {
    references: { added, removed },
    input: {
      ...(added.length && { addedLabelIds }),
      ...(removed.length && { removedLabelIds }),
    },
    after(current: string[], identifier: string) {
      // Check siblings before removals. The mutation does not guarantee operation order.
      if (exclusive.size) {
        for (const id of current) {
          const other = byId.get(id);
          if (!other || other.isGroup)
            throw new ConfigError(`Cannot verify current label ${id} on ${identifier}.`);
          const group = groupOf(other);
          if (!group) continue;
          const addition = exclusive.get(group.inheritedFrom?.id ?? group.id);
          if (addition && addition.id !== id)
            throw new ConfigError(
              `Single-select group ${group.name} conflicts on ${identifier}. Remove ${other.name} in a separate plan.`,
            );
        }
      }
      const next = new Set([...current, ...addedLabelIds]);
      for (const id of removedLabelIds) next.delete(id);
      return [...next].sort();
    },
  };
}
