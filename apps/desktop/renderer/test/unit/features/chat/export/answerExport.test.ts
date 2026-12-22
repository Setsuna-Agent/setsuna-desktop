// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { provideHostCapability, requiredCapability } from '@setsuna-desktop/feature-core/capability';
import { defineRendererFeatureHost, rendererFeatureOperationTransportCapability } from '@setsuna-desktop/feature-core/renderer';
import { answerRendererService, interactiveAnswerRendererFeature } from '@setsuna-desktop/feature-interactive-answer/renderer';
import { createRendererPluginRuntime } from '../../../../../src/kernel/renderer-plugins/runtime.js';
import { conversationExportContent } from '../../../../../src/features/chat/export/conversationExportContent.js';
import { conversationExportHtml } from '../../../../../src/features/chat/export/conversationExportHtml.js';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function enableChartMeasurement() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    font: '14px sans-serif', measureText: (text: string) => ({ width: text.length * 7 }),
  } as CanvasRenderingContext2D);
}

it('keeps snapshot ownership per original message after trimming and grouping adjacent answers', async () => {
  const code = 'const [x,set]=state("x",2); view("n",<Text>{x*3}</Text>);';
  const fence = (header: string) => '\n\n```setsuna-ui' + header + '\n' + code + '\n```';
  const content = conversationExportContent({
    id: 't', title: 'Stats', createdAt: '', updatedAt: '', archived: false, lastSeq: 3, messageCount: 3,
    lastMessagePreview: '', messages: ['one', 'two', 'three'].map((id, i) => ({
      id, role: 'assistant', status: 'complete', phase: 'final_answer', createdAt: '', turnId: 'turn',
      content: fence(i ? ' v1 result' : ''),
    })),
  }, key => key, 'en-US');
  const owners: (string | undefined)[] = [];
  await conversationExportHtml(content, 'en-US', 'html', {
    format: 'setsuna-ui@1', View: () => null,
    async snapshot(owner) { owners.push(owner?.messageId); return null; },
  });
  expect(owners).toEqual(['one', 'two', 'three']);
});

it('exports assistant JSX without requiring host access and keeps ordinary code examples inert', async () => {
  enableChartMeasurement();
  const runtime = createRendererPluginRuntime();
  const call = vi.fn(async () => { throw Error('Unexpected runtime access'); });
  const { composition } = await defineRendererFeatureHost({ required: [interactiveAnswerRendererFeature], optional: [] }).activate({
    createUiRegistrar: (owner, track) => runtime.createRegistrar(owner, track),
    hostMessages: { 'en-US': {} },
    hostCapabilities: [provideHostCapability(rendererFeatureOperationTransportCapability, { call })],
  });
  try {
    runtime.commitInitial();
    const { answers } = composition.resolveHostDependencies({ answers: requiredCapability(answerRendererService) });
    const source = `const rows = [{day:"Mon",a:3,b:4},{day:"Tue",a:4,b:2},{day:"Wed",a:1,b:6}];
view("plots", <Stack>
  <BarChart data={rows} categoryKey="day" variant="stacked" orientation="horizontal" />
  <LineChart data={rows} categoryKey="day" dataKey="a" />
  <AreaChart data={rows} x="day" series={["a","b"]} stacked />
  <PieChart data={rows} categoryKey="day" dataKey="b" variant="donut" />
  <RadialChart data={rows} categoryKey="day" dataKey="b" />
  <RadarChart data={rows} categoryKey="day" />
  <SegmentedBar data={rows} categoryKey="day" dataKey="a" />
  <ScatterChart data={[{name:"Batch",data:[{x:1,y:2},{x:2,y:4}]}]} />
  <Sparkline data={rows} categoryKey="day" dataKey="a" />
  <HeatCalendar data={[{d:"2026-02-28",v:1},{d:"2026-03-01",v:4}]} categoryKey="d" dataKey="v" />
  <Funnel data={rows} categoryKey="day" dataKey="a" />
  <Treemap data={rows} categoryKey="day" dataKey="a" />
  <Sankey data={[{source:"A",target:"B",value:10},{source:"B",target:"C",value:7}]} />
</Stack>);`;
    const broken = 'view("bad", <Unknown />);';
    const content = [
      '[Source][ref]', '',
      '```setsuna-ui v1 active', source, '```', '',
      '[ref]: https://example.org/', '',
      '```setsuna-ui v1 broken', broken, '```', '',
      '```setsuna-ui v1 example', 'view("x", <Compose text="draft" />);', '```',
      '', '```jsx', '<Card>Source example</Card>', '```',
    ].join('\n');
    const html = await conversationExportHtml({ title: 'Mixed', entries: [{
      role: 'assistant', heading: 'A', content,
    }, { role: 'assistant', heading: 'History',
      content: '```setsuna-ui v1 weather\nview("w", <Card><Text>Forecast</Text></Card>);\n```' }] }, 'zh-CN', 'html', answers);
    const page = new DOMParser().parseFromString(html, 'text/html');
    expect(page.querySelector('a')?.getAttribute('href')).toBe('https://example.org/');
    expect(page.body.textContent).toContain('Tue');
    expect(page.body.textContent).not.toContain(broken);
    // A standalone file has no scripts to initialize missing plots or repair SVG references.
    const charts = [...page.querySelectorAll('svg')];
    expect(charts).toHaveLength(13);
    for (const chart of charts) {
      expect(chart.querySelector('path, rect')).not.toBeNull();
      for (const node of chart.querySelectorAll('[clip-path]')) {
        const id = node.getAttribute('clip-path')?.match(/^url\(#(.+)\)$/u)?.[1];
        if (id) expect(chart.getElementById(id)).not.toBeNull();
      }
    }
    expect(page.body.textContent).toContain('Forecast');
    expect(page.body.textContent).not.toMatch(/view\(|<Compose/);
    expect(page.querySelector('pre code')?.textContent).toContain('<Card>Source example</Card>');
    expect(page.querySelector('script, button, input')).toBeNull();
    expect(call).not.toHaveBeenCalled();
  } finally {
    await composition.dispose();
    await runtime.dispose();
  }
});
