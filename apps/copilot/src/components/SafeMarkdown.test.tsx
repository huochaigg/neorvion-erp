import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parseMarkdownBlocks, SafeMarkdown } from './SafeMarkdown';

describe('SafeMarkdown', () => {
  const warehouseTable = [
    '| 仓库 | 在库 | 预占 | 可用 |',
    '|---|---|---|---|',
    '| 东莞（warehouse_id 6） | 1001 | 0 | 1001 |',
    '| 深圳仓（warehouse_id 2） | 997 | 0 | 997 |',
  ].join('\n');

  it.each([
    ['standalone', warehouseTable],
    ['after a paragraph without a blank line', `库存查询结果：\n${warehouseTable}`],
    ['Windows line endings', warehouseTable.replace(/\n/g, '\r\n')],
    ['surrounding whitespace', warehouseTable.split('\n').map((line) => `  ${line}  `).join('\n')],
    ['optional outer pipes', warehouseTable.split('\n').map((line) => line.slice(1, -1)).join('\n')],
  ])('renders the warehouse table: %s', (_variant, text) => {
    const html = renderToStaticMarkup(<SafeMarkdown text={text} />);
    expect(html).toContain('<table');
    expect(html.match(/<th /g)).toHaveLength(4);
    expect(html.match(/<td /g)).toHaveLength(8);
    expect(html).toContain('东莞（warehouse_id 6）');
    expect(html).not.toContain('|---|');
  });

  it('recognizes a table once its divider arrives during streaming', () => {
    const text = `库存查询结果：\n${warehouseTable}`;
    for (let length = 1; length <= text.length; length += 1) {
      expect(() => renderToStaticMarkup(<SafeMarkdown text={text.slice(0, length)} />)).not.toThrow();
    }
    expect(parseMarkdownBlocks(text).map((block) => block.type)).toEqual(['paragraph', 'table']);
  });

  it('keeps escaped pipes in cells and normalizes row widths', () => {
    const blocks = parseMarkdownBlocks('| Name | Value |\n| :--- | ---: |\n| A\\|B | **1** | extra |\n| C |');
    expect(blocks).toEqual([{
      type: 'table', headers: ['Name', 'Value'], rows: [['A|B', '**1**'], ['C', '']],
    }]);
    const html = renderToStaticMarkup(<SafeMarkdown text={'| Name | Value |\n| --- | --- |\n| A\\|B | **1** |'} />);
    expect(html).toContain('A|B');
    expect(html).toContain('<strong');
  });

  it('keeps code fences, invalid dividers and subsequent paragraphs out of tables', () => {
    expect(parseMarkdownBlocks(`\`\`\`markdown\n${warehouseTable}\n\`\`\``)).toEqual([
      { type: 'code', text: warehouseTable },
    ]);
    expect(parseMarkdownBlocks('| A | B |\n| --- |\n| 1 | 2 |').some((block) => block.type === 'table')).toBe(false);
    expect(parseMarkdownBlocks(`${warehouseTable}\n库存说明`).map((block) => block.type)).toEqual(['table', 'paragraph']);
    const html = renderToStaticMarkup(<SafeMarkdown text={'| Name | Value |\n| --- | --- |\n| <img src=x onerror=alert(1)> | `safe` |'} />);
    expect(html).toContain('<table');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
    expect(html).toContain('<code');
  });

  it('流式输出 # 后接空格时不会死循环（用户崩溃复现）', () => {
    const started = Date.now();
    let draft = '';
    for (const delta of ['#', ' ', '商品', '查询', '结果']) {
      draft += delta;
      const blocks = parseMarkdownBlocks(draft);
      expect(blocks.length).toBeGreaterThan(0);
      renderToStaticMarkup(<SafeMarkdown text={draft} />);
    }
    expect(parseMarkdownBlocks('#')).toEqual([{ type: 'paragraph', text: '#' }]);
    expect(parseMarkdownBlocks('# ')).toEqual([{ type: 'heading', level: 1, text: '' }]);
    expect(parseMarkdownBlocks('## ')).toEqual([{ type: 'heading', level: 2, text: '' }]);
    expect(parseMarkdownBlocks('# 商品查询结果')).toEqual([{ type: 'heading', level: 1, text: '商品查询结果' }]);
    expect(parseMarkdownBlocks('上文\n# ')).toEqual([
      { type: 'paragraph', text: '上文' },
      { type: 'heading', level: 1, text: '' },
    ]);
    expect(Date.now() - started).toBeLessThan(200);
  });

  it('不使用 HTML 注入', () => {
    const html = renderToStaticMarkup(<SafeMarkdown text="<img src=x onerror=alert(1)>" />);
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('历史消息全量重解析成本随轮次上升，隔离直播消息后显著下降', () => {
    const table = [
      '# 库存分析',
      '',
      '| SKU | 仓库 | 数量 | 覆盖天数 |',
      '| --- | --- | --- | --- |',
      ...Array.from({ length: 24 }, (_, index) => `| SKU-${index} | W1 | ${index * 3} | **${index + 2}** |`),
      '',
      '```sql',
      'select sku_code, on_hand from inventory;',
      '```',
    ].join('\n');
    const history = 16;
    const tokens = 60;
    const fullStarted = performance.now();
    for (let token = 0; token < tokens; token += 1) {
      for (let item = 0; item < history; item += 1) parseMarkdownBlocks(table);
      parseMarkdownBlocks(`${table}\n追加 ${token}`);
    }
    const fullMs = performance.now() - fullStarted;
    const isolatedStarted = performance.now();
    for (let item = 0; item < history; item += 1) parseMarkdownBlocks(table);
    for (let token = 0; token < tokens; token += 1) parseMarkdownBlocks(`${table}\n追加 ${token}`);
    const isolatedMs = performance.now() - isolatedStarted;
    console.info(
      `[copilot-chat-perf] full=${fullMs.toFixed(2)}ms isolated=${isolatedMs.toFixed(2)}ms ratio=${(fullMs / Math.max(isolatedMs, 0.01)).toFixed(2)}`,
    );
    expect(fullMs).toBeGreaterThan(isolatedMs * 4);
    expect(parseMarkdownBlocks(table).some((block) => block.type === 'table')).toBe(true);
  });
});
