/**
 * For tests that read rendered markup: the same markup without the Lucide icons, which are
 * decoration (aria-hidden) inside buttons, so a test can look for `>Label<` after a tag.
 */
export function withoutIcons(markup: string): string {
  return markup.replace(/<svg[^>]*class="lucide[^"]*"[^>]*>[\s\S]*?<\/svg>/g, "");
}

/**
 * The segmented control (a group of aria-pressed buttons) labelled by the element with this
 * text, as markup; throws if the label is not tied to such a group.
 */
export function segmentedFor(markup: string, label: string): string {
  const l = new RegExp(`<span[^>]*id="([^"]+)"[^>]*>${label}</span>`).exec(markup);
  if (!l?.[1]) throw new Error(`no label ${label}`);
  const g = new RegExp(
    `<div class="segmented[^"]*" role="group" aria-labelledby="${l[1]}">[\\s\\S]*?</div>`,
  ).exec(markup);
  if (!g) throw new Error(`label ${label} is not tied to a segmented control`);
  return g[0];
}

/** The text of the pressed segment of a segmented control's markup. */
export function pressed(segmented: string): string | undefined {
  return /<button[^>]*aria-pressed="true"[^>]*>([^<]*)</.exec(segmented)?.[1];
}
