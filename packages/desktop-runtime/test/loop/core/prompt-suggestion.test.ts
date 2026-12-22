import { expect, it } from 'vitest';
import { parsePromptSuggestion } from '../../../src/loop/core/prompt-suggestion.js';

it('accepts 80 characters including punctuation, but discards longer questions instead of cutting them off', () => {
  const context = '用户同时在两台设备登录，第一台设备离线后修改了一条记录，第二台设备也在同一时间修改了这条记录';
  const topic = '第一台设备重新联网后本地缓存失效和服务端回源的执行顺序';
  const predict = (question: string) => parsePromptSuggestion(JSON.stringify({ question }));
  const question = `${context}，怎么验证${topic}呢？`;
  expect(predict(question)).toBe(question);
  expect(predict(`${context}， 怎么验证${topic}呢？`)).toBeNull();
});
