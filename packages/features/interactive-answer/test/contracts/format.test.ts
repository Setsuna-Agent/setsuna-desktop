import { expect, it } from 'vitest';
import { locateAnswerFences } from '../../src/contracts/format.js';

it('only grants a block identity to unique top-level answers and requires a matching closing fence', () => {
  const program = 'view("forecast", <Text>Cloudy</Text>);';
  const fence = '```setsuna-ui v1 weather\n' + program + '\n```';
  const examples = ['````markdown', fence, '````', '', '> ' + fence.replaceAll('\n', '\n> '),
    '', '- Example', '', '  ' + fence.replaceAll('\n', '\n  '), ''].join('\n');
  const source = [examples, fence, '', '~~~~setsuna-ui v1 second', program, '~~~'].join('\n');
  expect(locateAnswerFences(source.replaceAll('\n', '\r\n'))).toMatchObject([
    { id: 'weather', closed: true, content: program },
    { id: 'second', closed: false, content: program + '\n~~~' },
  ]);
  const duplicate = source + '\n~~~~\n\n' + fence;
  expect(locateAnswerFences(duplicate)).toMatchObject([{ id: 'second', closed: true }]);
});
