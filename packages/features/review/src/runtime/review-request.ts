import type {
  ReviewTarget,
  ReviewTurnRequest,
} from '../contracts/index.js';
import type {
  RuntimeConfiguredModelReference,
  RuntimeInterfaceLanguage,
} from '@setsuna-desktop/contracts';

export function createReviewTurnRequest(
  target: ReviewTarget,
  language: RuntimeInterfaceLanguage,
  modelSelection?: RuntimeConfiguredModelReference,
  conversationModelSelection?: RuntimeConfiguredModelReference,
): ReviewTurnRequest {
  const localized = localizedReviewRequest(target, language);
  return Object.freeze({
    ...localized,
    developerInstructions: reviewDeveloperInstructions(language),
    language,
    ...(conversationModelSelection ? { conversationModelSelection } : {}),
    ...(modelSelection ? { modelSelection } : {}),
  });
}

function localizedReviewRequest(
  target: ReviewTarget,
  language: RuntimeInterfaceLanguage,
): Pick<ReviewTurnRequest, 'displayText' | 'prompt'> {
  if (target.type === 'uncommittedChanges') {
    return {
      displayText: language === 'zh-CN'
        ? '请审查当前项目中尚未提交的代码更改'
        : 'Please review the uncommitted code changes in the current project',
      prompt: reviewPrompt(
        language === 'zh-CN' ? '审查当前未提交的更改。' : 'Review the current uncommitted changes.',
        language,
      ),
    };
  }
  if (target.type === 'baseBranch') {
    return {
      displayText: language === 'zh-CN'
        ? `请审查当前分支相对于“${target.branch}”的代码更改`
        : `Please review the current branch's code changes against '${target.branch}'`,
      prompt: reviewPrompt(
        language === 'zh-CN'
          ? `审查当前分支与“${target.branch}”之间的更改。`
          : `Review the changes between the current branch and '${target.branch}'.`,
        language,
      ),
    };
  }
  if (target.type === 'commit') {
    const shortSha = [...target.sha].slice(0, 7).join('');
    return {
      displayText: language === 'zh-CN'
        ? (target.title ? `请审查提交 ${shortSha}：${target.title}` : `请审查提交 ${shortSha}`)
        : (target.title ? `Please review commit ${shortSha}: ${target.title}` : `Please review commit ${shortSha}`),
      prompt: reviewPrompt(
        language === 'zh-CN'
          ? (target.title ? `审查提交 ${target.sha}：${target.title}。` : `审查提交 ${target.sha}。`)
          : (target.title ? `Review commit ${target.sha}: ${target.title}.` : `Review commit ${target.sha}.`),
        language,
      ),
    };
  }
  return {
    displayText: target.instructions,
    prompt: reviewPrompt(target.instructions, language),
  };
}

function reviewPrompt(scope: string, language: RuntimeInterfaceLanguage): string {
  const instruction = language === 'zh-CN'
    ? '检查相关 diff 并返回审查结果。进度说明和最终结果均遵循用户请求的回复语言；用户后续要求切换语言时随之调整。'
    : "Inspect the relevant diff and return the review findings. Follow the user's requested response language for progress updates and final findings, including later requests to switch language.";
  return `${scope}\n${instruction}`;
}

function reviewDeveloperInstructions(language: RuntimeInterfaceLanguage): string {
  if (language === 'zh-CN') {
    return [
      '当前处于审查模式。只检查并报告发现，不修改文件或实现修复；用户的中途补充不会解除只读限制。',
      '只报告本次更改引入、有证据支持、能说明触发条件和具体后果的问题。一条评论讲一个问题。省略风格偏好、宽泛重构、推测性风险和已有问题。',
      '开头用一两句话写结论，说明最值得先处理的问题，或说明在审查范围内未发现需要修复的问题。省略标题、检查过程和命令清单。',
      '仅当未验证的场景会影响结论时，在开头摘要中用一句话点明。测试覆盖不足本身不单独写成评论。',
      '按严重程度列出问题。每条先写一行用于定位的纯文本“[P0-P3] 问题短句 — path:line”（或“path:start-end”）。用仓库相对路径，行号仅覆盖相关改动。',
      '每条正文只写两小段，中间空一行。先用一句短话说清会看到什么问题和实际后果。再按顺序写最短复现操作，只保留必要的前置条件、入口和输入。',
      '使用普通段落。省略小标题、粗体标签和单独的影响说明。只写可核对的触发条件，代码推断不要写成已实测。',
      '最后一条评论结束后直接停止，不附加总结、测试缺口或验证清单。',
      '审查全程遵循本轮目标回复语言，包括进度更新、工具调用前后的说明、问题短句、正文和最终结论。根据用户请求确定语言，无法判断时使用简体中文。用户后续要求切换语言时随之调整。代码、命令、日志和引用不改变回复语言。',
    ].join('\n');
  }
  return [
    'Review mode is active. Inspect and report findings only; do not modify files or implement fixes. User steering does not lift this read-only restriction.',
    'Report only problems introduced by the change with evidence of a specific trigger and consequence. Cover one problem per finding. Omit style preferences, broad refactors, speculative risks, and pre-existing problems.',
    'Open with one or two sentences naming the most important issue to fix or saying that none was found in scope. Skip headings, investigation logs, and command lists.',
    'If an unverified scenario affects the conclusion, mention it in one sentence in the opening summary. Missing test coverage alone does not belong in a finding.',
    'Order findings by severity. Start each with a plain-text location line in the form `[P0-P3] Brief issue — path:line` (or `path:start-end`). Use a repository-relative path and the smallest relevant changed line range.',
    'Write two short paragraphs per finding, separated by a blank line. Describe the visible problem and its consequence in one short sentence. Then give the shortest sequence of actions to reproduce it, keeping only necessary setup, entry points, and inputs.',
    'Use plain paragraphs without headings, bold labels, or a separate impact section. Give verifiable trigger conditions and describe code-based deductions without claiming you ran the steps.',
    'End after the last finding, with no closing summary, test gaps, or validation checklist.',
    "Use the turn's target response language throughout the review, including progress updates, explanations before and after tools, issue descriptions, and final conclusions. Follow the user's request, defaulting to English only when its language is unclear, and honor later requests to switch language. Code, commands, logs, and quotations do not change the response language.",
  ].join('\n');
}
