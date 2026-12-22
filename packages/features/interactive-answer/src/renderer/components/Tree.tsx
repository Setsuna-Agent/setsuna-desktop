import {
  AspectRatio, AvatarGroup, BeforeAfterSlider, Masonry, Alert, AnimatedBadge, BlobatarAvatar, Button, CardContent, CardDescription, CardFooter, CardTitle, CodeBlock,
  DigitSwap, Disclosure, IconButton, MarkdownText, Popover, PresentationIcon, ProgressRing, Tooltip,
} from '@setsuna-desktop/renderer-ui';
import type { ReactNode } from 'react';
import { isChart } from '../jsx/data.js';
import { cardBlocks, isTone, type Frame, type ElementNode, type InputValue } from '../jsx/protocol.js';
import { AnswerCard, Carousel, DataTable, DetailModal, Grid, Heading } from './AnswerContent.js';
import { AnswerNavigation } from './AnswerNavigation.js';
import { AnswerInput } from './AnswerInput.js';
import { AnswerTabs } from './AnswerTabs.js';
import type { ChartProps } from './Chart.js';

type Renderer = {
  scope?: string;
  chart(props: ChartProps): ReactNode;
  controls?: {
    zh: boolean;
    dispatch(node: ElementNode, handler: number, value: InputValue): void;
    image(...ids: string[]): ReactNode;
    compose(text: string): ReactNode;
    sendMessage(label: string, text: string): ReactNode;
  };
};

