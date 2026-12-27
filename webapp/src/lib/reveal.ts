/** Attachment: Was sich unterhalb des sichtbaren Bereichs öffnet, rückt beim Erscheinen ins Bild. */
export const reveal = (block: ScrollLogicalPosition) => (node: HTMLElement): void => {
  node.scrollIntoView?.({ block });
};
