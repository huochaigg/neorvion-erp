import { memo, type ReactNode } from 'react';

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let match = pattern.exec(text);
  let key = 0;
  while (match) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    nodes.push(
      token.startsWith('**') ? (
        <strong key={key} className="font-semibold text-[color:var(--nv-text-primary)]">
          {token.slice(2, -2)}
        </strong>
      ) : (
        <code key={key} className="rounded-md bg-[var(--nv-bg-hover)] px-1.5 py-0.5 font-mono text-[12px] text-[color:var(--nv-text-primary)]">
          {token.slice(1, -1)}
        </code>
      ),
    );
    key += 1;
    last = match.index + token.length;
    match = pattern.exec(text);
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'quote'; text: string }
  | { type: 'code'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'paragraph'; text: string };

function splitRow(row: string) {
  const cells: string[] = [];
  let cell = '';
  for (let index = 0; index < row.length; index += 1) {
    const char = row[index];
    const next = row[index + 1];
    if (char === '\\' && (next === '|' || next === '\\')) {
      cell += next;
      index += 1;
    } else if (char === '|') {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += char;
    }
  }
  cells.push(cell.trim());
  // 首尾竖线可省略；转义的竖线保留在单元格内。
  if (cells.length > 1 && cells[0] === '') cells.shift();
  if (cells.length > 1 && cells[cells.length - 1] === '') cells.pop();
  return cells;
}

const ATX_HEADING = /^(#{1,3})\s+(.*)$/;

/** 表头和分隔行必须列数一致，供块解析和段落边界共用。 */
function tableHeaders(line: string, divider: string): string[] | null {
  if (!line.includes('|') || !divider.includes('|')) return null;
  const headers = splitRow(line);
  const separators = splitRow(divider);
  return headers.length === separators.length && separators.every((cell) => /^:?-+:?$/.test(cell))
    ? headers
    : null;
}

function isParagraphBreak(line: string) {
  return (
    !line.trim() ||
    line.startsWith('```') ||
    ATX_HEADING.test(line) ||
    line.startsWith('> ') ||
    /^[-*]\s+/.test(line) ||
    /^\d+\.\s+/.test(line)
  );
}

export function parseMarkdownBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let index = 0;
  const limit = lines.length + 2;
  let steps = 0;
  while (index < lines.length && steps < limit) {
    steps += 1;
    const started = index;
    const line = lines[index] ?? '';
    if (line.startsWith('```')) {
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? '').startsWith('```')) {
        body.push(lines[index] ?? '');
        index += 1;
      }
      blocks.push({ type: 'code', text: body.join('\n') });
      index += 1;
      continue;
    }
    const heading = ATX_HEADING.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] ?? '' });
      index += 1;
      continue;
    }
    if (line.startsWith('> ')) {
      const body: string[] = [];
      while (index < lines.length && (lines[index] ?? '').startsWith('> ')) {
        body.push((lines[index] ?? '').slice(2));
        index += 1;
      }
      blocks.push({ type: 'quote', text: body.join('\n') });
      continue;
    }
    const divider = index + 1 < lines.length ? (lines[index + 1] ?? '') : '';
    const headers = tableHeaders(line, divider);
    if (headers) {
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length) {
        const current = lines[index] ?? '';
        if (isParagraphBreak(current) || !current.includes('|')) break;
        const cells = splitRow(current);
        rows.push(headers.map((_, column) => cells[column] ?? ''));
        index += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }
    const ordered = /^\d+\.\s+/.test(line);
    const bullet = /^[-*]\s+/.test(line);
    if (ordered || bullet) {
      const items: string[] = [];
      const pattern = ordered ? /^\d+\.\s+/ : /^[-*]\s+/;
      while (index < lines.length && pattern.test(lines[index] ?? '')) {
        items.push((lines[index] ?? '').replace(pattern, ''));
        index += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }
    if (!line.trim()) {
      index += 1;
      continue;
    }
    const body: string[] = [];
    while (index < lines.length) {
      const current = lines[index] ?? '';
      if (isParagraphBreak(current) || tableHeaders(current, lines[index + 1] ?? '')) break;
      body.push(current);
      index += 1;
    }
    if (body.length) blocks.push({ type: 'paragraph', text: body.join('\n') });
    if (index <= started) {
      if (line) blocks.push({ type: 'paragraph', text: line });
      index += 1;
    }
  }
  return blocks;
}

/** 仅构造 React 文本节点的轻量 Markdown，不解析 HTML、链接或可执行内容。 */
export const SafeMarkdown = memo(function SafeMarkdown({ text }: { text: string }) {
  const blocks = parseMarkdownBlocks(text);
  return (
    <div className="space-y-3 text-[15px] leading-7 text-[color:var(--nv-text-primary)]">
      {blocks.map((block, index) => {
        if (block.type === 'heading') {
          const Tag = block.level === 1 ? 'h3' : block.level === 2 ? 'h4' : 'h5';
          return (
            <Tag key={index} className="font-semibold tracking-tight text-[color:var(--nv-text-primary)]">
              {renderInline(block.text)}
            </Tag>
          );
        }
        if (block.type === 'quote') {
          return (
            <blockquote
              key={index}
              className="border-l-[3px] border-[color:var(--nv-primary)] bg-[var(--nv-bg-layout)] px-4 py-2 text-[color:var(--nv-text-secondary)]"
            >
              {renderInline(block.text)}
            </blockquote>
          );
        }
        if (block.type === 'code') {
          return (
            <pre
              key={index}
              className="overflow-x-auto rounded-xl bg-[var(--nv-code-bg)] px-4 py-3 font-mono text-[12px] leading-6 text-[color:var(--nv-code-text)]"
            >
              {block.text}
            </pre>
          );
        }
        if (block.type === 'list') {
          const ListTag = block.ordered ? 'ol' : 'ul';
          return (
            <ListTag
              key={index}
              className={`space-y-1 pl-5 ${block.ordered ? 'list-decimal' : 'list-disc'} text-[color:var(--nv-text-primary)]`}
            >
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{renderInline(item)}</li>
              ))}
            </ListTag>
          );
        }
        if (block.type === 'table') {
          return (
            <div key={index} className="overflow-x-auto rounded-xl border border-[color:var(--nv-border)]">
              <table className="min-w-full text-left text-[13px]">
                <thead className="bg-[var(--nv-bg-layout)] text-[color:var(--nv-text-secondary)]">
                  <tr>
                    {block.headers.map((header, headerIndex) => (
                      <th key={headerIndex} className="px-3 py-2 font-medium">
                        {renderInline(header)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rowIndex) => (
                    <tr key={rowIndex} className="border-t border-[#E2E8F0]">
                      {row.map((cell, cellIndex) => (
                        <td key={cellIndex} className="px-3 py-2 text-[color:var(--nv-text-primary)]">
                          {renderInline(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return (
          <p key={index} className="whitespace-pre-wrap break-words">
            {renderInline(block.text)}
          </p>
        );
      })}
    </div>
  );
});
