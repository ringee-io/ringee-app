import type { ReactNode } from 'react';

/**
 * The little formatting an answer may carry: paragraphs, bold and one level of
 * list. Nothing else is read, on purpose. What the model writes can repeat what
 * somebody outside the workspace wrote, so a link or an image in it stays plain
 * text: an image would call another server just by being shown.
 */

export type Block =
  | { type: 'paragraph'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] };

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBER = /^\s*\d{1,2}[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;

export function blocksOf(text: string): Block[] {
  const blocks: Block[] = [];
  let open = false;
  for (const line of text.split(/\r?\n/)) {
    const bullet = BULLET.exec(line);
    const item = bullet ?? NUMBER.exec(line);
    const last = blocks.at(-1);
    if (item) {
      const ordered = !bullet;
      if (open && last?.type === 'list' && last.ordered === ordered)
        last.items.push(item[1]!);
      else blocks.push({ type: 'list', ordered, items: [item[1]!] });
      open = true;
    } else if (!line.trim()) {
      // A list with blank lines between its items is still one list.
      open = last?.type === 'list';
    } else {
      const heading = HEADING.exec(line);
      const content = heading
        ? `**${heading[1]!.replace(/\*\*/g, '')}**`
        : line;
      if (open && last?.type === 'paragraph' && !heading)
        last.text += `\n${content}`;
      else if (open && last?.type === 'list' && /^\s{2,}\S/.test(line))
        last.items[last.items.length - 1] += ` ${line.trim()}`;
      else blocks.push({ type: 'paragraph', text: content });
      open = !heading;
    }
  }
  return blocks;
}

/** `**bold**` as bold. A mark that never closes reads as it was written. */
export function boldParts(
  text: string
): Array<{ text: string; bold: boolean }> {
  return text
    .split(/\*\*(\S(?:[^*]|\*(?!\*))*?)\*\*/)
    .map((part, index) => ({ text: part, bold: index % 2 === 1 }))
    .filter((part) => part.text);
}

/** A list where every item is "**Label**: text" lines its labels up. */
export function pointsOf(
  items: readonly string[]
): Array<{ label: string; text: string }> | null {
  const points = items.map((item) =>
    /^\*\*([^*]{1,40}?)(?::\*\*|\*\*:)\s*(.*)$/.exec(item)
  );
  return points.length > 1 && points.every((point) => point !== null)
    ? points.map((point) => ({ label: point[1]!, text: point[2]! }))
    : null;
}

/**
 * A text that is still being written: a bold that has not closed yet reads as
 * bold already, and half a mark at the end is not shown.
 */
export function whileWriting(text: string): string {
  const written = text.replace(/\*{1,2}$/, '');
  const marks = written.match(/\*\*/g)?.length ?? 0;
  return marks % 2 ? `${written}**` : written;
}

export const plainText = (text: string): string =>
  text.replace(/\*\*(\S(?:[^*]|\*(?!\*))*?)\*\*/g, '$1');

function Inline({ text }: { text: string }): ReactNode {
  return boldParts(text).map((part, index) =>
    part.bold ? (
      <strong key={index} className='font-semibold'>
        {part.text}
      </strong>
    ) : (
      part.text
    )
  );
}

export function RichText({ text }: { text: string }) {
  return blocksOf(text).map((block, index) => {
    if (block.type === 'paragraph')
      return (
        <p key={index} className='break-words whitespace-pre-line'>
          <Inline text={block.text} />
        </p>
      );
    const points = block.ordered ? null : pointsOf(block.items);
    if (points)
      return (
        <ul
          key={index}
          className='grid grid-cols-[fit-content(40%)_minmax(0,1fr)] gap-x-[14px] gap-y-[5px]'
        >
          {points.map((point, i) => (
            <li key={i} className='col-span-2 grid grid-cols-subgrid'>
              <strong className='min-w-[60px] font-medium break-words'>
                {point.label}
              </strong>
              <span className='text-muted-foreground break-words'>
                <Inline text={point.text} />
              </span>
            </li>
          ))}
        </ul>
      );
    const List = block.ordered ? 'ol' : 'ul';
    return (
      <List
        key={index}
        className={
          block.ordered
            ? 'marker:text-muted-foreground grid list-decimal gap-[5px] pl-[20px]'
            : 'marker:text-muted-foreground grid list-disc gap-[5px] pl-[17px]'
        }
      >
        {block.items.map((item, i) => (
          <li key={i} className='pl-[3px] break-words'>
            <Inline text={item} />
          </li>
        ))}
      </List>
    );
  });
}