function NodeView({ node, render, index = 0, drawing = false }: {
  node: ElementNode; render: Renderer; index?: number; drawing?: boolean;
}): ReactNode {
  const { tag, props: p, children } = node;
  const { controls } = render;
  const classes = (base: string) => p.className ? base + ' ' + p.className : base;
  // Host-owned views and composites may have several roots. Wrap only styled instances.
  const styled = (value: ReactNode) => p.className !== undefined && value ? <div className={p.className}>{value}</div> : value;
  const content = children.map((c, i) => typeof c === 'object' ?
    <NodeView key={c.props.key ?? i} node={c} render={render} index={i} drawing={tag === 'Diagram' || tag === 'Group'} /> : c);
  const change = (v: InputValue) => controls?.dispatch(node, p.onChange!, v);
  const click = controls && p.onClick !== undefined ? () => controls.dispatch(node, p.onClick!, true) : undefined;
  const select = controls && p.onSelect !== undefined ? (i: number) => controls.dispatch(node, p.onSelect!, i) : undefined;
  const tone = isTone(p.variant) ? p.variant : undefined;
  const stroke = p.color ?? 'currentColor';
  const shapeAction = { className: p.className, onClick: click, cursor: click ? 'pointer' : undefined };
  const image = p.target && controls?.image(p.target);
  if (tag === 'Grid' || Object.hasOwn(cardBlocks, tag)) return <Grid p={p}>{content}</Grid>;
  if (isChart(tag)) return render.chart({ tag, props: p, select });
  if (tag === 'Table' || tag === 'EditableTable') {
    return <DataTable p={p} zh={!!controls?.zh} interactive={!!controls} select={select}
      edit={controls && tag === 'EditableTable' ? change : undefined} />;
  }
  if (['Breadcrumb', 'Timeline', 'FileTree', 'PreviewRail'].includes(tag)) {
    return styled(<AnswerNavigation node={node} interactive={!!controls} zh={!!controls?.zh}
      onSelect={p.onChange === undefined ? undefined : i => change(typeof p.value === 'number' ? i : p.options![i])}>
      {content}
    </AnswerNavigation>);
  }
  if (tag === 'Tabs') {
    const options = p.options!;
    if (!controls) return <div className={classes('answer-stack')}>{options.map((name, i) =>
      <section className="answer-stack" key={i}><CardTitle>{name}</CardTitle>{content[i]}</section>)}</div>;
    const active = typeof p.value === 'string' ? options.indexOf(p.value) : Number(p.value ?? 0);
    return styled(<AnswerTabs label={p.label} options={options} index={active}
      onSelect={p.onChange !== undefined ? i => change(typeof p.value === 'number' ? i : options[i]) : undefined}>
      {content}
    </AnswerTabs>);
  }
  if (p.onChange !== undefined || tag === 'StarRating') {
    return styled(<AnswerInput node={node} change={controls && change} zh={!!controls?.zh} />);
  }
  switch (tag) {
    case 'AvatarGroup': return styled(<AvatarGroup names={p.options!} label={p.label} readOnly={!controls} />);
    case 'AspectRatio': return <AspectRatio ratio={p.ratio} className={p.className} animated={!!controls}>{content}</AspectRatio>;
    case 'Masonry': return <Masonry columns={p.columns} gap={p.gap} className={p.className}>{content}</Masonry>;
    case 'BeforeAfterSlider': {
      if (!controls) return null;
      const layer = (target: string) => <div className="answer-comparison-layer" {...{ inert: '' }}>{controls.image(target)}</div>;
      return <BeforeAfterSlider before={layer(p.targets![0])} after={layer(p.targets![1])} className={p.className}
        showLabels={false} labels={{ label: p.label ?? (controls.zh ? '图片对比' : 'Image comparison'),
          valueText: controls.zh ? '原图 {value}%' : '{value}% before' }} />;
    }
    case 'Stack': case 'Row': case 'TagBlock': case 'Buttons':
      return <div className={classes(tag === 'Stack' ? 'answer-stack' : 'answer-row')} style={{ gap: p.gap }}>{content}</div>;
    case 'Card': case 'SnippetCardItem': case 'OverviewCardItem': case 'ContextCardItem':
    case 'CompositeCardItem': case 'VisualCardItem':
      return <AnswerCard tag={tag} p={p} image={image}>{content}</AnswerCard>;
    case 'CardHeader': case 'InlineHeader': return <Heading className={p.className} title={p.title} subtitle={p.subtitle} />;
    case 'CardContent': return <CardContent className={classes('answer-stack px-0')} style={{ gap: p.gap }}>{content}</CardContent>;
    case 'CardFooter': return <CardFooter className={classes('flex-wrap px-0')}>{content}</CardFooter>;
    case 'Callout': case 'TextCallout': return styled(<Alert title={p.title}
      variant={tone === 'danger' ? 'destructive' : tone === 'neutral' ? 'default' : tone}>
      {content.length ? content : null}
    </Alert>);
    case 'Separator': return <div role="separator" className={classes('h-px w-full bg-border')} />;
    case 'Text': return <div className={classes('answer-text whitespace-pre-wrap')}>{content}</div>;
    case 'Caption': return <CardDescription className={p.className}>{content}</CardDescription>;
    case 'BoldText': return <strong className={p.className}>{content}</strong>;
    case 'KeyValue': return <div className={classes('flex items-baseline justify-between gap-3')}>
      <CardDescription>{p.label}</CardDescription><span className="tabular-nums">{String(p.value)}</span>
    </div>;
    case 'MarkDownRenderer': return styled(<MarkdownText>{content.join('')}</MarkdownText>);
    case 'CodeBlock': return styled(<CodeBlock label={p.label} code={content.join('')} />);
    case 'Avatar': return <span className={p.className} role="img" aria-label={p.label}><BlobatarAvatar seed={p.label!} size={32} /></span>;
    case 'Icon': return <PresentationIcon className={p.className} name={p.name!} label={p.label} />;
    case 'Image': return styled(image);
    case 'ImageGallery': return styled(controls?.image(...p.targets!));
    case 'ImageBlock': return <div className={classes('answer-stack')}>{image}{p.label && <CardDescription>{p.label}</CardDescription>}</div>;
    case 'IconText': case 'ImageText': case 'ImageTextLarge':
      return <div className={classes(tag === 'ImageTextLarge' ? 'answer-stack' : 'flex items-center gap-3')}>
        {p.icon ? <PresentationIcon name={p.icon} /> : image}<Heading title={p.title} subtitle={p.subtitle} />
      </div>;
    case 'EntityList': return <ul className={classes('answer-stack m-0 list-none p-0')}>{content}</ul>;
    case 'ListBlock': return p.ordered
      ? <ol className={classes('m-0 space-y-2 pl-5')}>{content}</ol> : <ul className={classes('m-0 space-y-2 pl-5')}>{content}</ul>;
    case 'ListItem': return <li className={p.className}><div className="answer-row">
      {p.icon && <PresentationIcon name={p.icon} />}{p.title && <Heading title={p.title} subtitle={p.subtitle} />}{content}
    </div></li>;
    case 'Steps': return <ol className={classes('answer-stack m-0 list-none p-0')}>{content}</ol>;
    case 'StepsItem': return <li className={classes('flex items-start gap-3')}>
      <AnimatedBadge size="sm" showIcon={false}>{index + 1}</AnimatedBadge>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="font-medium leading-6">{p.title}</div>
        {content.length > 0 && <div className="answer-stack text-sm text-muted-foreground">{content}</div>}
      </div>
    </li>;
    case 'Accordion': return <div className={classes('min-w-0')}>{content}</div>;
    case 'AccordionItem': case 'Modal': case 'Drawer':
      if (!controls) return <section className={classes('answer-stack')}><CardTitle>{p.title}</CardTitle>{content}</section>;
      return tag !== 'AccordionItem' ? <DetailModal drawer={tag === 'Drawer'} scope={render.scope} className={p.className} title={p.title!} label={p.label}>{content}</DetailModal>
        : styled(<Disclosure title={p.title}>{content}</Disclosure>);
    case 'Carousel': return controls ? styled(<Carousel label={p.label} zh={controls.zh}>{content}</Carousel>)
      : <div className={classes('answer-stack')}>{content}</div>;
    case 'Tooltip': case 'Popover':
      if (!controls) return <div className={p.className}><strong>{p.label}</strong> {content}</div>;
      return tag === 'Tooltip' ? <Tooltip title={content}><span tabIndex={0} className={classes('w-fit underline decoration-dotted')}>{p.label}</span></Tooltip>
        : <Popover content={content} contentLabel={p.label}><Button className={p.className}>{p.label}</Button></Popover>;
    case 'MetricIndicatorInline': case 'MetricIndicatorWithStrikethrough':
      return <div className={classes('answer-metric flex flex-wrap items-baseline gap-x-2 tabular-nums')}>
        <span className="text-2xl font-semibold">
          {controls && typeof p.value === 'number' ? <DigitSwap value={p.value} /> : String(p.value)}
        </span>
        {p.previousValue && <s className="text-sm text-muted-foreground">{p.previousValue}</s>}
        {p.subtext && <span className="text-sm text-muted-foreground">{p.subtext}</span>}
      </div>;
    case 'Badge': return <AnimatedBadge size="sm" className={classes('w-fit')} status={tone}>{content.join('')}</AnimatedBadge>;
    case 'Progress': return <div className={classes('flex items-center gap-2')}>
      <ProgressRing aria-label={p.label} percent={Number(p.value) / (p.max ?? 100) * 100} size={20} />
      {p.label}
    </div>;
    case 'Button': return controls && <Button className={p.className} onClick={click}>{p.label ?? content}</Button>;
    case 'IconButton': return controls && <IconButton className={p.className} label={p.label!} onClick={click}><PresentationIcon name={p.icon!} /></IconButton>;
    case 'FormControl': return <div className={classes('sd-form-field')} role="group" aria-label={p.label}>
      {p.label && <span className="sd-form-label">{p.label}</span>}{content}
    </div>;
    case 'Form': return controls ? <form className={classes('answer-stack')} noValidate autoComplete="off" onSubmit={event => {
      event.preventDefault();
      event.stopPropagation();
      controls.dispatch(node, p.onSubmit!, true);
    }}>{content}<Button type="submit" variant="primary">{p.label}</Button></form> : <div className={classes('answer-stack')}>{content}</div>;
    case 'Diagram': return <svg className={classes('block max-h-[420px] w-full')} aria-label={p.label} viewBox={`0 0 ${p.width ?? 320} ${p.height ?? 200}`}>{content}</svg>;
    case 'Group': return <g className={p.className}>{content}</g>;
    case 'Line': return <line x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} stroke={stroke} {...shapeAction} />;
    case 'Path': return <path d={p.d} stroke={stroke} fill={p.fill ?? 'none'} {...shapeAction} />;
    case 'Circle': return <circle cx={p.x} cy={p.y} r={p.r} stroke={stroke} fill={p.fill ?? stroke} {...shapeAction} />;
    case 'Label': return drawing ? <text x={p.x} y={p.y} fill={stroke} {...shapeAction}>{content}</text>
      : <span className={classes('sd-form-label')}>{content}</span>;
    case 'Compose': return styled(controls?.compose(p.text!));
    case 'SendMessage': return styled(controls?.sendMessage(p.label!, p.text!.trim()));
    default: return null;
  }
}

export function Tree({ frame, ...render }: { frame: Frame } & Renderer) {
  return <div className="answer-stack answer-views" data-answer-scope={render.scope}>{frame.views.map(({ key, node }) =>
    <NodeView node={node} render={render} key={key} />)}</div>;
}
